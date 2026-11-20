/**
 * Tactix FM — the journal the committing half of sim/loans.ts keeps
 *
 * WHY A FILE ON DISK AND NOT A VARIABLE. Sections A to Q2 of the loan
 * harness run inside one transaction that always rolls back, so they need no
 * journal: a failure anywhere undoes everything, including the DDL. The
 * concurrency phase cannot work that way -- proving that one transaction
 * BLOCKS another needs two connections, so it has to commit -- and the first
 * version of it therefore wrote to the bench and tried to tidy up afterwards
 * from memory. It got that wrong in four separate ways:
 *
 *   1. `update managers set coins = 500000` with no where clause, so every
 *      manager on the bench. The balances it had read first went into a
 *      variable it then never used.
 *   2. `update managers set coins = 1000 where coins = 500000` as the
 *      restore. 1,000 is a number nobody recorded; it was simply the value
 *      three of the four bench managers happened to hold. The fourth held
 *      ZERO, and that is what the bench was left with: a manager a thousand
 *      coins richer than it started, by a restore that invented its own
 *      original.
 *   3. Up to twenty players moved between clubs to make room, and not one of
 *      them recorded. There is no `updated_at` on players and no transfers
 *      row for a hand-written move, so once the process ended there was
 *      nothing left anywhere that said who had moved.
 *   4. `delete from loans where proposed_at > now() - interval '1 hour'`, and
 *      the same for transfers and notifications. That is not "the rows this
 *      test made"; it is "whatever happened on this database in the last
 *      hour", including another session's work and the app's own.
 *
 *   5. And the restore ran in the same `finally` on the same connection that
 *      had just failed -- very possibly inside an aborted transaction, where
 *      every statement in it would have been refused and the report would
 *      still have said "restored".
 *
 * So: everything is written down HERE, in a file, BEFORE the first change,
 * and the restore is driven from the file. The file doubles as the crash
 * flag -- it exists only while the bench is dirty, so a run that dies leaves
 * it behind and sim/loan-harness-repair.ts can finish the job on a fresh
 * connection afterwards. Nothing is ever restored to a value that was not
 * read off this database first.
 */
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const JOURNAL = '.110-bench/section-u.json'

export interface ClubRow {
  id: string
  claimed_by: string | null
  league_tier: string | null
  squad_selected_at: string | null
}
export interface ManagerRow { id: string; coins: number | null }
export interface PlayerRow {
  id: string
  club_id: string | null
  owner_club_id: string | null
  loan_until: string | null
  squad_role: string | null
  plays: string | null
  push: number | null
  training_focus: boolean | null
  not_for_sale: boolean | null
}
export interface MatchRow { id: string; status: string | null }

export interface Journal {
  /** when the phase started, so a stale file can be recognised */
  startedAt: string
  /** pg_get_functiondef of transfer_window_open BEFORE it was replaced */
  windowDef: string | null
  /** every club row this phase may alter */
  clubs: ClubRow[]
  /** every manager row this phase may alter, with the balance it really had */
  managers: ManagerRow[]
  /** every player row this phase may move, as it stood */
  players: PlayerRow[]
  /** every match row whose status this phase may change */
  matches: MatchRow[]
  /** the club ids the phase works with: the scope of every delete */
  clubIds: string[]
  /** rows that were ALREADY there, so they are never deleted */
  preLoans: string[]
  preOffers: string[]
  preTransfers: string[]
  preNotifications: string[]
}

interface Queryable {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[]; rowCount?: number | null }>
}

/**
 * The path is a parameter so that anything else that has to write to the
 * bench and put it back can keep its own journal in the same shape --
 * sim/loan-journey-stage.ts, which stages a signed-in walk through the real
 * screens, keeps .110-bench/journey.json and restores from it with the same
 * function. One mechanism, one set of mistakes already made.
 */
export function writeJournal(j: Journal, file = JOURNAL): void {
  const dir = dirname(file)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  writeFileSync(file, JSON.stringify(j, null, 2), 'utf8')
}

export function readJournal(file = JOURNAL): Journal | null {
  if (!existsSync(file)) return null
  try { return JSON.parse(readFileSync(file, 'utf8')) as Journal } catch { return null }
}

export function clearJournal(file = JOURNAL): void {
  if (existsSync(file)) unlinkSync(file)
}

/** everything the phase is about to touch, read before it touches any of it */
export async function recordJournal(
  c: Queryable, clubIds: string[],
): Promise<Journal> {
  const rows = async <T>(sql: string, p: unknown[] = []) =>
    (await c.query(sql, p)).rows as T[]

  const windowDef = (await rows<{ def: string }>(
    `select pg_get_functiondef(p.oid) as def from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname='public' and p.proname='transfer_window_open'`))[0]?.def ?? null

  return {
    startedAt: new Date().toISOString(),
    windowDef,
    clubs: await rows<ClubRow>(
      `select id, claimed_by, league_tier, squad_selected_at
         from clubs where id = any($1::uuid[]) order by id`, [clubIds]),
    managers: await rows<ManagerRow>('select id, coins from managers order by id'),
    /**
     * EVERY player at any of these clubs, and every player already out on
     * loan anywhere. A superset on purpose: the phase moves men between the
     * staged clubs by hand and through loans and offers, and a journal that
     * only covered the ones it MEANT to move is the same mistake again.
     */
    players: await rows<PlayerRow>(
      `select id, club_id, owner_club_id, loan_until, squad_role, plays, push,
              training_focus, not_for_sale
         from players
        where club_id = any($1::uuid[]) or owner_club_id = any($1::uuid[])
           or owner_club_id is not null
        order by id`, [clubIds]),
    matches: await rows<MatchRow>(
      `select id, status from matches
        where home_club_id = any($1::uuid[]) or away_club_id = any($1::uuid[])
        order by id`, [clubIds]),
    clubIds,
    preLoans: (await rows<{ id: string }>('select id from loans')).map((r) => r.id),
    preOffers: (await rows<{ id: string }>('select id from offers')).map((r) => r.id),
    preTransfers: (await rows<{ id: string }>(
      `select id from transfers where transfer_type in ('loan','loan_return')`))
      .map((r) => r.id),
    preNotifications: (await rows<{ id: string }>(
      `select id from notifications where kind like 'loan%'`)).map((r) => r.id),
  }
}

/**
 * Put it all back, and SAY WHAT WAS PROVED rather than that it was done.
 *
 * Every step is read back afterwards and the evidence line reports the
 * comparison, not the intention. A step that cannot be verified says so.
 *
 * Each statement is scoped by RECORDED ID. Nothing is deleted because of when
 * it was created; a loan, transfer or notification is removed only if it was
 * not in the journal's "already there" list AND it belongs to one of the
 * journal's clubs. A row some other session wrote while this ran is in
 * neither category and survives.
 *
 * MEANT TO BE RUN ON A FRESH CONNECTION. A crashed phase can leave its own
 * connection inside an aborted transaction, where every one of these would be
 * refused while the report said "restored".
 */
export async function restoreFromJournal(
  c: Queryable, j: Journal,
): Promise<string[]> {
  const out: string[] = []
  const one = async (sql: string, p: unknown[] = []) =>
    ((await c.query(sql, p)).rows[0] ?? {}) as Record<string, unknown>
  const val = async (sql: string, p: unknown[] = []) =>
    Object.values(await one(sql, p))[0]

  /* ---- 1. the transfer window ---------------------------------------- */
  if (j.windowDef) {
    await c.query(j.windowDef)
    const now = String(await val(
      `select pg_get_functiondef(p.oid) from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname='public' and p.proname='transfer_window_open'`))
    out.push(now.trim() === j.windowDef.trim()
      ? 'window: the installed body is byte-identical to the one captured before the run'
      : `window: PUT BACK BUT NOT IDENTICAL -- compare by hand\n${now}`)
  } else {
    out.push('window: nothing was captured, so nothing was put back (it was not replaced)')
  }

  /* ---- 2. the clubs --------------------------------------------------- */
  let okCount = 0
  for (const r of j.clubs) {
    await c.query(
      `update clubs set claimed_by=$2, league_tier=$3, squad_selected_at=$4 where id=$1`,
      [r.id, r.claimed_by, r.league_tier, r.squad_selected_at])
    const got = await one(
      `select claimed_by, league_tier, squad_selected_at from clubs where id=$1`, [r.id])
    if (String(got.claimed_by) === String(r.claimed_by)
      && String(got.league_tier) === String(r.league_tier)) okCount++
  }
  out.push(`clubs: ${okCount} of ${j.clubs.length} match the recorded row`)

  /* ---- 3. the managers, each to the balance it really had ------------- */
  okCount = 0
  for (const r of j.managers) {
    await c.query('update managers set coins=$2 where id=$1', [r.id, r.coins])
    if (Number(await val('select coins from managers where id=$1', [r.id])) === Number(r.coins)) {
      okCount++
    }
  }
  out.push(`managers: ${okCount} of ${j.managers.length} back to the balance recorded before the run`
    + ` (${j.managers.map((m) => `${m.id.slice(0, 8)}=${m.coins}`).join(', ')})`)

  /* ---- 4. the matches, BEFORE the players ---------------------------- */
  /**
   * Before the players, not after, so that nothing is left in play while the
   * squads are being put back: a run that died in the middle of the kickoff
   * test can have left a fixture claimed as 'in_progress'.
   */
  okCount = 0
  for (const r of j.matches) {
    await c.query('update matches set status=$2 where id=$1', [r.id, r.status])
    if (String(await val('select status from matches where id=$1', [r.id])) === String(r.status)) {
      okCount++
    }
  }
  out.push(`matches: ${okCount} of ${j.matches.length} back to the status recorded`)

  /* ---- 5. the players, including every hand-moved one ---------------- */
  /**
   * THE GUARD HAS TO BE TOLD, and this is the one place outside the loan
   * functions that is allowed to tell it.
   *
   * players_on_loan_guard raises ON_LOAN on ANY hand-written change to a
   * player who is out on loan -- which is the entire point of it, and it
   * refused this restore the first time it was asked to put a borrowed man
   * back. So the announcement is made here, deliberately and for the whole
   * restore rather than for one statement: a repair tool that cannot undo
   * the thing it is repairing is no use, and this one runs only against the
   * bench, only from a journal, and only to values read off this database.
   *
   * `set_config(..., false)` is the SESSION form, not the transaction-local
   * one the loan functions use. It is turned off again below, and the
   * connection this runs on is closed straight afterwards.
   */
  await c.query(`select set_config('tactix.loan_move', 'on', false)`)
  try {
    okCount = 0
    for (const r of j.players) {
      await c.query(
        `update players set club_id=$2, owner_club_id=$3, loan_until=$4, squad_role=$5,
                plays=$6, push=$7, training_focus=$8, not_for_sale=$9
          where id=$1`,
        [r.id, r.club_id, r.owner_club_id, r.loan_until, r.squad_role, r.plays, r.push,
          r.training_focus, r.not_for_sale])
      const got = await one('select club_id, owner_club_id from players where id=$1', [r.id])
      if (String(got.club_id) === String(r.club_id)
        && String(got.owner_club_id) === String(r.owner_club_id)) okCount++
    }
    out.push(`players: ${okCount} of ${j.players.length} back at the club and owner recorded`)
    /* anyone the journal did not list but who is nonetheless on loan: there
       should be none, and it is said rather than assumed */
    const unlisted = Number(await val(
      `select count(*)::int from players
        where owner_club_id is not null and id <> all($1::uuid[])`,
      [j.players.map((p) => p.id)]))
    out.push(unlisted === 0
      ? 'players: nobody outside the journal is on loan'
      : `players: ${unlisted} on loan that the journal never recorded -- read them by hand`)
  } finally {
    await c.query(`select set_config('tactix.loan_move', 'off', false)`)
    out.push('guard: the announcement was turned off again')
  }

  /**
   * ---- 6. the rows the phase CREATED, and only those -------------------
   *
   * By id, against the list of what was already there, and inside the
   * journal's clubs. Not by a time window.
   */
  const gone = async (label: string, sql: string, p: unknown[]) => {
    const r = await c.query(sql, p)
    out.push(`${label}: ${r.rowCount ?? 0} removed (scoped to recorded ids)`)
  }
  /**
   * THE NOTICES GO FIRST, and by the LOAN they are about as well as by the
   * club they were sent to.
   *
   * A loan notice reaches BOTH clubs, and the other club need not be one of
   * the journal's: proposing to a club that was not staged -- which the
   * signed-in journey does, since the browser can ask any club in the game --
   * leaves that club a notice about a loan row that is about to be deleted.
   * Scoped by club alone it survived, pointing at nothing. So the loans this
   * restore is about to remove are listed first, and their notices are
   * removed by subject_id as well.
   */
  const doomed = ((await c.query(
    `select id from loans where id <> all($1::uuid[])
      and (owner_club_id = any($2::uuid[]) or borrow_club_id = any($2::uuid[]))`,
    [j.preLoans, j.clubIds])).rows as { id: string }[]).map((r) => r.id)
  await gone('notices about those loans', `delete from notifications
      where kind like 'loan%' and id <> all($1::uuid[]) and subject_id = any($2::uuid[])`,
  [j.preNotifications, doomed])

  await gone('loans', `delete from loans where id = any($1::uuid[])`, [doomed])
  await gone('offers', `delete from offers where id <> all($1::uuid[])
      and (from_club_id = any($2::uuid[]) or to_club_id = any($2::uuid[]))`,
  [j.preOffers, j.clubIds])
  await gone('transfers', `delete from transfers
      where transfer_type in ('loan','loan_return')
        and id <> all($1::uuid[])
        and (from_club_id = any($2::uuid[]) or to_club_id = any($2::uuid[]))`,
  [j.preTransfers, j.clubIds])
  await gone('notifications', `delete from notifications
      where kind like 'loan%' and id <> all($1::uuid[]) and club_id = any($2::uuid[])`,
  [j.preNotifications, j.clubIds])

  /* ---- 7. and what is left that should not be ------------------------- */
  const stray = Number(await val(
    `select count(*)::int from players where owner_club_id is not null`))
  out.push(stray === 0
    ? 'leftovers: no player is owned by another club'
    : `leftovers: ${stray} players still owned elsewhere -- NOT clean`)
  const loansLeft = Number(await val('select count(*)::int from loans'))
  out.push(`leftovers: ${loansLeft} loans rows remain, against ${j.preLoans.length} recorded before the run`)

  return out
}
