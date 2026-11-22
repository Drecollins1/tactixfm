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
 * own logic runs; only the answers are scripted. No credentials, no writes,
 * nothing that leaves the machine.
 *
 * THE GATE IS THE HOSTNAME, not an env var. `process.env` reaches the client
 * only through NEXT_PUBLIC_, which is a build-time string and could be wrong
 * in a build nobody checked. `localhost` cannot be www.tactixfm.com, and the
 * flag lives in sessionStorage, which starts empty in every tab. Both must
 * be true, so this is dead code anywhere a manager will ever be.
 *
 * Usage, from the browser console on a localhost page:
 *
 *   sessionStorage.setItem('tactix.mock', JSON.stringify({
 *     '/api/me':    [{ status: 200, body: {...} }],
 *     '/api/loans': [{ status: 500, body: {ok:false} }, { status: 200, body: {...} }],
 *   }))
 *
 * Each entry is a QUEUE: the first call takes the first answer, the second
 * the second, and the last one repeats. That is what makes "fail, then Try
 * again, then succeed" a thing a test can actually stage.
 */

interface Scripted {
  status: number
  body: unknown
  /** milliseconds before answering, so a loading state can be looked at */
  delay?: number
}

interface MockWindow {
  __tactixMockOn?: boolean
  __tactixCalls?: { url: string; method: string; at: number }[]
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

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input
      : input instanceof URL ? input.toString()
      : input.url
    const method = (init?.method ?? 'GET').toUpperCase()
    w.__tactixCalls!.push({ url, method, at: Date.now() })

    /**
     * A key may name the method -- 'POST /api/loans' -- because one route
     * answers two different questions and a single queue shared between the
     * read and the write would hand the submission the answer meant for the
     * next load. Longest match wins, so the specific key beats the general.
     */
    const target = `${method} ${url}`
    const key = Object.keys(script)
      .filter((k) => target.includes(k) || url.includes(k))
      .sort((a, b) => b.length - a.length)[0]
    if (!key) return real(input, init)

    const queue = script[key]
    const next = queue.length > 1 ? queue.shift()! : queue[0]
    if (next.delay) await new Promise((r) => setTimeout(r, next.delay))

    return new Response(JSON.stringify(next.body), {
      status: next.status,
      headers: { 'content-type': 'application/json' },
    })
  }

  console.info('[tactix] dev mock installed for', Object.keys(script).join(', '))
}
