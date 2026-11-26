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

const SECTIONS: { id?: string; title: string; lines: string[] }[] = [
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
    /*
      The id is on the section so the ticker announcement can link straight to
      the prize figures rather than to the top of the guide, the same way the
      wages pop-up and the wages card link to 'wages' below.
    */
    id: 'prizes',
    title: 'Coins and prizes',
    lines: [
      'In Bronze, 3,000 coins for a win and 1,000 for a draw. Every division up pays more: Silver 7,500 and 2,500, Gold 16,500 and 5,500, and so on.',
      'The top three in each Bronze league win 40,000, 25,000 and 15,000.',
      'Higher divisions pay more: Silver 100,000, 62,500 and 37,500; Gold 220,000, 137,500 and 82,500. Each division up is worth more again.',
      /*
        EVERY PLACE PAYS (114). The figures below are the Bronze table in
        lib/prizes.ts, which is what apply_ageing pays from; higher divisions
        multiply by the same scale as a win does. When the table changes,
        change this line in the same commit.
      */
      'Every place pays something, not only the top three. In Bronze: 4th 10,000, 5th 8,500, 6th 7,000, 7th 6,000, 8th 5,250, 9th 4,750, 10th 4,250, 11th 3,750, 12th 3,250, 13th 3,000, 14th 2,750, 15th 2,500, 16th 2,250, 17th 2,000, 18th 1,750, 19th 1,500, 20th 1,250. Every division up multiplies all of it by the same amount as a win.',
      'Only managed clubs are paid. Computer clubs take no prize money, however they finish.',
    ],
  },
  {
    /*
      PLAYERS' WAGES (113). Written in full before a coin is taken, because
      the approved rule is a season in which every bill is SHOWN and nothing
      is charged -- and a manager cannot plan for a rule he has not been told.
      Every figure here is the rule, not an example: when one changes, change
      it here in the same commit.

      The id is on the section so the pop-up, the wages card and the inbox
      message can all link straight to it.
    */
    id: 'wages',
    title: 'Players\' wages',
    lines: [
      'Your players are paid every league match. Friendlies are free.',
      'What a player costs depends on how good he is and how old he is — the same two things that set his price in the market. A better player costs more; a man over 29 costs less each year, and a young one costs a little more than his rating alone suggests.',
      'The bill is the whole senior squad, not the eleven who played. Men in your academy are not paid until you promote them.',
      'A player you have borrowed is paid by YOU, at your division\'s rates, for as long as he is in your squad. A player you have lent out is paid by the club that borrowed him.',
      'Every division pays its players more, in the same proportion as it pays for a win, so wages and earnings stay in step as you climb. For a squad of twenty men at your division\'s average rating, one win covers between six and seven and a half matchdays of wages, so five or six wins across the 38 would pay for the season. That is a worked example and not a promise: your own squad sets your own figure, and a stronger or younger squad costs more every match.',
      'The amount is fixed when the match kicks off. Selling a player at half-time does not change that match\'s bill, and buying one does not raise it.',
      'It comes out of your coins when the match finishes, after the match earnings are paid in. You will see a statement for every match: what you had, what you earned, what the wages were, and what you have left.',
      'A fixture awarded against you still costs the wages. The men were on your books that day.',
      'If your coins will not cover the bill, you pay what you have and the rest is owed. Coins that come in afterwards — a sale, a loan fee, a transfer, prize money, or what is left of a match fee — go against what you owe before they reach your coins.',
      'While you owe wages you cannot buy, borrow or promote a player. You can still sell, lend a player out, send a borrowed player back, and swap a player for a cheaper one. Your ground and your training are not affected.',
      'You can always swap a man for a boy from your academy in one move, even at 18 players: he goes to the market for his value and the boy takes his place, so your squad stays the same size. While you owe wages the boy must cost less than the man he replaces.',
      'If your coins fall below your next bill and you already owe wages, your club is helped: your own players\' wages are covered up to whatever that match earns, so a defeat adds nothing to what you owe. What you already owe is still owed. No coins are created.',
      'While you are being helped your ground and your training are closed too, until you owe nothing and have three matches\' wages in hand.',
      'The help ends when you owe nothing and have three matches\' wages in hand. It can start again as often as you need it, and nobody else is told about it.',
      'The help is for a club\'s own players. While a borrowed player is in your squad it is not open to you — you took his wages on. Sending him back early makes it available, though it does not refund the fee.',
      'What you owe carries over to the next season. If you leave and somebody else takes the club on, he starts with nothing owed.',
    ],
  },
  {
    title: 'Promotion',
    lines: [
      'Finish in the top three to go up. 18th to 20th go down. There is no relegation from Bronze.',
      "Your squad must be picked before the season's first kickoff to move up.",
      /* THE HISTORY OF THIS LINE, because it has now said three things.

         FIRST it said: "Join mid-season and manage at least 19 matches, and a
         top-three finish still pays half the prize." Nothing in the game paid
         that -- the prize was gated on the same eligibility as promotion, with
         no match-count threshold and no halved amount anywhere -- so a club
         that joined late and finished top three was paid nothing while being
         told it would be paid half. In a league created mid-season the
         nineteen matches may not even exist to be managed: Bronze League 2,
         created on 13 November 2026, had twelve fixtures in total.

         THEN it said the prize waited for a full season, which was true and
         was a cliff: SIM registered his squad four hours and fifty-two
         minutes after his division kicked off and lost the whole thing.

         NOW it says what 114 actually does. Not a half, not a threshold, and
         not a cliff: the place he finishes in, times the fixtures his own
         squad played over the fixtures his club played. Promotion is
         unchanged and still waits for a full season. */
      'Join after the season has started and you play the remaining fixtures as normal. Promotion waits for your first full season, but the end-of-season prize does not: you are paid for the place your club finishes in, in proportion to the fixtures your own squad played. Nineteen of your club\'s thirty-eight, and a 10th place worth 4,250, pays 2,125. Match earnings are not affected: wins and draws pay as usual.',
      'That proportion counts the fixtures themselves, not the days. A fixture awarded against you counts: the squad was yours that week. A fixture played before your squad went in does not, because your side did not play it. If you take a club on after its last fixture, there is nothing to be paid for.',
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
          <section key={s.title} id={s.id} className="ce-sec">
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
