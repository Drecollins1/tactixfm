/**
 * Tactix FM — a Supabase that lives in memory, for testing server routes.
 *
 * WHY. The local and Preview environments share the PRODUCTION Supabase
 * project (Ola, repeatedly: no test fixtures in the production database, no
 * unnecessary production writes, nothing that touches a real manager's
 * squad). So a route cannot be tested by pointing it at the real thing, and
 * stubbing the client would test the stub rather than the route.
 *
 * Instead this serves enough of PostgREST and GoTrue over HTTP for the real
 * supabaseAdmin client to talk to, backed by plain arrays. The route under
 * test is the route that ships: its own queries, its own client, its own
 * error handling. Only the database is pretend.
 *
 * It implements what the squad route actually uses and nothing else: eq,
 * neq, in, or, limit, order, select, PATCH with filters, and the RPCs.
 * Anything it is asked for and does not know, it refuses loudly rather than
 * answering wrongly.
 *
 * IT CAN ALSO BE AN OLDER DATABASE, OR A BROKEN ONE (9 November). A route
 * that has to tell "migration 087 has not been applied" apart from "the
 * database just failed" can only be tested against something that can be
 * both. `absent` makes a column or a function missing, with the codes
 * PostgreSQL and PostgREST really use -- 42703 and PGRST202, checked
 * against the production project -- and `breakOn` makes a request fail for
 * some other reason entirely.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

export type Row = Record<string, unknown>

export interface Fake {
  url: string
  tables: Record<string, Row[]>
  /** every PATCH the route made, in order */
  writes: { table: string; patch: Row; matched: number }[]
  rpcs: { name: string; args: Row }[]
  user: { id: string }
  close: () => Promise<void>
  reset: () => void
  /**
   * Pretend this column or function does not exist, as a database without
   * migration 087 does. Names are 'players.pitch_slot' for a column and
   * 'rpc:set_pitch_slots' for a function.
   */
  absent: (...names: string[]) => void
  /**
   * Pretend a request fails for a reason that is NOT an absent migration:
   * a dropped connection, a serialisation failure, a revoked grant.
   */
  breakOn: (what: { select?: string; rpc?: string; patch?: string },
    err: { status?: number; code: string; message: string }) => void
  /** back to a working, fully migrated database */
  mend: () => void
}

interface Fault {
  what: { select?: string; rpc?: string; patch?: string }
  err: { status?: number; code: string; message: string }
}

function matches(row: Row, filters: [string, string][]): boolean {
  for (const [key, raw] of filters) {
    if (key === 'or') {
      // or=(home_club_id.eq.X,away_club_id.eq.Y)
      const inner = raw.replace(/^\(|\)$/g, '').split(',')
      const any = inner.some((clause) => {
        const [col, op, ...rest] = clause.split('.')
        const value = rest.join('.')
        if (op !== 'eq') throw new Error(`fake-supabase: or with ${op}`)
        return String(row[col] ?? '') === value
      })
      if (!any) return false
      continue
    }
    const dot = raw.indexOf('.')
    const op = raw.slice(0, dot)
    const value = raw.slice(dot + 1)
    const cell = row[key]
    if (op === 'eq') {
      if (String(cell ?? '') !== value) return false
    } else if (op === 'neq') {
      if (String(cell ?? '') === value) return false
    } else if (op === 'in') {
      const list = value.replace(/^\(|\)$/g, '').split(',').map((v) => v.replace(/^"|"$/g, ''))
      if (!list.includes(String(cell ?? ''))) return false
    } else if (op === 'is') {
      const want = value === 'null' ? null : value
      if ((cell ?? null) !== want) return false
    } else {
      throw new Error(`fake-supabase: filter ${key}=${raw}`)
    }
  }
  return true
}

const OBJECT = 'application/vnd.pgrst.object+json'

export async function startFakeSupabase(seed: {
  tables: Record<string, Row[]>
  user: { id: string }
}): Promise<Fake> {
  const state: Fake = {
    url: '',
    tables: structuredClone(seed.tables),
    writes: [],
    rpcs: [],
    user: seed.user,
    close: async () => {},
    reset: () => {
      state.tables = structuredClone(seed.tables)
      state.writes = []
      state.rpcs = []
      gone.clear()
      faults.length = 0
    },
    absent: (...names) => { for (const n of names) gone.add(n) },
    breakOn: (what, err) => { faults.push({ what, err }) },
    mend: () => { gone.clear(); faults.length = 0 },
  }

  /** columns and functions this database does not have */
  const gone = new Set<string>()
  /** and requests it fails for some other reason */
  const faults: Fault[] = []

  /** PostgREST's own answer when a function is not in the schema cache. */
  const noFunction = (name: string) => ({
    status: 404,
    body: {
      code: 'PGRST202',
      message: `Could not find the function public.${name} in the schema cache`,
      hint: null, details: null,
    },
  })

  /** PostgreSQL's own answer when a column is not there. */
  const noColumn = (table: string, col: string) => ({
    status: 400,
    body: {
      code: '42703',
      message: `column ${table}.${col} does not exist`,
      hint: null, details: null,
    },
  })

  const faultFor = (what: { select?: string; rpc?: string; patch?: string }) =>
    faults.find((f) =>
      (f.what.rpc !== undefined && f.what.rpc === what.rpc)
      || (f.what.select !== undefined && what.select !== undefined
          && what.select.includes(f.what.select))
      || (f.what.patch !== undefined && what.patch !== undefined
          && what.patch.includes(f.what.patch)))

  const server = http.createServer((req, res) => {
    const send = (code: number, body: unknown) => {
      const text = body === undefined ? '' : JSON.stringify(body)
      res.writeHead(code, { 'content-type': 'application/json' })
      res.end(text)
    }

    const read = () =>
      new Promise<string>((resolve) => {
        let raw = ''
        req.on('data', (c) => { raw += c })
        req.on('end', () => resolve(raw))
      })

    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://x')
        const path = url.pathname

        if (path === '/auth/v1/user') {
          const auth = req.headers.authorization ?? ''
          if (!auth.toLowerCase().startsWith('bearer ') || auth.slice(7).trim() === '') {
            return send(401, { message: 'no token' })
          }
          if (auth.slice(7).trim() === 'bad-token') return send(401, { message: 'bad token' })
          return send(200, { id: state.user.id, aud: 'authenticated', role: 'authenticated' })
        }

        if (path.startsWith('/rest/v1/rpc/')) {
          const name = path.slice('/rest/v1/rpc/'.length)
          const args = JSON.parse((await read()) || '{}') as Row
          state.rpcs.push({ name, args })

          const broke = faultFor({ rpc: name })
          if (broke) return send(broke.err.status ?? 400, broke.err)
          if (gone.has(`rpc:${name}`)) {
            const out = noFunction(name)
            return send(out.status, out.body)
          }

          /**
           * set_pitch_slots, with the same refusals as the real function in
           * migration 087 and the same all-or-nothing write. The checks are
           * repeated rather than shared because the point of them here is
           * that the ROUTE meets them the way it would in production: the
           * SQL is tested by applying it to the bench.
           */
          if (name === 'set_pitch_slots') {
            if (gone.has('players.pitch_slot')) {
              const out = noColumn('players', 'pitch_slot')
              return send(out.status, out.body)
            }
            const club = String(args.p_club_id)
            const given = (args.p_places as { playerId: string; slot: number }[]) ?? []
            const players = state.tables.players ?? []
            const xi = players.filter((p) =>
              String(p.club_id) === club && p.squad_role === 'Starting XI')
            const ids = new Set(xi.map((p) => String(p.id)))
            const bad = (why: string) =>
              send(400, { code: 'P0001', message: `BAD_PLACES: ${why}` })

            const seenId = new Set<string>()
            const seenSlot = new Set<number>()
            for (const g of given) {
              if (!Number.isInteger(g.slot) || g.slot < 0 || g.slot > 10) {
                return bad('that is not a place on the pitch.')
              }
              if (seenId.has(g.playerId)) return bad('a player was given two places.')
              if (seenSlot.has(g.slot)) {
                return bad('two players cannot stand in the same place.')
              }
              if (!ids.has(g.playerId)) {
                return bad('one of those players is not in your Starting XI.')
              }
              seenId.add(g.playerId)
              seenSlot.add(g.slot)
            }
            if (seenId.size !== ids.size) {
              return bad(`an arrangement must place all ${ids.size} of your eleven,`
                + ` not ${seenId.size}.`)
            }

            // all of it, in one go, exactly as the function does
            const at = new Map(given.map((g) => [g.playerId, g.slot]))
            for (const p of players) {
              if (String(p.club_id) !== club) continue
              p.pitch_slot = p.squad_role === 'Starting XI'
                ? (at.get(String(p.id)) ?? null)
                : null
            }
            state.writes.push({ table: 'rpc:set_pitch_slots', patch: { places: given.length }, matched: given.length })
            return send(200, given.length)
          }

          if (name === 'set_lineup') {
            const club = String(args.p_club_id)
            const xi = (args.p_xi as string[]) ?? []
            const bench = (args.p_bench as string[]) ?? []
            const players = state.tables.players ?? []
            for (const p of players) {
              if (String(p.club_id) !== club) continue
              p.squad_role = xi.includes(String(p.id))
                ? 'Starting XI'
                : bench.includes(String(p.id))
                  ? 'Bench'
                  : 'Reserve'
            }
            return send(200, null)
          }
          return send(400, { message: `fake-supabase: rpc ${name}` })
        }

        if (!path.startsWith('/rest/v1/')) return send(404, { message: path })
        const table = path.slice('/rest/v1/'.length)
        const asked = url.searchParams.get('select') ?? ''
        for (const col of asked.split(/[,()]/).map((c) => c.trim()).filter(Boolean)) {
          if (gone.has(`${table}.${col}`)) {
            const out = noColumn(table, col)
            return send(out.status, out.body)
          }
        }
        {
          const broke = faultFor({ select: `${table}.${asked}` })
          if (broke && req.method === 'GET') return send(broke.err.status ?? 400, broke.err)
        }
        const rows = state.tables[table] ?? (state.tables[table] = [])

        const filters: [string, string][] = []
        let order: string | null = null
        let limit: number | null = null
        for (const [k, v] of url.searchParams) {
          if (k === 'select') continue
          else if (k === 'order') order = v
          else if (k === 'limit') limit = Number(v)
          else filters.push([k, v])
        }

        let hit = rows.filter((r) => matches(r, filters))
        if (order) {
          const [col, dir] = order.split('.')
          hit = [...hit].sort((a, b) => {
            const x = Number(a[col] ?? 0)
            const y = Number(b[col] ?? 0)
            return dir === 'desc' ? y - x : x - y
          })
        }

        if (req.method === 'GET') {
          if (limit !== null) hit = hit.slice(0, limit)
          if ((req.headers.accept ?? '').includes(OBJECT)) {
            if (hit.length === 1) return send(200, hit[0])
            return send(406, {
              code: 'PGRST116',
              message: `JSON object requested, multiple (or no) rows returned`,
              details: `Results contain ${hit.length} rows`,
            })
          }
          return send(200, hit)
        }

        if (req.method === 'PATCH') {
          const patch = JSON.parse((await read()) || '{}') as Row
          state.writes.push({ table, patch: { ...patch }, matched: hit.length })
          for (const r of hit) Object.assign(r, patch)
          if ((req.headers.prefer ?? '').includes('return=representation')) {
            if ((req.headers.accept ?? '').includes(OBJECT)) {
              return hit.length === 1
                ? send(200, hit[0])
                : send(406, { code: 'PGRST116', message: 'no object' })
            }
            return send(200, hit)
          }
          return send(204, undefined)
        }

        return send(405, { message: `fake-supabase: ${req.method} ${table}` })
      } catch (err) {
        return send(500, { message: err instanceof Error ? err.message : String(err) })
      }
    })()
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  state.url = `http://127.0.0.1:${port}`
  state.close = () => new Promise<void>((resolve) => server.close(() => resolve()))
  return state
}
