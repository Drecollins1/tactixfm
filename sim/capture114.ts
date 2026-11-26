/**
 * Tactix FM — what 114_CAPTURE_PRODUCTION.sql's export says, read once
 *
 * NO DATABASE, NO SIDE EFFECTS. Shared by sim/114-from-capture.ts, which
 * checks an export and builds a rollback out of it, and by
 * sim/114-against-production-body.ts, which installs the captured body on
 * the bench and rehearses against it. One parser, one list of baselines, one
 * copy of each anchor: three copies of an anchor is how two of them come to
 * disagree.
 */
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

/** 114's accepted baselines. These must agree with the migration's v_ok. */
export const BASELINES: Record<string, string> = {
  '6fdba0593997f8ff46607c8bd52a2cbc': 'production, 15 Nov 2026, via the 105 audit',
  '3f351d342390443ad49cc4a015bd8474': 'the bench, 26 Nov 2026',
}

/** The full multi-line anchors 114 splices on, not proxies for them. */
export const ANCHORS: Record<string, string> = {
  apply_rollover:
`  insert into season_results (season_id, season_number, club_id, manager_id,
    club_name, league_name, tier, position, played, won, drawn, lost,
    goals_for, goals_against, points, outcome, eligible)
  select v_old, v_old_number, r.club_id, r.manager_id, r.club_name, r.league_name,
         r.tier, r.position, r.played, r.won, r.drawn, r.lost,
         r.goals_for, r.goals_against, r.points, r.outcome, r.eligible
    from jsonb_to_recordset(coalesce(p_plan->'results', '[]'::jsonb)) as r(
      club_id uuid, manager_id uuid, club_name text, league_name text, tier text,
      position integer, played integer, won integer, drawn integer, lost integer,
      goals_for integer, goals_against integer, points integer,
      outcome text, eligible boolean);`,
  season_results_match_frozen_plan:
`        as r(club_id uuid, position integer, outcome text, eligible boolean)
     where r.club_id  = new.club_id
       and r.position = new.position
       and r.outcome  = new.outcome
       and r.eligible = new.eligible`,
}

export const FNS = Object.keys(ANCHORS)

export const lf = (s: string) => s.replace(/\r/g, '')
export const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex')
export const count = (hay: string, needle: string) =>
  needle.length === 0 ? 0 : (hay.length - hay.split(needle).join('').length) / needle.length

/** RFC4180, which is what the SQL editor exports: quotes doubled, newlines kept */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const t = text.replace(/^﻿/, '')
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]
    if (quoted) {
      if (ch === '"') {
        if (t[i + 1] === '"') { cell += '"'; i++ } else quoted = false
      } else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else if (ch !== '\r') cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  const head = (rows.shift() ?? []).map((h) => h.trim())
  return rows
    .filter((r) => r.some((v) => v !== ''))
    .map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])))
}

export type CaptureRow = Record<string, string>

export function loadCapture(file: string) {
  const rows = parseCsv(readFileSync(file, 'utf8'))
  const byName: Record<string, CaptureRow> = {}
  for (const r of rows) byName[r.name] = r
  return { rows, byName }
}
