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
 * neq, in, or, limit, order, select, PATCH with filters, and the two RPCs.
 * Anything it is asked for and does not know, it refuses loudly rather than
 * answering wrongly.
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
    },
  }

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
