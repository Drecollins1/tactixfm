/**
 * Tactix FM — Fixtures
 *
 * GET /api/fixtures
 *   header: Authorization: Bearer <access token>
 *
 * Every match the manager's club plays this season, in order, with the
 * opponent named and the result where there is one.
 *
 * Scope is deliberately the club's own 38 matches, not the league's 380.
 * A fixture list answers "when do I play", and 380 rows on a phone answers
 * nothing.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { rolloverGate } from '../../../lib/seasonGate'

export async function GET(request: Request) {
  try {
    const header = request.headers.get('authorization') ?? ''
    const token = header.toLowerCase().startsWith('bearer ')
      ? header.slice(7).trim()
      : ''

    if (!token) {
      return NextResponse.json(
        { ok: false, error: 'You are not signed in.' },
        { status: 401 },
      )
    }

    const { data: userData, error: userErr } =
      await supabaseAdmin.auth.getUser(token)

    if (userErr || !userData?.user) {
      return NextResponse.json(
        { ok: false, error: 'Your session has expired. Sign in again.' },
        { status: 401 },
      )
    }

    const { data: club, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select('id, name')
      .eq('claimed_by', userData.user.id)
      .maybeSingle()

    if (clubErr) throw new Error(`Could not read your club: ${clubErr.message}`)

    if (!club) {
      return NextResponse.json(
        { ok: false, error: 'You have not claimed a club yet.' },
        { status: 400 },
      )
    }

    const { data: matches, error: matchErr } = await supabaseAdmin
      .from('matches')
      .select(
        'id, round, match_date, status, home_club_id, away_club_id, home_score, away_score, is_friendly, forfeit, abandoned, awarded_home, awarded_away',
      )
      .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)
      .order('match_date', { ascending: true })

    if (matchErr) throw new Error(`Could not read your fixtures: ${matchErr.message}`)

    const list = matches ?? []

    /**
     * AND WHATEVER THE ROLLOVER HAS ALREADY TAKEN (073).
     *
     * The rollover no longer deletes the old season's matches in one
     * statement -- it drains them a hundred at a time, over as many cron
     * ticks as it takes, because one statement took 12,436 ms against an
     * 8-second ceiling and failed in each of the last two seasons.
     *
     * This page lists a club's matches with NO season filter, so while that
     * drain is running the list simply gets shorter: a manager watched it
     * go from 38 to 19 in the test harness. Nothing is lost -- the archive
     * trigger writes every result on the way out -- but a fixture history
     * that shrinks while you look at it is not something to ship.
     *
     * So the missing ones are read back out of match_archive. The trigger
     * is BEFORE DELETE, so each match is in exactly one of the two tables
     * at any instant: merging them makes this page complete at every
     * moment of the drain rather than only at the end of it.
     *
     * SCOPED TO THE SEASON BEING DRAINED, which is the whole risk. The
     * archive holds EVERY season ever played, and this page has never shown
     * more than the current one. Merging it unfiltered would silently turn
     * a fixture list into a career history. Hence: the season id comes from
     * rollover_plan, which holds a row only while a rollover is in
     * progress, and it is checked against seasons.is_active before a single
     * archived row is admitted.
     *
     * WHAT IT COSTS WHEN NOTHING IS ROLLING OVER: one indexed read of a
     * table with no rows in it. The other two queries never run.
     */
    const { data: inFlight } = await supabaseAdmin
      .from('rollover_plan')
      .select('season_id')
      .limit(1)

    const drainingSeason = inFlight?.[0]?.season_id as string | undefined

    if (drainingSeason) {
      // a plan for a season that is no longer active is the leftover of a
      // rollover that finished; its matches are history, not fixtures
      const { data: active } = await supabaseAdmin
        .from('seasons')
        .select('id')
        .eq('is_active', true)
        .maybeSingle()

      if (active?.id === drainingSeason) {
        const { data: archived } = await supabaseAdmin
          .from('match_archive')
          .select('id, round, played_at, home_club_id, away_club_id, home_score, away_score, league_id, forfeit, abandoned_minute, awarded_home, awarded_away')
          .eq('season_id', drainingSeason)
          .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)

        const have = new Set(list.map((m) => m.id as string))
        for (const a of (archived ?? []) as Record<string, unknown>[]) {
          if (have.has(a.id as string)) continue
          have.add(a.id as string)
          list.push({
            id: a.id as string,
            round: a.round as number | null,
            match_date: (a.played_at as string) ?? null,
            // the archive only ever holds completed matches: its trigger
            // fires `when (old.status = 'completed')`
            status: 'completed',
            home_club_id: (a.home_club_id as string) ?? null,
            away_club_id: (a.away_club_id as string) ?? null,
            home_score: a.home_score as number | null,
            away_score: a.away_score as number | null,
            // a forfeit has to survive the rollover or the 3-0 with no
            // goalscorers under it becomes unexplainable (086)
            forfeit: (a.forfeit ?? null) as string | null,
            awarded_home: (a.awarded_home ?? null) as number | null,
            awarded_away: (a.awarded_away ?? null) as number | null,
            // the archive keeps the minute, not the whole record
            abandoned: a.abandoned_minute == null
              ? null
              : { minute: a.abandoned_minute as number },
            // a friendly is written with league_id null (054), and the
            // archive keeps that, so it is still exactly recoverable
            is_friendly: a.league_id === null,
          } as typeof list[number])
        }

        // back into kickoff order, which everything below assumes
        list.sort((x, y) =>
          String(x.match_date ?? '').localeCompare(String(y.match_date ?? '')))
      }
    }

    /**
     * WHAT ELSE IS ON IN THIS LEAGUE RIGHT NOW (chat 86).
     *
     * It has to come from here. Migration 008 took `live` out of the public
     * read policy so a match page can reveal moments as their time comes,
     * which means the browser key cannot see a live match at all -- a strip
     * built in the browser would have shown nothing, ever. The service key
     * can, and this route already holds one.
     *
     * NO FRIENDLIES, BY DATA (054): a friendly is written with league_id
     * null, so scoping to a league cannot return one.
     *
     * NO SEASON FILTER NEEDED: apply_rollover deletes the old season's
     * matches, so a row that is live belongs to the season being played.
     *
     * Two reads, and the names cost nothing extra -- these clubs are folded
     * into the opponent lookup below, which was happening anyway.
     */
    const { data: membership } = await supabaseAdmin
      .from('league_clubs')
      .select('league_id')
      .eq('club_id', club.id)
      .maybeSingle()

    const liveRows = membership
      ? (
          await supabaseAdmin
            .from('matches')
            .select('id, round, home_club_id, away_club_id, home_score, away_score')
            .eq('league_id', membership.league_id)
            .eq('status', 'live')
        ).data ?? []
      : []

    // name every opponent in one query rather than one per match -- and
    // every club in a live match at the same time
    const opponentIds = Array.from(
      new Set([
        ...list.flatMap((m) =>
          [m.home_club_id, m.away_club_id].filter((id) => id !== club.id),
        ),
        ...liveRows.flatMap((m) =>
          [m.home_club_id, m.away_club_id].filter((id) => id !== club.id),
        ),
      ]),
    )

    const names = new Map<string, string>()
    if (opponentIds.length > 0) {
      const { data: others } = await supabaseAdmin
        .from('clubs')
        .select('id, name')
        .in('id', opponentIds)

      for (const o of others ?? []) names.set(o.id, o.name)
    }

    /**
     * One row, two columns, folded in beside the reads already happening
     * here. The rule itself is not restated -- rolloverGate() owns it.
     */
    const { data: season } = await supabaseAdmin
      .from('seasons')
      .select('end_date')
      .eq('is_active', true)
      .maybeSingle()

    const rolloverAt = season?.end_date
      ? new Date(rolloverGate(season.end_date as string)).toISOString()
      : null

    const fixtures = list.map((m) => {
      const atHome = m.home_club_id === club.id
      const opponentId = atHome ? m.away_club_id : m.home_club_id
      const us = atHome ? m.home_score : m.away_score
      const them = atHome ? m.away_score : m.home_score

      /**
       * A FIXTURE THAT WAS NOT PLAYED OUT (chat 60).
       *
       * Two numbers, not one. `us`/`them` stay the score PLAYED -- nought
       * each for a fixture that never started, 2-1 for one abandoned at
       * 2-1 -- and `awardedUs`/`awardedThem` carry what it was given. The
       * row shows the award, because that is the result; the note under it
       * explains where the award came from. Collapsing the two would make
       * a 3-0 appear with no goalscorers behind it and nothing to say why.
       */
      const forfeit = (m as { forfeit?: string | null }).forfeit ?? null
      const abandonedAt = ((m as { abandoned?: { minute?: number } | null }).abandoned
        ?.minute ?? null) as number | null
      const awardedHome = (m as { awarded_home?: number | null }).awarded_home ?? null
      const awardedAway = (m as { awarded_away?: number | null }).awarded_away ?? null

      // a pre-match forfeit has no award column of its own: resolve_forfeit
      // writes the 3-0 straight into the score, because no football existed
      const awardedUs = awardedHome === null && awardedAway === null
        ? us
        : atHome ? awardedHome : awardedAway
      const awardedThem = awardedHome === null && awardedAway === null
        ? them
        : atHome ? awardedAway : awardedHome

      let outcome: 'W' | 'D' | 'L' | 'F' | null = null
      if (m.status === 'completed' && forfeit === 'both') {
        // NEVER A D. Ola's rule: a double forfeit must not count or display
        // as an ordinary draw, and 0-0 beside a grey D is that display.
        outcome = 'F'
      } else if (
        m.status === 'completed'
        && typeof awardedUs === 'number'
        && typeof awardedThem === 'number'
      ) {
        outcome = awardedUs > awardedThem ? 'W' : awardedUs === awardedThem ? 'D' : 'L'
      }

      return {
        id: m.id,
        round: m.round,
        kickoff: m.match_date,
        status: m.status,
        atHome,
        opponent: names.get(opponentId) ?? 'Unknown club',
        // the score stays hidden until full time
        us: m.status === 'completed' ? us ?? null : null,
        them: m.status === 'completed' ? them ?? null : null,
        awardedUs: m.status === 'completed' ? awardedUs ?? null : null,
        awardedThem: m.status === 'completed' ? awardedThem ?? null : null,
        forfeit: m.status === 'completed' ? (forfeit as 'home' | 'away' | 'both' | null) : null,
        abandonedAt: m.status === 'completed' ? abandonedAt : null,
        outcome,
        /**
         * A friendly carries no round and no league (054), so the row used
         * to print a bare "R" where the round goes. The fixture list is the
         * manager's own matches, friendlies included -- that is right, he
         * played them -- but it has to say which is which.
         */
        friendly: Boolean(m.is_friendly),
      }
    })

    /**
     * `mine` marks the manager's own match so the strip can leave it out:
     * it already has a LIVE row of its own in the fixture list, and saying
     * it twice is noise, not news.
     */
    const named = (id: string) => (id === club.id ? club.name : names.get(id) ?? 'Unknown club')
    const live = liveRows.map((m) => ({
      id: m.id,
      round: m.round,
      home: named(m.home_club_id as string),
      away: named(m.away_club_id as string),
      homeScore: Number(m.home_score ?? 0),
      awayScore: Number(m.away_score ?? 0),
      mine: m.home_club_id === club.id || m.away_club_id === club.id,
    }))

    return NextResponse.json({
      ok: true,
      clubName: club.name,
      fixtures,
      // what else is being played in this league at this moment; empty when
      // nothing is, so the strip simply is not drawn
      live,
      // the server's own clock, so the page is not at the mercy of a phone
      // with the wrong time when deciding what has kicked off
      now: new Date().toISOString(),
      /**
       * WHEN THE SEASON TURNS (chat 88).
       *
       * 22:00 WAT on the season's last Sunday -- which is 21:00 in Britain
       * now that the clocks have gone back, and was 22:00 a week ago. A
       * manager had no way of knowing it from anywhere in the game: the time
       * appeared on no screen at all.
       *
       * Taken from rolloverGate() in lib/seasonGate.ts, the SAME function
       * /api/rollover gates on, so there is one definition of the moment and
       * the screen cannot drift from the scheduler. That file exists because
       * two callers once disagreed by fifteen minutes about a deadline.
       *
       * Null when no season is active, and the page then says nothing.
       */
      rolloverAt,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load your fixtures.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
