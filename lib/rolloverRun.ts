/**
 * Tactix FM — running a rollover that does not have to finish in one go.
 *
 * Today /api/rollover builds a plan and calls apply_rollover, and the whole
 * season turns inside one PostgREST request. That request is cancelled after
 * 8 seconds, and the delete alone measured 12,436 ms on production, so the
 * rollover has failed in each of the last two seasons.
 *
 * THREE PHASES, and the order is the design:
 *
 *   FREEZE   the plan, once, atomically, before anything is deleted.
 *   DRAIN    the old season's matches in batches, over as many ticks as it
 *            takes.
 *   APPLY    everything else in one transaction, exactly as today.
 *
 * WHY FREEZING MUST COME FIRST. buildRolloverPlan decides promotion
 * eligibility by comparing each club's squad_selected_at against the
 * season's first kickoff, which it reads from the matches the rollover is
 * about to delete. Drain first and that instant silently becomes
 * season.start_date instead -- a different comparison, so possibly a
 * different club promoted, with the evidence deleted. Freezing the plan
 * before the first batch makes draining incapable of changing the outcome.
 * migration 073's drain_season_matches refuses without a frozen plan, so
 * this is enforced in the database and not only here.
 *
 * WHAT STAYS ATOMIC. Everything that could leave a half-built season:
 * the claim, the results, the new league tables, the fixtures, the tier
 * changes, the final invariant checks. apply_rollover is unchanged and is
 * still all-or-nothing. Only the deleting is spread out, because a finished
 * season missing some of its old fixtures costs nothing -- the results are
 * in match_archive and the standings are in league_clubs, and both
 * /api/fixtures and /api/league-results read the archive alongside the
 * matches, so neither page is even briefly short -- while a league with no
 * table would cost everything.
 *
 * What a drained match DOES lose is its Stage 2 replay, exactly as it does
 * today when the rollover deletes it: engine_state goes with the row. That
 * is what migration 072 and the handover change, and they are deliberately
 * not part of this release.
 *
 * WHAT THIS DOES ON A SMALL SEASON. One drain batch, then apply, inside the
 * first tick: the same outcome as today for one extra round trip. It only
 * behaves differently when today's version would have failed.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { buildRolloverPlan, type RolloverPlan, type RolloverSummary } from './rollover'

/**
 * HOW MANY MATCHES A BATCH DELETES: a hundred, not the 250 first proposed.
 *
 * Measured (sim/bench-drain.ts), medians of independent preparations, every
 * row carrying a full engine_state because that is what the drain meets
 * before 072's handover has run: 0.26 to 0.34 ms a match on the isolated
 * instance, FLAT from 50 to 250. The cost is linear in the batch, with no
 * threshold, and about 80% of it is the FK cascades and the archive trigger
 * rather than the payload.
 *
 * But the isolated instance is faster than production by a factor nobody
 * has explained, so the number is judged against PRODUCTION's own anchor:
 * 6.55 ms a match, from the 12,436 ms EXPLAIN ANALYZE of 25 October.
 *
 *   batch  at production's rate   headroom under the 8 s ceiling
 *      50                0.33 s   24x
 *     100                0.65 s   12x
 *     250                1.64 s    5x
 *     500                3.27 s    2.4x
 *
 * A hundred costs nothing: 1,900 matches is 19 batches, about 12 seconds in
 * total, comfortably one cron tick. And it means production would have to be
 * twelve times slower than its own worst measured rollover before a batch
 * was cancelled -- and a cancelled batch only costs that batch. Raise it
 * once a real rollover has been watched; there is no need to start brave.
 */
export const DEFAULT_DRAIN_BATCH = 100

/**
 * How long one tick spends draining before leaving the rest to the next.
 * The route allows 120 seconds; this leaves ample room for apply_rollover,
 * the ageing that follows it, and the response.
 */
export const DEFAULT_DRAIN_BUDGET_MS = 60_000

/**
 * Read per call, not at module load. Both are operational dials -- the batch
 * size especially, which is the one number standing between the drain and
 * the 8-second ceiling -- and a dial that only takes effect on a cold start
 * is a dial nobody can turn in a hurry.
 */
function envNumber(name: string, fallback: number): number {
  const raw = Number(process.env[name])
  return Number.isFinite(raw) && raw > 0 ? raw : fallback
}

export interface RolloverRun {
  rolled: boolean
  /** null when there was nothing to do */
  season: number | null
  /** matches deleted by this tick */
  drained: number
  /** matches still to delete when this tick stopped */
  remaining: number
  /** batches this tick ran */
  batches: number
  /** true when the plan was frozen by this tick rather than an earlier one */
  frozePlan: boolean
  reason: string | null
  result: unknown
  summary: RolloverSummary | null
}

interface Rpc {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{
    data: unknown
    error: { message: string } | null
  }>
}

async function call(db: Rpc, fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await db.rpc(fn, args)
  if (error) throw new Error(`${fn} failed: ${error.message}`)
  return data
}

function asObject(v: unknown): Record<string, unknown> {
  return (v ?? {}) as Record<string, unknown>
}

/**
 * One tick's worth of rollover. Safe to call every five minutes forever:
 * with nothing to do it costs two small queries.
 */
export async function runRollover(
  db: SupabaseClient,
  opts: { batch?: number; budgetMs?: number; now?: () => number } = {},
): Promise<RolloverRun> {
  const batch = opts.batch ?? envNumber('ROLLOVER_DRAIN_BATCH', DEFAULT_DRAIN_BATCH)
  const budgetMs = opts.budgetMs ?? envNumber('ROLLOVER_DRAIN_BUDGET_MS', DEFAULT_DRAIN_BUDGET_MS)
  const clock = opts.now ?? Date.now
  const startedAt = clock()

  const blank: RolloverRun = {
    rolled: false, season: null, drained: 0, remaining: 0, batches: 0,
    frozePlan: false, reason: null, result: null, summary: null,
  }

  const { data: active, error: activeErr } = await db
    .from('seasons').select('id, season_number').eq('is_active', true).maybeSingle()
  if (activeErr) throw new Error(`Could not read the active season: ${activeErr.message}`)
  if (!active) return { ...blank, reason: 'There is no active season.' }

  const seasonId = active.id as string
  const seasonNumber = active.season_number as number

  // ---- 1. the plan: the one already frozen, or a new one ---------------
  /**
   * THE FROZEN PLAN WINS, ALWAYS. Rebuilding it after a partial drain would
   * compute eligibility from matches that are no longer there, which is the
   * one way this design could silently promote the wrong club.
   */
  let plan = (await call(db as unknown as Rpc, 'frozen_rollover_plan',
    { p_season: seasonId })) as RolloverPlan | null
  let summary: RolloverSummary | null = null
  let frozePlan = false

  if (!plan) {
    const build = await buildRolloverPlan(db, { requireReady: true })
    if (!build.ready || !build.plan) {
      return {
        ...blank,
        season: seasonNumber,
        reason: `Season not finished: ${build.remainingMatches} matches left.`,
      }
    }
    const frozen = asObject(await call(db as unknown as Rpc, 'freeze_rollover_plan', {
      p_season: seasonId,
      p_plan: build.plan,
      p_summary: build.summary,
    }))
    if (frozen.ok !== true) {
      return { ...blank, season: seasonNumber, reason: `Could not freeze the plan: ${String(frozen.reason)}` }
    }
    /**
     * `plan` is read from what came back, not from what went in: if another
     * tick froze first, that one is authoritative and this tick's build is
     * discarded. Two ticks therefore always apply the same plan.
     */
    plan = (frozen.plan ?? build.plan) as RolloverPlan
    summary = build.summary
    frozePlan = frozen.fresh === true
  }

  // ---- 2. drain, in batches, inside this tick's budget -----------------
  let drained = 0
  let batches = 0
  let remaining = Number.POSITIVE_INFINITY

  for (;;) {
    const r = asObject(await call(db as unknown as Rpc, 'drain_season_matches', {
      p_season: seasonId, p_batch: batch,
    }))
    if (r.ok !== true) {
      return {
        ...blank,
        season: seasonNumber,
        frozePlan,
        drained,
        batches,
        reason: `Draining refused: ${String(r.reason)}`,
      }
    }
    batches++
    drained += Number(r.deleted ?? 0)
    remaining = Number(r.remaining ?? 0)
    if (remaining === 0) break
    if (Number(r.deleted ?? 0) === 0) break // nothing moved: do not spin
    if (clock() - startedAt > budgetMs) {
      return {
        ...blank,
        season: seasonNumber,
        frozePlan,
        drained,
        batches,
        remaining,
        reason: `Drained ${drained}, ${remaining} to go. The next tick continues.`,
      }
    }
  }

  // ---- 3. every loan home, before anything is deleted ------------------
  /**
   * HERE AND NOWHERE ELSE (110). This is the only point in the season's turn
   * where all three things are true at once: every match has been played, so
   * no loan ends with a man on a pitch; the drain has finished; and nothing
   * has been deleted yet.
   *
   * It must come BEFORE apply_rollover, which deletes the clubs that are
   * going. A loaned-out player's club_id is the BORROWING club, so he is not
   * caught by `delete from players where club_id = any(v_delete_clubs)` --
   * and then `delete from clubs` fails on players.owner_club_id, which has no
   * ON DELETE action precisely so that it does. That is the safety net; this
   * call is what means it is never needed.
   *
   * It must also come before the ageing that /api/rollover runs next, because
   * the retire plan is built from club_id: a man still away would be recorded
   * as retiring from the club he was borrowed by.
   *
   * Idempotent, so a tick that gets here twice costs one query. Not wrapped
   * in a try: if loans cannot be returned, the rollover must stop rather than
   * walk into the deletions.
   */
  const returned = await call(db as unknown as Rpc, 'return_loans_at_rollover', {})

  // ---- 4. apply the rest, atomically -----------------------------------
  const { data, error } = await db.rpc('apply_rollover', { p_plan: plan })

  if (error) {
    /**
     * Someone else got there first -- a concurrent tick, or this plan was
     * applied and only the tidy-up failed. Either way the season has
     * turned, so forget the plan and say so rather than reporting a
     * failure.
     */
    if (error.message.includes('ALREADY_ROLLED')) {
      await call(db as unknown as Rpc, 'clear_rollover_plan', { p_season: seasonId })
      return {
        ...blank, season: seasonNumber, frozePlan, drained, batches,
        reason: 'Already rolled over.',
      }
    }
    throw new Error(`Rollover failed and nothing was changed: ${error.message}`)
  }

  /**
   * The evidence first, then the tidy-up. rollover_log is what answered
   * "why was this club ineligible" three seasons after the fact, so it is
   * written before anything else is allowed to go wrong.
   */
  const keptSummary = summary ?? await (async () => {
    const { data: row } = await db
      .from('rollover_plan').select('summary').eq('season_id', seasonId).maybeSingle()
    return (row?.summary ?? null) as RolloverSummary | null
  })()

  await db.from('rollover_log').insert({ season_id: seasonId, summary: keptSummary })
  await call(db as unknown as Rpc, 'clear_rollover_plan', { p_season: seasonId })

  return {
    rolled: true,
    season: seasonNumber,
    drained,
    batches,
    remaining: 0,
    frozePlan,
    reason: null,
    result: data,
    summary: keptSummary,
  }
}
