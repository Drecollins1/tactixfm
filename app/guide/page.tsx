/**
 * Tactix FM — How the game works  (/guide)
 *
 * Written down once, in plain words (chat 42). New managers were arriving with
 * nothing to tell them when matches are, what a pause is, or how promotion
 * works. Facts only, no advice: Ola, "the system will not say anything,
 * otherwise it will worry managers" -- how to play well is theirs to find out,
 * but the rules they play by must be knowable.
 *
 * Keep it true. When a rule changes, change it here in the same commit.
 * Linked from the Club page, just under the club card.
 */

export const metadata = { title: 'How Tactix FM works' }

const SECTIONS: { title: string; lines: string[] }[] = [
  {
    title: 'The season',
    lines: [
      'One season is one week: 38 matches.',
      'Monday to Saturday: six rounds a day, at 10:00, 12:00, 14:00, 16:00, 18:00 and 20:00 WAT. Sunday: 08:00 and 14:00.',
      'A match lasts about six and a half minutes.',
    ],
  },
  {
    title: 'Your squad',
    lines: [
      'Every player has two numbers: the big one is his rating, how good he is now; the small one under it is his potential, the best he can become. Neither is a shirt number.',
      'Eleven start, seven sit on the bench, and the rest are reserves, who stay at home.',
      'You pick any eleven you like. Only the goalkeeper is fixed: one in the side, and keep a fit one among your substitutes. Play three at the back or three up front if you want to.',
      'You can also put a man in any outfield slot. He is at his best in his own line; out of it he plays below himself, and further out is worse. A keeper only ever plays in goal.',
      'The game reads the side you actually field, not the formation you chose: put one man up front and you attack like a side with one man up front.',
      'Injured players cannot be picked.',
      'Every player has legs. A tired player plays below his best.',
      'Legs come back whenever your club plays: a man left out of the eleven recovers half of what he is missing each match, so a day of rest brings him back to near his best. A man who starts every match settles at about 55.',
      'Every club also gets a third of what it is missing back overnight, before the first round of the day.',
    ],
  },
  {
    /*
      THE TEAM TALK (chat 42). Written out plainly on purpose: the three
      buttons on the dashboard give no hint which is right, and a control
      nobody understands is no better than one that does nothing.
    */
    title: 'The team talk',
    lines: [
      'An hour before kick-off, a team talk appears on your Next match card. It lasts for that match only, and you can give it once.',
      'The card shows your Starting XI rating and theirs. Which talk they need depends on that gap:',
      'Behind them by 3 or more — settle them.',
      'Within 3 either way — rally them.',
      'Ahead of them by 3 or more — demand more.',
      'Read it right and they play well above themselves. Read it wrong and they still listen, but it is worth little. Skipping it never costs you anything.',
      'Your recent results move them too, whether or not you are watching: a win lifts the side, a heavy defeat flattens it, and a draw barely registers. That fades as the weeks pass, so a side that has stopped winning settles back to normal.',
    ],
  },
  {
    title: 'During a match',
    lines: [
      'You have three pauses a match, each 30 seconds, taken at the next stoppage. The half-time talk is free.',
      'Up to five substitutions, from your bench only.',
      'Tactic, shape and player instructions can be changed during play.',
      'Anything changed in a match lasts for that match only.',
    ],
  },
  {
    title: 'Coins and prizes',
    lines: [
      'In Bronze, 3,000 coins for a win and 1,000 for a draw. Every division up pays more: Silver 7,500 and 2,500, Gold 16,500 and 5,500, and so on.',
      'The top three in each Bronze league win 40,000, 25,000 and 15,000.',
      'Higher divisions pay more: Silver 100,000, 62,500 and 37,500; Gold 220,000, 137,500 and 82,500. Each division up is worth more again.',
    ],
  },
  {
    title: 'Promotion',
    lines: [
      'Finish in the top three to go up. 18th to 20th go down. There is no relegation from Bronze.',
      "Your squad must be picked before the season's first kickoff to move up.",
      /* WHAT THIS LINE USED TO SAY: "Join mid-season and manage at least 19
         matches, and a top-three finish still pays half the prize." Nothing
         in the game pays that. The end-of-season prize is gated on the same
         eligibility as promotion -- lib/ageing.ts pays only `if (r.eligible)`,
         with no match-count threshold and no halved amount anywhere -- so a
         club that joined late and finished top three was paid nothing while
         being told it would be paid half. In a league created mid-season the
         nineteen matches may not even exist to be managed: Bronze League 2,
         created on 13 November 2026, has twelve fixtures in total. */
      'Join after the season has started and you play the remaining fixtures as normal, but promotion and the end-of-season league prize both wait for your first full season. Match earnings are not affected: wins and draws pay as usual.',
    ],
  },
  {
    title: 'The transfer market',
    lines: [
      'Open Sunday from 09:15 WAT, all Monday and all Tuesday, and again on Thursday between 18:00 and 22:00. Closed the rest of the week.',
      'You can also buy from another club: tap any club in the table to see its squad and bid for a player. A computer club answers at once; a manager has a day to accept, refuse or ask for more. Nobody can be sold below 18 players or a second goalkeeper.',
      'Players over 29 get cheaper each year.',
      'Three free veterans are listed in each tier every season. You may sign one per season, and he leaves for nothing.',
    ],
  },
  {
    title: 'Age and growth',
    lines: [
      'A season is a year. Young players who play grow; players over 30 decline.',
      'From 33, a player may announce he will retire at the end of the next season.',
    ],
  },
  {
    title: 'Training',
    lines: [
      'Your training hub has five levels, with one training-focus place per level.',
      'A player on focus grows faster, or declines more slowly.',
    ],
  },
]

export default function GuidePage() {
  return (
    <main className="ce-page">
      <style>{css}</style>
      <div className="ce-frame">
        <p className="ce-top">
          <a href="/dashboard">&larr; Back to your club</a>
        </p>
        <p className="ce-mark">Tactix FM</p>
        <h1 className="ce-title">How it works</h1>
        {/*
          Said plainly, first (chat 42). A new manager: "some of the features
          were making it look like a betting platform to me". He was not
          objecting -- he simply had no idea what the game was, and coins and
          prizes fill that gap badly. So: what it is, before any of the rules.
        */}
        <p className="ce-lede">
          Tactix FM is a football management game. You take over a club, pick
          your side and choose how it plays, and the matches are simulated.
          There is nothing to wager and nothing to lose: coins are won by
          managing well and spent on players, training and your ground. It is
          free to play.
        </p>
        <p className="ce-lede">The rules every manager plays by. All times WAT.</p>

        {SECTIONS.map((s) => (
          <section key={s.title} className="ce-sec">
            <h2 className="ce-h2">{s.title}</h2>
            {s.lines.map((l) => (
              <p key={l} className="ce-line">
                {l}
              </p>
            ))}
          </section>
        ))}

        <p className="ce-back">
          <a href="/dashboard">&larr; Back to your club</a>
        </p>
      </div>
    </main>
  )
}

const css = `

.ce-page {
  --pitch:  #0B1712;
  --raised: #132019;
  --rule:   #26372D;
  --cream:  #EDE7D9;
  --muted:  #869A8D;
  --lamp:   #E9A13B;

  min-height: 100dvh;
  background: var(--pitch);
  color: var(--cream);
  font-family: 'Barlow', system-ui, sans-serif;
  display: flex;
  justify-content: center;
  padding: 2rem 1.25rem 3rem;
}

.ce-frame { width: 100%; max-width: 30rem; }

.ce-mark {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  margin: 0 0 2.5rem;
}

.ce-title {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: clamp(2.2rem, 10vw, 3rem);
  line-height: 1;
  margin: 0 0 0.4rem;
}

.ce-lede { font-size: 0.95rem; color: var(--muted); margin: 0 0 2rem; }

.ce-sec { margin: 0 0 1.75rem; }

.ce-h2 {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  color: var(--lamp);
  margin: 0 0 0.6rem;
  padding-bottom: 0.35rem;
  border-bottom: 1px solid var(--rule);
}

.ce-line { font-size: 0.97rem; line-height: 1.5; margin: 0 0 0.5rem; }

.ce-back { margin: 2.5rem 0 0; font-size: 0.9rem; }
.ce-top { margin: 0 0 1.5rem; font-size: 0.9rem; }
.ce-top a { color: var(--muted); }
.ce-back a { color: var(--muted); }
`
