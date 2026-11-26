'use client'

/**
 * Tactix FM — the transfer-window ticker.
 *
 * Lifted out of app/dashboard/page.tsx unchanged (chat 46) when the club page
 * was redesigned, so the bar and its behaviour survive the move instead of
 * being rebuilt. Everything below this header is the code and the CSS as they
 * were, including the comments that explain why each decision was made.
 */

import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import Link from 'next/link'

/**
 * A TEMPORARY WORD FROM THE GAME -- ONE SLOT, ONE ANNOUNCEMENT.
 *
 * It takes a turn in the rotation like the others and then stops existing.
 * There is exactly one of these in the whole bar, which is what makes a
 * duplicate ticker item impossible: to say something new, these lines are
 * REPLACED, never added to.
 *
 * It began as a word about the academy (Ola, 13 November 2026, the night it
 * went live), which ran to Monday 16 November and is long gone.
 *
 * NOW: EVERY PLACE PAYS (114, deployed 26 November 2026; Ola's words,
 * verbatim). The prize table changed under managers who had been told only
 * that the top three were paid, so the game says so itself, once, in the
 * ticker -- and the bar links to the prize section of the guide for the
 * figures. The guide carries the table; the ticker carries the news.
 *
 * IT GOES AT THE CUTOFF, not at the next convenient moment. There are two
 * clocks on it and they do different jobs:
 *
 *   a one-shot timer armed for exactly ANNOUNCE_UNTIL - now. This is what
 *   makes the line disappear ON the cutoff rather than up to thirty seconds
 *   after it, on a page nobody has touched.
 *
 *   the 30-second tick the bar has always had for the transfer window, which
 *   is the fallback: a laptop that was asleep across the cutoff comes back
 *   with its timer long overdue, and the tick re-reads the clock anyway.
 *
 * Neither is a reload. That is the whole reason the cutoff lives here rather
 * than in a build-time constant.
 *
 * THE CUTOFF IS SET TO OUTLAST THE FIRST ROLLOVER UNDER THE NEW TABLE, and
 * the week after it, so the line is still there on the day the coins actually
 * land. Ola set no duration; this is the choice, and it is one line to change.
 *
 * WHEN IT HAS PASSED these lines can go, at whatever pace ordinary
 * maintenance takes them. An expired announcement costs nothing while it sits
 * here: the component has already stopped rendering it.
 *
 * Exported because /dev/ticker drives the cutoff with a clock of its own and
 * must read the SAME moment the bar reads -- a second copy of the date in the
 * fixture would be a test of the copy.
 */
export const ANNOUNCE_UNTIL = Date.parse('2026-12-14T08:00:00Z') // Monday 09:00 WAT
const ANNOUNCE_TEXT =
  'Every place pays! Managed clubs now earn season prizes from 1st to 20th. '
  + 'Part-season managers receive a proportional share.'
const ANNOUNCE_HREF = '/guide#prizes'
/* the words crawl and are upper-cased; a screen reader is given this instead */
const ANNOUNCE_LABEL = `${ANNOUNCE_TEXT} Read how prizes work.`

/**
 * THE BAR HAS NEVER BEEN CLICKABLE, so there was no "existing interaction
 * pattern" to follow and this invents the smallest one: on the
 * announcement's turn the whole bar becomes a link, and on every other turn
 * it is the `div` it has always been. Nothing else gains a click.
 *
 * THE WORDS MOVE; THE TARGET DOES NOT. The anchor is the bar itself -- full
 * width, 38px tall, stationary -- and only the text crawls inside it. Asking
 * a thumb to catch a moving word on a phone would be the obvious way to get
 * this wrong.
 *
 * role="status" is dropped on that turn and an aria-label added instead: a
 * link that announces itself as a status region reads as neither.
 */
function Bar({
  className,
  link,
  label,
  children,
}: {
  className: string
  link: string | null
  label: string
  children: ReactNode
}) {
  if (link) {
    return (
      <Link href={link} className={`${className} ce-wlink`} aria-label={label}>
        {children}
      </Link>
    )
  }
  return (
    <div className={className} role="status">
      {children}
    </div>
  )
}

export interface NewsItem {
  id: string
  kind: 'signing' | 'result' | 'top' | 'retirement' | 'notice' | 'reunion'
  at: string | null
  text: string
  mine: boolean
}

/**
 * THE WINDOW, AT THE TOP OF THE CLUB PAGE (chat 42, Ola).
 *
 * Open: how long is left, so a manager knows whether to hurry. Closed: when it
 * next opens, and how long away -- he asked for nothing at all when shut, then
 * chose this instead, because a manager who cannot see a window coming has no
 * reason to come back for it.
 *
 * Worked out here rather than asked of the server: WAT is UTC+1 all year, with
 * no daylight saving, so the browser can do it exactly and for nothing. It
 * must match transfer_window_open() in the database -- if one changes, change
 * both.
 *
 *   Sunday from 09:15 to the end of Monday
 *   Thursday 18:00 to 22:00
 *
 * CHANGED IN 076: the first window now ends with Monday rather than with
 * Tuesday. Thursday is untouched.
 *
 * This table was RIGHT before that change, and worth saying so. Migration
 * 035 in the repository describes a window with no Thursday in it, which
 * led me to report that this component was advertising something the
 * server refused. It was not: the live transfer_window_open() has had
 * Thursday 18:00-22:00 for at least a month -- 83 offers on four
 * consecutive Thursdays, all from exactly 18:00 -- and the stale thing
 * was the migration file, not this table. Production had been edited by
 * hand and the folder never caught up.
 *
 * Which makes the warning above sharper, not softer: when these two
 * disagree, the database wins, and the only way to know what the database
 * says is to ask it rather than to read a migration.
 */
const WINDOWS: [number, number][] = [
  [0 * 1440 + 555, 2 * 1440], // Sun 09:15 -> Tue 00:00, i.e. the end of Monday
  [4 * 1440 + 1080, 4 * 1440 + 1320], // Thu 18:00 -> 22:00
]
const WEEK = 7 * 1440

function lagosWeekMinute(at = Date.now()): number {
  const l = new Date(at + 60 * 60 * 1000) // WAT = UTC+1
  return l.getUTCDay() * 1440 + l.getUTCHours() * 60 + l.getUTCMinutes()
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function away(minutes: number): string {
  if (minutes < 60) return `${Math.max(1, minutes)}m`
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
  return `${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`
}

function TransferWindow({ news, clock = Date.now }: { news: NewsItem[]; clock?: () => number }) {
  const [now, setNow] = useState(() => clock())

  /**
   * THE TAG KEEPS UP WITH THE WORDS (chat 42, Ola: "open now remains and it
   * talks about signings, transfers, results").
   *
   * The tag stood still while everything scrolled past it, so OPEN NOW ended
   * up beside somebody's signing. The ticker takes two turns instead: the
   * window's own line under its own tag, then the league's news under LATEST,
   * then round again. Each turn lasts exactly as long as its words take to
   * cross, so the two can never drift apart.
   */
  const [turn, setTurn] = useState<
    'window' | 'announce' | 'champions' | 'notice' | 'news'
  >('window')

  useEffect(() => {
    const tick = setInterval(() => setNow(clock()), 30_000)
    return () => clearInterval(tick)
  }, [clock])

  /**
   * THE CUTOFF ITSELF, to the millisecond.
   *
   * `armed` is a boolean rather than `now`, so this does not re-arm on every
   * thirty-second tick -- it arms once while the line is live, and runs once
   * more only when that flips. Clearing the timeout on the way out means a
   * manager who leaves the page does not drag a two-day timer with him.
   *
   * setTimeout cannot be trusted past 2^31-1 milliseconds: anything longer
   * wraps and fires at once, which here would be a render loop rather than a
   * disappearing line. Past that, the thirty-second tick is the whole answer
   * and the one-shot simply does not arm.
   */
  const armed = now < ANNOUNCE_UNTIL
  useEffect(() => {
    if (!armed) return
    const left = ANNOUNCE_UNTIL - clock()
    if (left <= 0 || left > 2_000_000_000) return
    const at = setTimeout(() => setNow(clock()), left)
    return () => clearTimeout(at)
  }, [armed, clock])

  const minute = lagosWeekMinute(now)
  const open = WINDOWS.find(([from, to]) => minute >= from && minute < to)

  // A BANNER, NOT A FOOTNOTE (chat 42, Ola: "too small and does not look like
  // an information... use all the space, bold, colourful, something catchy").
  // It scrolls, so it moves on a page where nothing else does.
  // The league's news rides along with it (chat 42, Ola: "can we add Around
  // the league to it? So we don't have to scroll down to read the news"). The
  // longer the line, the slower it must crawl, or it would fly past.
  // A notice from the game leads the ticker while it lasts (chat 42).
  const headlines = [
    ...news.filter((n) => n.kind === 'notice'),
    ...news.filter((n) => n.kind !== 'notice'),
  ]
    .slice(0, 8)
    .map((n) => n.text.toUpperCase())
  // Ola: bars between the headlines, a colon after the heading.
  const newsLine = headlines.length
    ? 'AROUND THE LEAGUE:  ' + headlines.join('  \u2502  ')
    : ''

  /**
   * A TITLE GETS ITS OWN TURN (chat 42, Ola, on the night his club won the
   * first championship). Champions and promotions are not "latest news" beside
   * a signing: they take the bar to themselves, in gold, under CHAMPIONS.
   */
  const titleNews = news.filter(
    (n) =>
      n.id.startsWith('champions-') || n.id.startsWith('up-') || n.id.startsWith('season-'),
  )

  /**
   * A word from the game itself (chat 42): a new rule, or an apology. Purple,
   * under NOTICE, so it is plainly the game talking rather than the league.
   */
  const noticeNews = news.filter((n) => n.id.startsWith('notice-'))
  const noticeLine = noticeNews.map((n) => n.text.toUpperCase()).join('  \u2502  ')
  const titleLine = titleNews.map((n) => n.text.toUpperCase()).join('  \u2502  ')
  const showTitle = turn === 'champions' && titleLine.length > 0
  const showNotice = turn === 'notice' && noticeLine.length > 0
  const showNews = turn === 'news' && newsLine.length > 0

  /**
   * `now` is the 30-second tick, so this goes false on its own. The line is
   * then empty, `showAnnounce` is false, and the rotation below steps straight
   * over it -- no reload, no stuck turn, and nothing else in the bar moves.
   */
  const announceLine = now < ANNOUNCE_UNTIL ? ANNOUNCE_TEXT.toUpperCase() : ''
  const showAnnounce = turn === 'announce' && announceLine.length > 0

  const ticker = (line: string) => {
    const seconds = Math.max(12, Math.round(line.length / 7))
    return (
      <span className="ce-wtrack">
        <span
          key={line}
          className="ce-wtext"
          style={{ animationDuration: `${seconds}s` }}
          onAnimationIteration={() => {
            // hand over at the end of a pass, never in the middle of a word
            setTurn((t) => {
              // the announcement's turn is inserted after the window's and
              // drops out of the chain by itself when announceLine goes empty
              if (t === 'window')
                return announceLine
                  ? 'announce'
                  : titleLine
                    ? 'champions'
                    : noticeLine
                      ? 'notice'
                      : newsLine
                        ? 'news'
                        : 'window'
              if (t === 'announce')
                return titleLine ? 'champions' : noticeLine ? 'notice' : newsLine ? 'news' : 'window'
              if (t === 'champions') return noticeLine ? 'notice' : newsLine ? 'news' : 'window'
              if (t === 'notice') return newsLine ? 'news' : 'window'
              return 'window'
            })
          }}
        >
          {line} &nbsp;&nbsp;
        </span>
      </span>
    )
  }

  // COLOUR MEANS SOMETHING (chat 42, a manager's suggestion): blue while the
  // window is shut, green while it is open, red for the last half hour.
  if (open) {
    const left = open[1] - minute
    const closing = left <= 30
    return (
      <Bar
        link={showAnnounce ? ANNOUNCE_HREF : null}
        label={ANNOUNCE_LABEL}
        className={
          showAnnounce
            ? 'ce-window announce'
            : showTitle
            ? 'ce-window champions'
            : showNotice
              ? 'ce-window notice'
              : showNews
                ? 'ce-window news'
                : closing
                  ? 'ce-window closing'
                  : 'ce-window open'
        }
      >
        <span className="ce-wtag">
          {showAnnounce
            ? 'NEW'
            : showTitle
            ? 'CHAMPIONS'
            : showNotice
              ? 'NOTICE'
              : showNews
                ? 'LATEST'
                : closing
                  ? 'LAST CALL'
                  : 'OPEN NOW'}
        </span>
        {ticker(
          showAnnounce
            ? announceLine
            : showTitle
            ? titleLine
            : showNotice
              ? noticeLine
              : showNews
                ? newsLine
                : closing
                ? `TRANSFER WINDOW SHUTS IN ${away(left)} \u00b7 LAST CHANCE TO BUY AND SELL`
                : `TRANSFER WINDOW IS OPEN \u00b7 ${away(left)} LEFT \u00b7 BUY AND SELL BEFORE IT SHUTS`,
        )}
      </Bar>
    )
  }

  let soonest = WEEK
  let opensAt = WINDOWS[0][0]
  for (const [from] of WINDOWS) {
    const wait = (from - minute + WEEK) % WEEK
    if (wait < soonest) {
      soonest = wait
      opensAt = from
    }
  }
  const day = DAYS[Math.floor(opensAt / 1440)]
  const hh = String(Math.floor((opensAt % 1440) / 60)).padStart(2, '0')
  const mm = String(opensAt % 60).padStart(2, '0')

  return (
    <Bar
      link={showAnnounce ? ANNOUNCE_HREF : null}
      label={ANNOUNCE_LABEL}
      className={
        showAnnounce
          ? 'ce-window announce'
          : showTitle
          ? 'ce-window champions'
          : showNotice
            ? 'ce-window notice'
            : showNews
              ? 'ce-window news'
              : 'ce-window'
      }
    >
      <span className="ce-wtag">
        {showAnnounce
          ? 'NEW'
          : showTitle
            ? 'CHAMPIONS'
            : showNotice
              ? 'NOTICE'
              : showNews
                ? 'LATEST'
                : 'BREAKING'}
      </span>
      {ticker(
        showAnnounce
          ? announceLine
          : showTitle
          ? titleLine
          : showNotice
            ? noticeLine
            : showNews
              ? newsLine
              : // WAT, AND NOW IT SAYS SO. day/hh/mm come from the WAT week
                // table above, so this line has always been WAT -- it just
                // never admitted it, and the market badge beside it used to
                // print the same moment in the viewer's own clock. Labelling
                // the zone is what makes the two agree out loud.
                `TRANSFER WINDOW OPENS ${day.toUpperCase()} ${hh}:${mm} WAT \u00b7 ${away(soonest)} TO GO`,
      )}
    </Bar>
  )
}

/**
 * `clock` is a seam, and it exists for one reason: the announcement line has
 * a cutoff, and "it disappears by itself on a page nobody reloaded" is a claim
 * that cannot be tested by waiting until Monday. /dev/ticker hands in a clock
 * it can move. Production passes nothing and gets Date.now, which is what the
 * bar has always used.
 */
export default function TransferWindowBar({
  news,
  clock,
}: {
  news: NewsItem[]
  clock?: () => number
}) {
  return (
    <>
      <style>{tickerCss}</style>
      <TransferWindow news={news} clock={clock} />
    </>
  )
}

const tickerCss = `
/*
  THE BAR STAYS WHERE IT CAN BE SEEN (chat 42)
  (Ola): it scrolled away with the page, and a manager halfway down his squad
  is exactly the one who needs to know the window is coming.

  THE OPENING OF THIS COMMENT WAS MISSING (Ola, 9 November, of the dashboard
  recording: "Remove the separate LATEST heading row").

  There was no heading row to remove. This rule IS the ticker, and a
  stylesheet beginning with the tail of a comment is a parse error: the
  browser's error recovery swallows everything up to and including the first
  brace block it finds, and that block was .ce-window itself. Read out of the
  live page rather than guessed -- document.styleSheets held .ce-window.open
  and .ce-window.news, and no plain .ce-window at all.

  So the bar lost, silently and all at once:

    display:flex     the tag stopped sitting beside the words and became a
                     row of its own. That is the "LATEST heading row".
    position:sticky  it scrolled away -- the very fault the note above was
                     written to explain the fix for.
    border-radius, overflow:hidden, margin, and the blue shut-window
                     gradient.

  Two characters, 72px tall where it should be 38.
*/
.ce-window {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  align-items: stretch;
  gap: 0;
  margin: 0 0 0.9rem;
  border-radius: 10px;
  overflow: hidden;
  background: linear-gradient(90deg, #12315C, #1D4E8F);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
}

.ce-window.open { background: linear-gradient(90deg, #14532D, #2E9E5B); }

/* the league's news takes its turn in the same bar */
.ce-window.news { background: linear-gradient(90deg, #14251D, #1F3A2C); }

/* the game speaking for itself: a new rule, or an apology */
.ce-window.notice { background: linear-gradient(90deg, #3B1D6B, #7B3FBF); }

/* an announcement, while it is new: teal, and the whole bar is a link */
.ce-window.announce { background: linear-gradient(90deg, #0E3B3A, #1C8F86); }

.ce-window.ce-wlink { text-decoration: none; cursor: pointer; }
/* a link has to show where it goes on a keyboard as well as under a thumb */
.ce-window.ce-wlink:focus-visible { outline: 3px solid #7BE39F; outline-offset: 2px; }

/* a title, and the clubs going up: gold, and it says so */
.ce-window.champions {
  background: linear-gradient(90deg, #6B4A0E, #E9A13B);
}
.ce-window.champions .ce-wtag { color: #14100A; background: rgba(255, 255, 255, 0.45); }
.ce-window.champions .ce-wtext { color: #14100A; }

/* the last half hour */
.ce-window.closing {
  background: linear-gradient(90deg, #7A1F14, #C43A22);
  animation: ce-urgent 2s ease-in-out infinite;
}

@keyframes ce-urgent {
  0%, 100% { filter: brightness(1); }
  50%      { filter: brightness(1.28); }
}

@media (prefers-reduced-motion: reduce) {
  .ce-window.closing { animation: none; }
}

.ce-wtag {
  flex: none;
  display: flex;
  align-items: center;
  padding: 0.5rem 0.7rem;
  background: rgba(0, 0, 0, 0.32);
  color: #FFFFFF;
  font-weight: 700;
  font-size: 0.78rem;
  letter-spacing: 0.08em;
}

.ce-wtrack {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  display: flex;
  align-items: center;
  padding: 0.5rem 0;
}

.ce-wtext {
  display: inline-block;
  white-space: nowrap;
  color: #FFFFFF;
  font-weight: 700;
  font-size: 0.9rem;
  letter-spacing: 0.04em;
  padding-left: 100%;
  animation: ce-crawl 16s linear infinite;
}

@keyframes ce-crawl {
  from { transform: translateX(0); }
  to   { transform: translateX(-100%); }
}

/* a phone that asks for less movement gets the words, standing still */
@media (prefers-reduced-motion: reduce) {
  .ce-wtext { animation: none; padding-left: 0.7rem; }
}

`
