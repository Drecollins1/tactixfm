/**
 * Tactix FM — controlled API answers, for driving a real screen.
 *
 * WHY THIS EXISTS. /dev/offer renders the chooser with fixtures, which shows
 * what it LOOKS like and nothing about whether the page around it fetches,
 * submits and retries correctly -- the parent's own `loadLoanInfo`,
 * `askLoan`, its four load states and its Try again. Those only run on
 * app/club/[id], which needs a session and real data to draw anything.
 *
 * So the transport is swapped and NOTHING ELSE IS. Every line of the page's
 * own logic runs; only the answers are scripted.
 *
 * IT FAILS CLOSED. The first version ended `if (!key) return real(...)`,
 * so anything the script forgot went straight to the real backend -- and
 * "it is only localhost" is not isolation: the dev server holds the bench's
 * service key, and a POST nobody scripted would have been a real write to a
 * real database. An unscripted application request is now REFUSED and
 * recorded, which is the behaviour that makes a missing entry a test
 * failure instead of a silent success.
 *
 * Only the framework's own assets are let through, because the page cannot
 * render without them and none of them is an API.
 *
 * THE GATE IS THE HOSTNAME, not an env var. `process.env` reaches the client
 * only through NEXT_PUBLIC_, which is a build-time string and could be wrong
 * in a build nobody checked. `localhost` cannot be www.tactixfm.com, and the
 * flag lives in sessionStorage, which starts empty in every tab. Both must
 * be true, so this is dead code anywhere a manager will ever be.
 *
 * Usage, from the browser console on a localhost page. KEYS ARE
 * `METHOD /pathname`, matched exactly -- never by substring, so one route's
 * read and write cannot be confused for each other:
 *
 *   sessionStorage.setItem('tactix.mock', JSON.stringify({
 *     'GET /api/me':     [{ status: 200, body: {...} }],
 *     'GET /api/loans':  [{ status: 500, body: {...} }, { status: 200, body: {...} }],
 *     'POST /api/loans': [{ status: 200, body: {...} }],
 *   }))
 *
 * Each entry is a QUEUE: the first call takes the first answer, the second
 * the second, and the last one repeats. That is what makes "fail, then Try
 * again, then succeed" a thing a test can actually stage.
 *
 * What was refused is in `window.__tactixUnexpected`. A journey that ends
 * with anything in it has not proved what it set out to.
 */

interface Scripted {
  status: number
  body: unknown
  /** milliseconds before answering, so a loading state can be looked at */
  delay?: number
  /**
   * Send `body` as text/plain rather than JSON. This is how the OTHER
   * failure is staged: the server acted, and the reply was lost or truncated
   * on the way back, so `res.json()` throws on something that is not JSON.
   * From inside the page that is a different throw site from a refused
   * request and must still be reported as "we do not know".
   */
  raw?: boolean
}

interface MockWindow {
  __tactixMockOn?: boolean
  __tactixCalls?: { key: string; at: number }[]
  /** every request that had no entry and was refused: test failures, all */
  __tactixUnexpected?: { key: string; why: string; at: number }[]
}

/**
 * The framework's own files, which the page needs to exist at all and none
 * of which is an API. Everything else -- any route of this app, any
 * Supabase host, anything on any other origin -- fails closed.
 */
function isFrameworkAsset(url: URL, sameOrigin: boolean): boolean {
  if (!sameOrigin) return false
  const p = url.pathname
  return p.startsWith('/_next/')
    || p.startsWith('/__nextjs')
    || p === '/favicon.ico'
    || /\.(js|mjs|css|map|woff2?|ttf|png|jpg|jpeg|svg|webp|ico|json)$/.test(p)
}

export function installDevMock(): void {
  if (typeof window === 'undefined') return

  const host = window.location.hostname
  if (host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]') return

  let raw: string | null = null
  try { raw = window.sessionStorage.getItem('tactix.mock') } catch { return }
  if (!raw) return

  const w = window as unknown as MockWindow
  if (w.__tactixMockOn) return

  let script: Record<string, Scripted[]>
  try { script = JSON.parse(raw) as Record<string, Scripted[]> } catch { return }

  const real = window.fetch.bind(window)
  w.__tactixMockOn = true
  w.__tactixCalls = []
  w.__tactixUnexpected = []

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    /**
     * THE METHOD COMES FROM THE REQUEST WHEN THERE IS ONE. `init.method` is
     * undefined for `fetch(new Request(url, {method:'POST'}))`, and reading
     * only init would have called that a GET and handed it the GET's answer.
     * init still wins when both are given, which is fetch's own rule.
     */
    const asRequest = typeof Request !== 'undefined' && input instanceof Request
      ? input : null
    const href = typeof input === 'string' ? input
      : input instanceof URL ? input.toString()
      : asRequest ? asRequest.url
      : String(input)
    const method = (init?.method ?? asRequest?.method ?? 'GET').toUpperCase()

    const url = new URL(href, window.location.origin)
    const sameOrigin = url.origin === window.location.origin
    const key = `${method} ${url.pathname}`
    w.__tactixCalls!.push({ key, at: Date.now() })

    if (isFrameworkAsset(url, sameOrigin)) return real(input, init)

    /* EXACT, on method and path. No substring, so GET and POST of one route
       are two different things and a longer path cannot swallow a shorter. */
    const queue = Object.prototype.hasOwnProperty.call(script, key)
      ? script[key] : null

    if (!queue || queue.length === 0) {
      const why = sameOrigin
        ? 'no entry for this route in the script'
        : 'a request off this origin, which the mock never forwards'
      w.__tactixUnexpected!.push({ key, why, at: Date.now() })
      console.error('[tactix] REFUSED (unscripted):', key, '--', why)
      throw new TypeError(`tactix dev mock refused ${key}: ${why}`)
    }

    const next = queue.length > 1 ? queue.shift()! : queue[0]
    if (next.delay) await new Promise((r) => setTimeout(r, next.delay))

    return next.raw
      ? new Response(String(next.body), {
        status: next.status, headers: { 'content-type': 'text/plain' },
      })
      : new Response(JSON.stringify(next.body), {
        status: next.status, headers: { 'content-type': 'application/json' },
      })
  }

  console.info('[tactix] dev mock installed, failing closed. Scripted:',
    Object.keys(script).join(' | '))
}
