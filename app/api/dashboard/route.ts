/**
 * Tactix FM — Dashboard data
 *
 * GET /api/dashboard
 *   header: Authorization: Bearer <access token>
 *
 * Everything the dashboard shows, in one request: the club, its standing,
 * the next fixture and the last few results. One round trip rather than six,
 * which matters on a phone on patchy data.
 */

import { shapeFor } from '../../../lib/lineup'
import { rolloverGate } from '../../../lib/seasonGate'

/**
 * How many substitutes a full bench holds. app/api/squad/route.ts fills to
 * this when a manager saves an eleven without naming a bench; the rollover
 * does not, so a club that loses a substitute to retirement stays short
 * until its manager looks. Shown so he can see it rather than find out at
 * kickoff with four men to choose from.
 */
const BENCH_WANTED = 7
import { NextResponse } from 'next/server'
import { reunionsIn, beforeTheMatch, afterTheMatch } from '../../../lib/formerClub'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { formSplit, worthSaying, type Tally } from '../../../lib/formSplit'
import {
  ANNOUNCE_ID,
  ANNOUNCE_TEXT,
  announcementLive,
} from '../../../lib/announcement'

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

    const managerId = userData.user.id

    // ---- manager ---------------------------------------------------------
    const { data: manager, error: managerErr } = await supabaseAdmin
      .from('managers')
      .select('id, username, coins, cash_balance')
      .eq('id', managerId)
      .maybeSingle()

    if (managerErr) throw new Error(`Could not read your account: ${managerErr.message}`)
    if (!manager) {
      return NextResponse.json(
        { ok: false, error: 'Your account has no manager record.' },
        { status: 400 },
      )
    }

    // ---- club ------------------------------------------------------------
    const { data: club, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select(
        'id, name, league_tier, badge_color, selected_formation, selected_tactic, setup_completed_at, squad_selected_at, stadium_level, training_facilities_level',
      )
      .eq('claimed_by', managerId)
      .maybeSingle()

    if (clubErr) throw new Error(`Could not read your club: ${clubErr.message}`)

    if (!club) {
      return NextResponse.json({
        ok: true,
        manager,
        club: null,
        league: null,
        standing: null,
        position: null,
        race: null,
        nextMatch: null,
        opponent: null,
        recent: [],
        squadSize: 0,
        // no club yet, so nothing to be ready with
        readiness: null,
      })
    }

    /**
     * THE SQUAD, ONCE (chat 60).
     *
     * This used to be a head-count plus a second read of the eleven. The
     * readiness panel needs the roles, the keepers and who is retiring as
     * well, and reading the squad three times to answer three questions
     * about the same twenty-five rows would be silly -- so it is read once
     * here and everything below is derived from it. One round trip fewer
     * than before.
     */
    const { data: squad } = await supabaseAdmin
      .from('players')
      // injured_for, because an injured keeper does not keep goal and an
      // injured man does not count towards the minimum side (chat 60)
      .select('id, name, position, plays, squad_role, age, overall_rating, retiring, injured_for')
      .eq('club_id', club.id)

    const squadRows = squad ?? []
    const squadSize = squadRows.length
    const xi = squadRows.filter((p) => p.squad_role === 'Starting XI')

    /**
     * THE SHAPE HE IS ACTUALLY PLAYING (chat 42).
     *
     * The engine reads the eleven on the pitch, not the picker -- shapeFor
     * decides, and it has since chat 42. The dashboard was showing the CHOSEN
     * formation, so a manager could set 4-2-3-1, field a flat 4-4-2 and never
     * be told the difference. Six of fourteen managers were in exactly that
     * position when a complaint came in that a formation "wasn't working": it
     * wasn't the formation being played.
     *
     * This is the same function the engine uses, so what the screen says is
     * what the match will do.
     */
    const playingShape =
      xi.length > 0
        ? shapeFor(
            xi as unknown as { position: string; plays?: string | null }[],
            club.selected_formation,
          )
        : null

    /**
     * SQUAD READINESS, AND WHO LEAVES AT THE ROLLOVER (chat 60, Ola's
     * policy: "I want human managers to manage their squads").
     *
     * Retirement has always been decided a season AHEAD -- players.retiring
     * is set at one rollover for the next -- and the only place it was ever
     * shown was small print on an individual squad card. A manager with four
     * men going had to open /squad and read twenty-five cards to find out.
     * The news feed told him afterwards, and only if the player was rated 65
     * or better. That is not advance notice, and managing your own squad is
     * not a fair expectation without it.
     *
     * Two INSTANTS go with it, because knowing who leaves is no use without
     * knowing when, and when you can do something about it:
     *
     *   retiresAt       the rollover gate, from lib/seasonGate.ts -- the same
     *                   function /api/rollover gates on, so there is one
     *                   definition of the moment
     *   windowClosesAt  transfer_window_closes_at(), the database's own
     *                   answer rather than a second copy of the rule here
     *
     * Both are sent as ISO instants and NEVER as formatted text: the server
     * renders in Vercel's London region and the manager is not there. The
     * page puts them through lib/matchClock.ts with the zone from
     * useDeviceZone(), which is how every other time on the site is shown --
     * Nigerian time, and the manager's own beside it when it differs.
     */
    const { data: activeSeason } = await supabaseAdmin
      .from('seasons')
      .select('end_date')
      .eq('is_active', true)
      .maybeSingle()

    const { data: windowClosesAt } = await supabaseAdmin.rpc('transfer_window_closes_at')
    const { data: windowOpensAt } = await supabaseAdmin.rpc('transfer_window_opens_at')
    const { data: windowOpen } = await supabaseAdmin.rpc('transfer_window_open')

    const keepers = squadRows.filter((p) => p.position === 'GK')
    const bench = squadRows.filter((p) => p.squad_role === 'Bench')

    /**
     * THE ELEVEN, NOT THE SQUAD (chat 60).
     *
     * `keepers` counts goalkeepers anywhere in the squad, which answers a
     * different question. The rule a fixture turns on is EXACTLY ONE FIT
     * GOALKEEPER IN THE STARTING XI, and a manager with three keepers in
     * his squad and none in his side passes the squad test and still
     * cannot start. He is the one who most needs telling.
     *
     * Injured men are excluded, because an injured keeper does not keep
     * goal -- the same rule the match uses, so the warning and the fixture
     * cannot disagree about whether the side is legal.
     */
    const fitXi = xi.filter((p) => Number(p.injured_for ?? 0) <= 0)
    const keepersInXi = fitXi.filter((p) => p.position === 'GK').length
    const leaving = squadRows
      .filter((p) => p.retiring)
      .sort((a, b) => (b.overall_rating ?? 0) - (a.overall_rating ?? 0))

    const readiness = {
      squadSize,
      xi: xi.length,
      bench: bench.length,
      benchWanted: BENCH_WANTED,
      keepers: keepers.length,
      /** fit men in the side he has actually named, and keepers among them */
      fitXi: fitXi.length,
      keepersInXi,
      /** what the squad will hold once everyone flagged has gone */
      afterRetirements: squadSize - leaving.length,
      /** and how many keepers it will have left */
      keepersAfter: keepers.length - keepers.filter((p) => p.retiring).length,
      retiring: leaving.map((p) => ({
        id: p.id as string,
        name: (p.name ?? '') as string,
        position: (p.position ?? '') as string,
        age: Number(p.age ?? 0),
        rating: Number(p.overall_rating ?? 0),
        /** he is in the side the manager is about to lose him from */
        inXi: p.squad_role === 'Starting XI',
      })),
      retiresAt: activeSeason?.end_date ? new Date(rolloverGate(String(activeSeason.end_date))).toISOString() : null,
      windowClosesAt: typeof windowClosesAt === 'string' ? windowClosesAt : null,
      windowOpensAt: typeof windowOpensAt === 'string' ? windowOpensAt : null,
      windowOpen: windowOpen === true,
      now: Date.now(),
    }

    // ---- league and standing ---------------------------------------------
    const { data: membership } = await supabaseAdmin
      .from('league_clubs')
      .select('league_id, played, won, drawn, lost, goals_for, goals_against, points')
      .eq('club_id', club.id)
      .maybeSingle()

    let league = null
    let position: number | null = null
    /**
     * THE RACE (chat 42, Ola: the dashboard "looks too simple, plain, just
     * there"). The page already knew the manager was 2nd of 20 and said it in
     * the smallest text on the screen, beside the form dots, while eight equal
     * boxes of arithmetic took the top of the page. Second in Gold League 1
     * with three going up is the most interesting fact a manager has, so the
     * numbers that make it mean something are sent too.
     *
     * They cost nothing: the whole table is already sorted here to work the
     * position out.
     */
    let race: {
      clubs: number
      leaderPoints: number
      thirdPoints: number | null
      fourthPoints: number | null
      safePoints: number | null
      dropPoints: number | null
    } | null = null

    if (membership) {
      const { data: leagueRow } = await supabaseAdmin
        .from('leagues')
        .select('id, name, tier')
        .eq('id', membership.league_id)
        .maybeSingle()

      league = leagueRow ?? null

      // Work the position out from the whole table rather than storing it.
      // A stored position goes stale the moment any other club plays.
      const { data: table } = await supabaseAdmin
        .from('league_clubs')
        .select('club_id, points, goals_for, goals_against')
        .eq('league_id', membership.league_id)

      if (table && table.length > 0) {
        // Club names are needed as the final tiebreaker so this agrees with
        // /table. Without it, clubs level on everything come back in
        // whatever order Postgres happens to return, and the position on
        // this screen can differ from the table -- or change on refresh.
        const { data: named } = await supabaseAdmin
          .from('clubs')
          .select('id, name')
          .in('id', table.map((r) => r.club_id))

        const nameOf = new Map((named ?? []).map((c) => [c.id, c.name]))

        const sorted = [...table].sort((a, b) => {
          if (b.points !== a.points) return b.points - a.points
          const aGd = a.goals_for - a.goals_against
          const bGd = b.goals_for - b.goals_against
          if (bGd !== aGd) return bGd - aGd
          if (b.goals_for !== a.goals_for) return b.goals_for - a.goals_for
          return (nameOf.get(a.club_id) ?? '').localeCompare(
            nameOf.get(b.club_id) ?? '',
          )
        })
        const idx = sorted.findIndex((r) => r.club_id === club.id)
        position = idx >= 0 ? idx + 1 : null

        // 3rd is the last promotion place and 18th the first relegation one,
        // so those two and the leader are what a position is measured against
        const pointsAt = (i: number) => (sorted[i] ? sorted[i].points : null)
        race = {
          clubs: sorted.length,
          leaderPoints: sorted[0].points,
          thirdPoints: pointsAt(2),
          fourthPoints: pointsAt(3),
          // 17th is the last safe place, 18th the first one that goes down
          safePoints: pointsAt(16),
          dropPoints: pointsAt(17),
        }
      }
    }

    // ---- fixtures --------------------------------------------------------
    const { data: upcoming } = await supabaseAdmin
      .from('matches')
      .select('id, round, match_date, status, home_club_id, away_club_id')
      .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)
      .eq('status', 'scheduled')
      .order('match_date', { ascending: true })
      .limit(1)

    // a match being played right now (score deliberately not selected)
    const { data: live } = await supabaseAdmin
      .from('matches')
      .select('id, round, match_date, status, home_club_id, away_club_id')
      .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)
      .eq('status', 'live')
      .order('match_date', { ascending: true })
      .limit(1)

    const { data: played } = await supabaseAdmin
      .from('matches')
      .select(
        // forfeit and the awarded score, because a form dot must not call a
        // fixture nobody could field a side for a draw (chat 60)
        'id, round, match_date, status, home_club_id, away_club_id, home_score, away_score, forfeit, awarded_home, awarded_away',
      )
      .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)
      .eq('status', 'completed')
      // the form dots are a competitive record: a friendly in among them
      // would read as a win or a defeat that counted for something (054)
      .eq('is_friendly', false)
      // Newest first, and settled. No club has two completed matches at the
      // same kickoff today, but round and id make the five the same five
      // every time if that ever changes. The page turns them round to read
      // oldest to newest.
      .order('match_date', { ascending: false })
      .order('round', { ascending: false })
      .order('id', { ascending: false })
      .limit(5)

    // ---- name the opponents ----------------------------------------------
    const involved = [...(upcoming ?? []), ...(live ?? []), ...(played ?? [])]
    const otherIds = Array.from(
      new Set(
        involved.flatMap((m) =>
          [m.home_club_id, m.away_club_id].filter((id) => id !== club.id),
        ),
      ),
    )

    const names = new Map<string, string>()
    // the opponent's colour, so a fixture card can show both clubs properly
    const colours = new Map<string, string | null>()
    if (otherIds.length > 0) {
      const { data: others } = await supabaseAdmin
        .from('clubs')
        .select('id, name, badge_color')
        .in('id', otherIds)

      for (const o of others ?? []) {
        names.set(o.id, o.name)
        colours.set(o.id, o.badge_color ?? null)
      }
    }

    /**
     * THE SIDE YOUR NEXT OPPONENT IS LIKELY TO PUT OUT (chat 41, from Dare:
     * "opponent players to be seen, so it helps managers to decide their
     * squad").
     *
     * Their eleven and their shape -- what a manager would know from having
     * watched them -- and nothing else. No bench, no reserves, no freshness.
     * It cuts both ways, and the page says so.
     *
     * It lives on the club page beside the fixture, not on the squad page:
     * there it ran into the manager's own list and the two could not be told
     * apart (chat 41, Ola's phone test).
     */
    /** how each side does where this match is being played (chat 43) */
    let form: {
      atHome: boolean
      mine: Tally | null
      theirs: Tally | null
      mineNote: string | null
      theirsNote: string | null
    } | null = null

    let opponent: {
      name: string
      formation: string
      players: { name: string; position: string; overall_rating: number }[]
    } | null = null

    const nextUp = upcoming && upcoming.length > 0 ? upcoming[0] : null
    if (nextUp) {
      const theirId =
        nextUp.home_club_id === club.id ? nextUp.away_club_id : nextUp.home_club_id

      const [{ data: them }, { data: theirXi }] = await Promise.all([
        supabaseAdmin.from('clubs').select('name, selected_formation').eq('id', theirId).maybeSingle(),
        supabaseAdmin
          .from('players')
          .select('name, position, overall_rating')
          .eq('club_id', theirId)
          .eq('squad_role', 'Starting XI')
          .order('overall_rating', { ascending: false }),
      ])

      if (them) {
        opponent = {
          name: them.name,
          formation: them.selected_formation ?? '4-4-2',
          players: theirXi ?? [],
        }
      }

      /**
       * HOW EACH SIDE DOES WHERE THIS MATCH IS BEING PLAYED (chat 43, Ola:
       * "i dont even know that i have not won any away match this season").
       *
       * The league table gives one row per club, so a side unbeaten at home
       * and hopeless on the road reads like a mid-table side -- and the two
       * want managing completely differently. His own club was 8-1-0 at home
       * and 1-4-6 away when he said it.
       *
       * Only the relevant halves are sent: his record where he is playing,
       * theirs where they are. The other two halves are true and not the
       * question in front of him.
       */
      const atHomeNext = nextUp.home_club_id === club.id
      const splits = await formSplit([club.id, theirId])
      form = {
        atHome: atHomeNext,
        mine: splits[club.id]?.[atHomeNext ? 'home' : 'away'] ?? null,
        theirs: splits[theirId]?.[atHomeNext ? 'away' : 'home'] ?? null,
        mineNote: splits[club.id]
          ? worthSaying(splits[club.id][atHomeNext ? 'home' : 'away'], atHomeNext ? 'home' : 'away')
          : null,
        theirsNote: splits[theirId]
          ? worthSaying(splits[theirId][atHomeNext ? 'away' : 'home'], atHomeNext ? 'away' : 'home')
          : null,
      }
    }

    function describe(m: {
      id: string
      round: number | null
      match_date: string | null
      home_club_id: string
      away_club_id: string
      home_score?: number | null
      away_score?: number | null
      forfeit?: string | null
      awarded_home?: number | null
      awarded_away?: number | null
    }) {
      const atHome = m.home_club_id === club!.id
      const opponentId = atHome ? m.away_club_id : m.home_club_id
      const us = atHome ? m.home_score : m.away_score
      const them = atHome ? m.away_score : m.home_score

      /**
       * THE DOT FOLLOWS THE AWARD, AND A FORFEIT IS NOT A DRAW (chat 60).
       *
       * This derivation is the dashboard's own -- the fixtures API has a
       * separate one, and the league table a third in lib/leagueForm.ts.
       * Looking at the real dashboard on the bench with two double
       * forfeits in the record, the table showed W F W F W and this strip
       * showed W D W D W: the same two fixtures, called a forfeit in one
       * place and a draw in the other, on two screens a tap apart.
       *
       * coalesce, not a branch: awarded_home is null on every ordinary
       * match, so this is the played score for all of them.
       */
      const forfeit = (m.forfeit ?? null) as 'home' | 'away' | 'both' | null
      const awardedUs = typeof m.awarded_home === 'number'
        ? (atHome ? m.awarded_home : (m.awarded_away as number))
        : us
      const awardedThem = typeof m.awarded_home === 'number'
        ? (atHome ? (m.awarded_away as number) : m.awarded_home)
        : them

      let outcome: 'W' | 'D' | 'L' | 'F' | null = null
      if (forfeit === 'both') {
        outcome = 'F'
      } else if (typeof awardedUs === 'number' && typeof awardedThem === 'number') {
        outcome = awardedUs > awardedThem ? 'W' : awardedUs === awardedThem ? 'D' : 'L'
      }

      return {
        id: m.id,
        round: m.round,
        kickoff: m.match_date,
        atHome,
        opponent: names.get(opponentId) ?? 'Unknown club',
        opponentColour: colours.get(opponentId) ?? null,
        us: us ?? null,
        them: them ?? null,
        outcome,
      }
    }

    // the best player a manager could sign right now, so coins have a purpose
    let target: { name: string; rating: number; price: number; star: boolean } | null = null
    if (club.league_tier) {
      const { data: best } = await supabaseAdmin.rpc('market_pool', { p_tier: club.league_tier })
      const top = (best ?? [])[0] as
        | { name: string; overall_rating: number; price: number; is_star: boolean }
        | undefined
      if (top) {
        target = {
          name: top.name,
          rating: top.overall_rating,
          price: top.price,
          star: Boolean(top.is_star),
        }
      }
    }

    // ---- news ------------------------------------------------------------
    // A league nobody else appears to live in feels empty. This is what the
    // other clubs have been doing (chat 40).
    const news = membership
      ? await leagueNews(membership.league_id, club.id)
      : []

    /**
     * 113: THE WAGE ANNOUNCEMENT, in the ticker, where the game speaks.
     *
     * The approved rule is a full season in which every bill is shown and
     * nothing is taken, and a manager who has not been told that is a manager
     * who finds out when his coins drop. So the ticker carries it for the
     * whole of that season -- a notice, which leads the ticker, following the
     * academy announcement's precedent (chat 42).
     *
     * IT READS THE DATABASE FOR WHICH SENTENCE TO SAY rather than carrying a
     * hard-coded date, because the day wages begin is the day somebody runs
     * activate_wages and not a day written down in a deploy weeks earlier.
     *
     * As with every other kind here, a failure costs a line of the ticker and
     * never the club page: it is wrapped, and nothing below depends on it.
     */
    try {
      const { data: wageOn } = await supabaseAdmin
        .from('wage_activation').select('activated_at').maybeSingle()
      const { data: bill } = await supabaseAdmin
        .rpc('wage_bill_of', { p_club: club.id, p_tier: club.league_tier })
      const amount = Number(bill ?? 0).toLocaleString('en-GB')

      if (!wageOn?.activated_at && amount !== '0') {
        news.unshift({
          id: 'notice-wages-coming',
          kind: 'notice',
          at: null,
          text: `Players' wages are coming. Your squad would cost ${amount} `
            + 'coins a league match — nothing is being taken yet, and every '
            + 'match now shows you the bill.',
          clubId: club.id,
          mine: true,
        })
      } else if (wageOn?.activated_at) {
        /* for a fortnight after the switch, then it is simply how the game
           works and the ticker goes back to football */
        const since = Date.now() - Date.parse(String(wageOn.activated_at))
        if (since < 14 * 24 * 3600 * 1000)
          news.unshift({
            id: 'notice-wages-begun',
            kind: 'notice',
            at: String(wageOn.activated_at),
            text: `Players' wages are now being paid. Your squad costs `
              + `${amount} coins every league match, out of your coins on the `
              + 'day of the match.',
            clubId: club.id,
            mine: true,
          })
      }
    } catch { /* the ticker is decoration: it must never stop the page */ }

    /**
     * 114: EVERY PLACE PAYS, IN CLUB UPDATES TOO (Ola, 26 November 2026:
     * "why is it not in the club update as well?").
     *
     * The ticker already says it, from the same constants in
     * lib/announcement.ts. This puts the same sentence at the head of the
     * club page's news, where a manager who never watches the bar crawl
     * past will still meet it.
     *
     * IT IS UNSHIFTED LAST, so it sits above the wages notice: the wages
     * line runs for a whole season and this one has a fortnight. The card
     * shows two, so this does push the third item down to the inbox while
     * it lasts -- which is the cost of asking for it there, and it ends by
     * itself at the cutoff.
     *
     * THE BAR FILTERS IT OUT of its NOTICE turn and its LATEST line by this
     * same id, so sending it here does NOT make the ticker say it twice.
     * See the header of components/TransferWindow.tsx.
     *
     * No database read, so nothing to wrap: it is a constant and a clock.
     */
    if (announcementLive()) {
      news.unshift({
        id: ANNOUNCE_ID,
        kind: 'notice',
        at: null,
        text: ANNOUNCE_TEXT,
        clubId: club.id,
        mine: true,
      })
    }

    // ---- the ground ------------------------------------------------------
    const level = Number(club.stadium_level ?? 1)
    const [{ data: cap }, { data: nextCost }] = await Promise.all([
      supabaseAdmin.rpc('stadium_cap', { p_tier: club.league_tier }),
      supabaseAdmin.rpc('stadium_cost', { p_level: level + 1 }),
    ])

    const capped = level >= Number(cap ?? 2)
    const stadium = {
      level,
      cap: Number(cap ?? 2),
      capped,
      nextCost: capped ? null : (nextCost as number | null),
      canAfford: capped ? false : Number(manager.coins ?? 0) >= Number(nextCost ?? Infinity),
    }

    // ---- the training hub (chat 41) -----------------------------------------
    const hub = Number(club.training_facilities_level ?? 1)
    const [{ data: hubCost }, { count: focused }] = await Promise.all([
      supabaseAdmin.rpc('training_cost', { p_level: hub + 1 }),
      supabaseAdmin
        .from('players')
        .select('id', { count: 'exact', head: true })
        .eq('club_id', club.id)
        .eq('training_focus', true),
    ])
    const hubCapped = hubCost === null || hubCost === undefined
    const training = {
      level: hub,
      max: 5,
      slots: hub,
      used: focused ?? 0,
      capped: hubCapped,
      nextCost: hubCapped ? null : Number(hubCost),
      canAfford: hubCapped ? false : Number(manager.coins ?? 0) >= Number(hubCost),
    }

    /** how many bids are waiting for an answer (chat 42) */
    let offersWaiting = 0
    if (club?.id) {
      const { count } = await supabaseAdmin
        .from('offers')
        .select('id', { count: 'exact', head: true })
        .or(`and(to_club_id.eq.${club.id},status.eq.pending),and(from_club_id.eq.${club.id},status.eq.countered)`)
        .gt('expires_at', new Date().toISOString())
      offersWaiting = count ?? 0
    }

    /**
     * Challenges waiting on THIS manager (055). Only ones sent TO him and
     * still unanswered: his own outgoing challenges are not news to him, and
     * counting them would put a badge on his own dashboard for something he
     * did himself.
     *
     * Read from the table every time rather than cached anywhere, so it is
     * the real state after a refresh, a sign-out, or the other manager
     * withdrawing while this page was open. And scoped to his own club, so
     * one manager can never see another's challenges.
     */
    let friendliesWaiting = 0
    if (club?.id) {
      const { count } = await supabaseAdmin
        .from('friendlies')
        .select('id', { count: 'exact', head: true })
        .eq('to_club_id', club.id)
        .eq('status', 'pending')
        .gt('kickoff_at', new Date().toISOString())
      friendliesWaiting = count ?? 0
    }

    /**
     * WHAT HAS HAPPENED TO HIM, as opposed to what is waiting on him (057).
     *
     * friendliesWaiting above counts a thing that still exists -- an
     * unanswered challenge. An acceptance leaves nothing to count: the
     * challenge simply changes state and the manager who sent it is told
     * nothing at all. That is how Ola found out Arsenal had accepted by
     * asking me to read the database. These rows are written by triggers
     * when the event happens, and stay until he has seen them.
     */
    /**
     * JUST THE COUNT (chat 44).
     *
     * The dashboard used to carry the messages themselves and draw them as
     * a stack of cards above the club card, which is exactly what Ola
     * objected to: every new one pushed his league position and his next
     * fixture further down the phone. They live at /inbox now, so this
     * screen needs one number for the icon -- a single cheap count instead
     * of eight rows on every poll.
     */
    let unreadNotifications = 0
    if (club?.id) {
      const { count: unread } = await supabaseAdmin
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('club_id', club.id)
        .is('read_at', null)
      unreadNotifications = unread ?? 0
    }

    return NextResponse.json({
      ok: true,
      offersWaiting,
      friendliesWaiting,
      unreadNotifications,
      stadium,
      training,
      news,
      target,
      manager,
      club,
      league,
      standing: membership
        ? {
            played: membership.played,
            won: membership.won,
            drawn: membership.drawn,
            lost: membership.lost,
            goals_for: membership.goals_for,
            goals_against: membership.goals_against,
            points: membership.points,
          }
        : null,
      position,
      race,
      playingShape,
      squadSize: squadSize ?? 0,
      readiness,
      nextMatch: upcoming && upcoming.length > 0 ? describe(upcoming[0]) : null,
      opponent,
      form,
      liveMatch: live && live.length > 0 ? describe(live[0]) : null,
      recent: (played ?? []).map(describe),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load your dashboard.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}

export interface NewsItem {
  id: string
  kind: 'signing' | 'result' | 'top' | 'retirement' | 'notice' | 'reunion'
  at: string | null
  text: string
  /** the club it is about, so the manager's own news can stand out */
  clubId: string | null
  mine: boolean
}

/**
 * What has happened in this league lately (chat 40).
 *
 * Three kinds, all read from what actually happened rather than written down
 * separately as it happens -- a second copy of the facts drifts from the
 * facts:
 *   - signings, from the transfers table
 *   - a heavy win, from the matches
 *   - who is top, from the table
 */
/** The division above, so an announcement can name it (chat 42, Ola). */
const TIER_LADDER = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']
const tierAbove = (tier: string | null) => {
  const at = TIER_LADDER.indexOf(String(tier ?? ''))
  return at >= 0 && at < TIER_LADDER.length - 1 ? TIER_LADDER[at + 1] : null
}
const tierBelow = (tier: string | null) => {
  const at = TIER_LADDER.indexOf(String(tier ?? ''))
  return at > 0 ? TIER_LADDER[at - 1] : null
}

async function leagueNews(leagueId: string, myClubId: string): Promise<NewsItem[]> {
  const items: NewsItem[] = []

  try {
    const { data: clubRows } = await supabaseAdmin
      .from('clubs')
      .select('id, name, claimed_by')
      .eq('league_id', leagueId)

    // a league's clubs may be recorded by membership rather than on the club
    let clubs = clubRows ?? []
    if (clubs.length === 0) {
      const { data: memberships } = await supabaseAdmin
        .from('league_clubs')
        .select('club_id')
        .eq('league_id', leagueId)
      const ids = (memberships ?? []).map((m) => m.club_id)
      if (ids.length > 0) {
        const { data: named } = await supabaseAdmin
          .from('clubs')
          .select('id, name, claimed_by')
          .in('id', ids)
        clubs = named ?? []
      }
    }

    const nameOf = new Map(clubs.map((c) => [c.id as string, c.name as string]))
    const ids = clubs.map((c) => c.id as string)
    if (ids.length === 0) return []

    /**
     * A NOTICE FROM THE GAME (chat 42).
     *
     * Goalkeepers at every club founded after the middle of September were
     * saved without their keeping attributes -- handling, reflexes, kicking --
     * so the engine read them as ordinary players in goal. It went unnoticed
     * for days. Ola gifted every club 30,000 coins by way of apology, and a
     * gift nobody is told about is no apology at all.
     *
     * Written here, in code, rather than in a table: it is one announcement,
     * it expires on its own, and nothing else in the game needs to know about
     * it. If this becomes a habit, it wants a table of its own.
     */
    /**
     * SOMEBODY WANTS ONE OF YOUR MEN (chat 42, Ola: "how will managers know
     * that they have an offer?").
     *
     * An offer dies unanswered after 24 hours, so a manager who never opens
     * the offers page would lose every deal without knowing one had been
     * made. Each bid for one of his players is news until he answers it.
     */
    try {
      /**
       * Both directions (chat 42, Ola: "when Dare counter bidded, I did not
       * get any notification"). A bid FOR one of his men, and a club asking
       * MORE for one of theirs, both need answering and both die in a day.
       */
      const { data: bids } = await supabaseAdmin
        .from('offers')
        .select('id, fee, counter_fee, status, player_id, from_club_id, to_club_id, created_at')
        .or(`and(to_club_id.eq.${myClubId},status.eq.pending),and(from_club_id.eq.${myClubId},status.eq.countered)`)
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        .limit(5)

      if ((bids ?? []).length > 0) {
        const wantedIds = (bids ?? []).map((b) => b.player_id as string)
        const fromIds = (bids ?? []).flatMap((b) => [
          b.from_club_id as string,
          b.to_club_id as string,
        ])

        const { data: wanted } = await supabaseAdmin
          .from('players')
          .select('id, name')
          .in('id', wantedIds)
        const { data: bidders } = await supabaseAdmin
          .from('clubs')
          .select('id, name')
          .in('id', fromIds)

        const manName = new Map((wanted ?? []).map((p) => [p.id as string, p.name as string]))
        const clubName = new Map((bidders ?? []).map((c) => [c.id as string, c.name as string]))

        for (const b of bids ?? []) {
          const man = manName.get(b.player_id as string) ?? 'player'
          const theirs = b.status === 'countered'
          items.push({
            id: `notice-offer-${b.id}`,
            kind: 'notice',
            at: (b.created_at as string) ?? new Date().toISOString(),
            clubId: myClubId,
            mine: true,
            text: theirs
              ? `${clubName.get(b.to_club_id as string) ?? 'A club'} want ${Number(
                  b.counter_fee ?? b.fee,
                ).toLocaleString('en-GB')} for ${man}. Pay it or let it go within a day.`
              : `${clubName.get(b.from_club_id as string) ?? 'A club'} offer ${Number(
                  b.fee,
                ).toLocaleString('en-GB')} for your ${man}. Answer it within a day.`,
          })
        }
      }
    } catch {
      // an offer notice must never stop the club page loading
    }

    /** Club-to-club offers, from 28 September (chat 42). */
    const OFFERS_UNTIL = Date.parse('2026-10-05T23:00:00Z')
    if (Date.now() < OFFERS_UNTIL) {
      items.push({
        id: 'notice-club-offers',
        kind: 'notice',
        at: new Date().toISOString(),
        clubId: null,
        mine: false,
        text: 'New: tap any club in the table to see its squad and bid for a player.',
      })
    }

    /** Only the keeper is strict, from 28 September (chat 42). */
    const FREEDOM_UNTIL = Date.parse('2026-10-05T23:00:00Z')
    if (Date.now() < FREEDOM_UNTIL) {
      items.push({
        id: 'notice-squad-freedom',
        kind: 'notice',
        at: new Date().toISOString(),
        clubId: null,
        mine: false,
        // Short, because it goes past at speed. The detail is in the guide.
        text: 'New: pick any eleven you like. Only the goalkeeper is fixed.',
      })
    }

    const NOTICE_UNTIL = Date.parse('2026-10-01T23:00:00Z')
    if (Date.now() < NOTICE_UNTIL) {
      items.push({
        id: 'notice-keeper-gift',
        kind: 'notice',
        // Dated NOW on purpose (chat 42). Items with no date are sorted to the
        // end and the list is cut to eight, so the notice fell off a busy day
        // and Ola saw everything except the announcement.
        at: new Date().toISOString(),
        clubId: null,
        mine: false,
        text:
          'Every club has been gifted 30,000 coins. Goalkeepers at the newer clubs were ' +
          'missing their keeping attributes for a few days. That is fixed, and this is the apology.',
      })
    }

    /**
     * THE SEASON JUST GONE (chat 42, Ola, an hour before the first rollover:
     * "is there an announcement who wins the league and promotes to silver?").
     *
     * There was none. The table simply emptied on Sunday night and Monday
     * began, so a manager who had just won his division was told nothing at
     * all. Every human club's finish is now announced for three days: where
     * they came, and whether they went up or down.
     *
     * Read from season_results, which the rollover writes as it closes the
     * season. It holds a row per HUMAN club, so an AI champion cannot be
     * announced -- worth fixing when a division is not mostly people.
     *
     * Deliberately not limited to the manager's own league: a manager who has
     * gone up should see it, and so should the managers he left behind.
     */
    try {
      const { data: closed } = await supabaseAdmin
        .from('seasons')
        .select('id, season_number, aged_at')
        .eq('is_active', false)
        .order('season_number', { ascending: false })
        .limit(1)
        .maybeSingle()

      const agedAt = closed?.aged_at ? new Date(closed.aged_at as string).getTime() : 0
      const threeDays = 3 * 24 * 60 * 60 * 1000

      if (closed?.id && agedAt > 0 && Date.now() - agedAt < threeDays) {
        const { data: finishes } = await supabaseAdmin
          .from('season_results')
          .select('club_id, club_name, league_name, position, points, outcome, tier')
          .eq('season_id', closed.id)
          .order('position', { ascending: true })
          .limit(6)

        const place = (n: number) => {
          const suffix = n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'
          return `${n}${suffix}`
        }

        for (const r of finishes ?? []) {
          const where = String(r.outcome ?? '')
          const up = tierAbove(String(r.tier ?? ''))
          const down = tierBelow(String(r.tier ?? ''))
          const ending =
            where === 'promoted'
              ? up
                ? ` and go up to the ${up} league`
                : ' and go up'
              : where === 'relegated'
                ? down
                  ? ` and go down to the ${down} league`
                  : ' and go down'
                : ''
          items.push({
            id: `season-${closed.season_number}-${r.club_id}`,
            kind: 'notice',
            at: closed.aged_at as string,
            clubId: r.club_id as string,
            mine: r.club_id === myClubId,
            text:
              Number(r.position) === 1
                ? `${r.club_name} won ${r.league_name} with ${r.points} points${ending}.`
                : `${r.club_name} finished ${place(Number(r.position))} in ${r.league_name} on ${r.points} points${ending}.`,
          })
        }
      }
    } catch {
      // an announcement must never stop the club page loading
    }

    // ---- signings --------------------------------------------------------
    const { data: moves } = await supabaseAdmin
      .from('transfers')
      .select('id, player_id, to_club_id, price, transfer_type, created_at, swap_with')
      .in('to_club_id', ids)
      // A SIGNING IS NEWS FOR 48 HOURS (chat 41, Ola's decision). After that
      // it is simply a fact about somebody's squad. The window is Monday and
      // Tuesday, so the news is full of business at the start of a season and
      // back to results by the weekend.
      //
      // This also fixes signings outliving the season they happened in: the
      // other two kinds of news are worked out from matches, which the rollover
      // wipes, while the transfers table is kept. Last week's business was
      // still being announced in a new season.
      .gte('created_at', new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString())
      .order('created_at', { ascending: false })
      .limit(8)

    // the man going the other way counts too, so a swap can be named in full
    const playerIds = (moves ?? [])
      .flatMap((m) => [m.player_id, m.swap_with])
      .filter(Boolean) as string[]
    const players = new Map<string, { name: string; rating: number; profile: string | null }>()
    if (playerIds.length > 0) {
      const { data: rows } = await supabaseAdmin
        .from('players')
        .select('id, name, overall_rating, profile')
        .in('id', playerIds)
      for (const r of rows ?? []) {
        players.set(r.id as string, {
          name: r.name as string,
          rating: r.overall_rating as number,
          profile: (r.profile as string) ?? null,
        })
      }
    }

    for (const m of moves ?? []) {
      const who = players.get(m.player_id as string)
      const buyer = nameOf.get(m.to_club_id as string)
      if (!who || !buyer) continue
      const star = m.transfer_type === 'star'
      const paid = Number(m.price ?? 0)

      /**
       * A SWAP READS LIKE A SWAP (chat 42, Ola: "it says i bought a player for
       * 20k coins, whereas i swapped him with one of my big players and topped
       * it with 20k"). The deal is one sentence naming both men, and the
       * balance is only mentioned by the club that actually paid it -- it
       * changes hands once, so saying it twice was wrong as well as confusing.
       */
      const swapped = m.swap_with ? players.get(m.swap_with as string) : null
      const text = swapped
        ? `${buyer} have signed ${who.name}, ${who.profile ?? 'rated ' + who.rating}, in exchange for ${swapped.name}${
            paid > 0 ? ` and ${paid.toLocaleString('en-GB')} coins.` : '.'
          }`
        : `${buyer} have signed ${who.name}, ${who.profile ?? 'rated ' + who.rating}${
            star ? ', for a club record' : ''
          } — ${
            paid > 0 ? `${paid.toLocaleString('en-GB')} coins.` : 'on a free transfer.'
          }`

      items.push({
        id: `t-${m.id}`,
        kind: 'signing',
        at: (m.created_at as string) ?? null,
        clubId: m.to_club_id as string,
        mine: m.to_club_id === myClubId,
        text,
      })
    }

    // ---- retirements (chat 41) -------------------------------------------
    // Ola: "announce in news when a star player, or player with high rating
    // retires." Anyone rated 65 or more, or a star, for 48 hours like a signing.
    const { data: goodbyes } = await supabaseAdmin
      .from('transfers')
      .select('id, player_id, from_club_id, created_at')
      .eq('transfer_type', 'retired')
      .in('from_club_id', ids)
      .gte('created_at', new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString())
      .order('created_at', { ascending: false })
      .limit(8)

    const goneIds = (goodbyes ?? []).map((g) => g.player_id).filter(Boolean)
    if (goneIds.length > 0) {
      const { data: gone } = await supabaseAdmin
        .from('players')
        .select('id, name, age, overall_rating, is_star')
        .in('id', goneIds)
      const byId = new Map((gone ?? []).map((g) => [g.id as string, g]))
      for (const g of goodbyes ?? []) {
        const who = byId.get(g.player_id as string)
        const club = nameOf.get(g.from_club_id as string)
        if (!who || !club) continue
        if (!who.is_star && Number(who.overall_rating) < 65) continue
        items.push({
          id: `r-${g.id}`,
          kind: 'retirement',
          at: (g.created_at as string) ?? null,
          clubId: g.from_club_id as string,
          mine: g.from_club_id === myClubId,
          text: `${who.name} of ${club} has retired at ${who.age}, still rated ${who.overall_rating}.`,
        })
      }
    }

    // ---- a heavy win ------------------------------------------------------
    const { data: results } = await supabaseAdmin
      .from('matches')
      .select('id, match_date, home_club_id, away_club_id, home_score, away_score')
      .eq('status', 'completed')
      .eq('league_id', leagueId)
      .order('match_date', { ascending: false })
      .limit(30)

    for (const r of results ?? []) {
      const h = Number(r.home_score ?? 0)
      const a = Number(r.away_score ?? 0)
      if (Math.abs(h - a) < 3) continue
      const winnerId = (h > a ? r.home_club_id : r.away_club_id) as string
      const loserId = (h > a ? r.away_club_id : r.home_club_id) as string
      const winner = nameOf.get(winnerId)
      const loser = nameOf.get(loserId)
      if (!winner || !loser) continue
      items.push({
        id: `m-${r.id}`,
        kind: 'result',
        at: (r.match_date as string) ?? null,
        clubId: winnerId,
        mine: winnerId === myClubId,
        text: `${winner} ${Math.max(h, a)}-${Math.min(h, a)} ${loser}.`,
      })
      if (items.filter((i) => i.kind === 'result').length >= 4) break
    }

    // ---- a man against the club that sold him (chat 65) --------------------
    items.push(...(await formerClubNews(myClubId, nameOf)))

    // ---- who is top -------------------------------------------------------
    // Sorted the way the TABLE sorts (chat 40). Asking the database for the
    // highest points and taking the first row named whichever club Postgres
    // happened to return first when two were level -- so the news could call
    // one club top while the table showed another above it.
    const { data: table } = await supabaseAdmin
      .from('league_clubs')
      .select('club_id, points, played, goals_for, goals_against')
      .eq('league_id', leagueId)

    const standings = [...(table ?? [])].sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points
      const aGd = a.goals_for - a.goals_against
      const bGd = b.goals_for - b.goals_against
      if (bGd !== aGd) return bGd - aGd
      if (b.goals_for !== a.goals_for) return b.goals_for - a.goals_for
      return (nameOf.get(a.club_id as string) ?? '').localeCompare(
        nameOf.get(b.club_id as string) ?? '',
      )
    })

    /**
     * CHAMPIONS BEFORE THE ROLLOVER (chat 42, Ola, two hours before the last
     * whistle of the first full season: "I want the announcement before the
     * rollover").
     *
     * The season is decided when the last match ends, but the rollover does
     * not run until 22:00, so for an hour the league is won and nothing says
     * so. If no match is left to play, we say it now: who are champions, and
     * which clubs go up when the season closes tonight.
     *
     * The league table is the truth here, not season_results -- that is not
     * written until the rollover.
     */
    const { count: leftToPlay } = await supabaseAdmin
      .from('matches')
      .select('id', { count: 'exact', head: true })
      .eq('league_id', leagueId)
      .neq('status', 'completed')

    const decided = (leftToPlay ?? 0) === 0 && standings.length > 0

    if (decided) {
      const { data: thisLeague } = await supabaseAdmin
        .from('leagues')
        .select('name, tier')
        .eq('id', leagueId)
        .maybeSingle()
      const leagueName = (thisLeague?.name as string) ?? null
      const upTier = tierAbove((thisLeague?.tier as string) ?? null)
      const champion = standings[0]
      const name = nameOf.get(champion.club_id as string)
      if (name) {
        items.push({
          id: `champions-${champion.club_id}`,
          kind: 'notice',
          at: new Date().toISOString(),
          clubId: champion.club_id as string,
          mine: champion.club_id === myClubId,
          text: `${name} are champions of ${leagueName ?? 'the league'} with ${champion.points} points. The season closes tonight.`,
        })
      }

      for (const [i, row] of standings.slice(1, 3).entries()) {
        const up = nameOf.get(row.club_id as string)
        if (!up) continue
        items.push({
          id: `up-${row.club_id}`,
          kind: 'notice',
          at: new Date().toISOString(),
          clubId: row.club_id as string,
          mine: row.club_id === myClubId,
          text: `${up} finish ${i === 0 ? '2nd' : '3rd'} on ${row.points} points${
            upTier ? ` and go up to the ${upTier} league` : ''
          } if they are eligible.`,
        })
      }
    }

    const leader = standings[0]
    if (leader && Number(leader.played ?? 0) > 0) {
      const name = nameOf.get(leader.club_id as string)
      const second = standings[1]
      const clear = second ? Number(leader.points) - Number(second.points) : 0
      if (name) {
        items.push({
          id: `top-${leader.club_id}`,
          kind: 'top',
          at: null,
          clubId: leader.club_id as string,
          mine: leader.club_id === myClubId,
          text:
            clear > 0
              ? `${name} lead the league by ${clear} point${clear === 1 ? '' : 's'}.`
              : `${name} are top of the league.`,
        })
      }
    }
  } catch {
    // news is decoration: it must never stop the club page loading
    return items
  }

  // newest first, with the standing note last
  return items
    .sort((x, y) => {
      if (!x.at) return 1
      if (!y.at) return -1
      return new Date(y.at).getTime() - new Date(x.at).getTime()
    })
    .slice(0, 8)
}

/**
 * A MAN AGAINST THE CLUB THAT SOLD HIM (chat 65).
 *
 * Worked out from what already happened, like the rest of this feed: the
 * transfer rows say who used to be where, matches.lineup_before says who was
 * actually on the pitch at kickoff, and the commentary says who scored.
 * Nothing is written down separately, because a second copy of the facts
 * drifts from the facts.
 *
 * Scope is the manager's OWN next fixture and his last completed one. Doing
 * it for every club in the league would mean reading twenty squads and their
 * transfer histories on every dashboard load, which is a lot of work for a
 * line about somebody else's full-back. The league-wide version can come
 * when there is a reason to pay for it.
 *
 * lib/formerClub decides what may be said. Before kickoff a man COULD face
 * them, because his manager has not picked the side yet; afterwards only
 * what the record shows, and nothing at all for a substitute who never came
 * on. A goal is only his if one man of that name was on the pitch.
 *
 * As with every other kind here, a failure costs a line of news and never
 * the page.
 */
async function formerClubNews(
  myClubId: string,
  nameOf: Map<string, string>,
): Promise<NewsItem[]> {
  const out: NewsItem[] = []
  try {
    /**
     * TWO QUERIES, NOT ONE.
     *
     * The first version of this asked for a club's sixteen most recent
     * matches by date and picked the next and the last out of them. Mid
     * season every one of those sixteen is a fixture that has not been
     * played -- the whole remaining season is dated later than anything
     * already finished -- so the completed match never came back and a
     * post-match story could not appear at all. It is the same shape as
     * the Form bug: taking the newest N and then filtering is not the same
     * as asking for the newest of each kind.
     *
     * So the soonest unplayed one and the most recently finished one are
     * asked for separately, each with its own ordering.
     */
    const mine = `home_club_id.eq.${myClubId},away_club_id.eq.${myClubId}`
    const FIELDS = 'id, match_date, status, home_club_id, away_club_id, lineup_before, commentary'
    const [{ data: soonest }, { data: latest }] = await Promise.all([
      supabaseAdmin.from('matches').select(FIELDS).or(mine)
        .eq('status', 'scheduled')
        .order('match_date', { ascending: true })
        .limit(1),
      supabaseAdmin.from('matches').select(FIELDS).or(mine)
        .eq('status', 'completed')
        .order('match_date', { ascending: false })
        .limit(1),
    ])

    const wanted = [...(soonest ?? []), ...(latest ?? [])]
    if (wanted.length === 0) return out

    const clubIds = Array.from(
      new Set(wanted.flatMap((m) => [m.home_club_id as string, m.away_club_id as string])),
    )
    const { data: men } = await supabaseAdmin
      .from('players')
      .select('id, name, club_id, overall_rating')
      .in('club_id', clubIds)
    if (!men || men.length === 0) return out

    const { data: moves } = await supabaseAdmin
      .from('transfers')
      .select('player_id, from_club_id, to_club_id, price, created_at, season_id')
      .in('player_id', men.map((p) => p.id as string))
    if (!moves || moves.length === 0) return out

    /**
     * THE SEASON A MOVE HAPPENED IN, READ RATHER THAN RECKONED (chat 97).
     *
     * A Tactix FM season is seven real days, so counting the calendar made
     * "three weeks ago" out of three whole seasons. transfers.season_id has
     * always carried the answer; this looks up the numbers for the seasons
     * the rows actually name, and the number of the season being played, and
     * lets lib/formerClub say "last season" instead.
     *
     * A row with no season_id gets null, and null means the story says
     * nothing about when. Nothing is inferred from the dates.
     */
    const seasonIds = Array.from(new Set(
      moves.map((m) => (m.season_id as string | null) ?? null).filter((x): x is string => Boolean(x)),
    ))
    const seasonNo = new Map<string, number>()
    if (seasonIds.length > 0) {
      const { data: ss } = await supabaseAdmin
        .from('seasons').select('id, season_number').in('id', seasonIds)
      for (const x of ss ?? []) seasonNo.set(x.id as string, Number(x.season_number))
    }
    const { data: liveSeason } = await supabaseAdmin
      .from('seasons').select('season_number').eq('is_active', true)
      .order('season_number', { ascending: false }).limit(1)
    const nowSeason = liveSeason?.[0]?.season_number != null
      ? Number(liveSeason[0].season_number)
      : null

    /**
     * The ids go through as well as the names, because reunionsIn matches on
     * the id: a club can be renamed, and comparing names misses the reunion
     * (or invents one, once a freed name is handed to another club).
     *
     * The NAMES here stay the current ones, deliberately. The story is about
     * the side he is about to face, and that side is called what it is
     * called today -- not what it was called when he left.
     */
    const resolved = moves.map((m) => ({
      playerId: m.player_id as string,
      fromClubId: (m.from_club_id as string | null) ?? null,
      toClubId: (m.to_club_id as string | null) ?? null,
      fromClub: m.from_club_id ? (nameOf.get(m.from_club_id as string) ?? null) : null,
      toClub: m.to_club_id ? (nameOf.get(m.to_club_id as string) ?? null) : null,
      season: m.season_id ? (seasonNo.get(m.season_id as string) ?? null) : null,
      fee: Number(m.price ?? 0),
      at: m.created_at as string,
    }))
    const squadOf = men.map((p) => ({
      id: p.id as string,
      name: p.name as string,
      clubId: p.club_id as string,
      rating: Number(p.overall_rating ?? 0),
    }))

    const now = new Date()

    for (const m of wanted) {
      const sides = [m.home_club_id as string, m.away_club_id as string]
        .map((id) => ({ id, name: nameOf.get(id) ?? '' }))
        .filter((s) => s.name !== '')
      if (sides.length !== 2) continue

      const here = squadOf.filter((p) => sides.some((s) => s.id === p.clubId))
      const reunions = reunionsIn(here, resolved, sides)
      if (reunions.length === 0) continue

      if (m.status === 'scheduled') {
        const line = beforeTheMatch(reunions, nowSeason)
        if (line) {
          out.push({
            id: `reunion-${m.id}`,
            kind: 'reunion',
            at: m.match_date as string,
            clubId: myClubId,
            mine: true,
            text: `${sides[0].name} v ${sides[1].name}: ${line}`,
          })
        }
        continue
      }

      // what the record says actually happened
      const lineup = (m.lineup_before ?? null) as
        | { home?: { xi?: string[] }; away?: { xi?: string[] } }
        | null
      const startedIds = [...(lineup?.home?.xi ?? []), ...(lineup?.away?.xi ?? [])]
      const events = Array.isArray(m.commentary)
        ? (m.commentary as { type?: string; player?: string | null }[])
        : []
      const cameOnNames = events
        .filter((e) => e.type === 'substitution' && e.player)
        .map((e) => String(e.player))
      const scorerNames = events
        .filter((e) => (e.type === 'goal' || e.type === 'penalty_goal') && e.player)
        .map((e) => String(e.player))
      const onThePitch = squadOf.filter((p) => startedIds.includes(p.id)).map((p) => p.name)

      for (const [i, line] of afterTheMatch(reunions, {
        startedIds,
        cameOnNames,
        scorerNames,
        namesOnThePitch: [...onThePitch, ...cameOnNames],
      }, nowSeason).entries()) {
        out.push({
          id: `reunion-done-${m.id}-${i}`,
          kind: 'reunion',
          at: m.match_date as string,
          clubId: myClubId,
          mine: true,
          text: line,
        })
      }
    }
  } catch {
    // a missing story must never stop the dashboard loading
  }
  return out
}
