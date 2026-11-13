/**
 * Tactix FM — is this club's match being played right now?
 *
 * WHY THIS EXISTS (chat 43, Ola: "I was able to make substitutions from the
 * squad page during a match and it worked")
 *
 * It did work, and it should not have. teamFor reads the eleven straight out
 * of the players table every time the engine advances -- `squad_role =
 * 'Starting XI'`, live, no snapshot -- so changing the side from the squad
 * page changes the side on the pitch that minute.
 *
 * Which means the squad page was a way round every rule the match screen
 * enforces. Substitutions there cost one of three, need the ball out of play,
 * and are written into subs_used. From the squad page there was no limit, no
 * stoppage, nothing recorded, and a manager could bring on eleven fresh men
 * over the course of a match while his opponent made three.
 *
 * The fix is not to make the squad page clever. It is to shut it while the
 * match is on, which is what the match screen is for.
 *
 * NOT a snapshot at kickoff. That would be the other way to fix it, and it is
 * a bigger change: the engine would need the lineup it started with plus the
 * substitutions since, and every other reader of squad_role would have to
 * learn the difference. Closing the door is smaller, and it is also what a
 * manager expects -- you do not pick your team while the game is running.
 */

import { supabaseAdmin } from './supabaseAdmin'

/**
 * The match this club is playing at this moment, if there is one.
 *
 * 'live' only. A match that is scheduled, or finished, leaves the squad page
 * alone -- a manager must be able to pick his side before kickoff, which is
 * most of what the page is for.
 */
export async function matchInPlay(clubId: string): Promise<{ id: string } | null> {
  const { data } = await supabaseAdmin
    .from('matches')
    .select('id')
    .eq('status', 'live')
    .or(`home_club_id.eq.${clubId},away_club_id.eq.${clubId}`)
    .limit(1)
    .maybeSingle()
  return data ? { id: data.id as string } : null
}

/**
 * What to tell a manager who tried. It names where the door IS, which is the
 * point of it: refusing without saying where to go is how a manager decides
 * the page is broken.
 *
 * 102 widened it. It used to say only "change the side from the match
 * screen"; it now names Team Management and what still works there, and says
 * plainly that nothing he had saved was lost -- because the refusal arrives
 * after he has arranged a side, and the first thing he will wonder is
 * whether he has just lost it. He has not: nothing is written.
 */
export const IN_PLAY_MESSAGE =
  'Your match is being played, so your Starting XI and bench cannot be '
  + 'changed until it ends. To change this match, use Team Management on the '
  + 'match screen: substitutions, your shape, your tactic and where each man '
  + 'stands all work while the match is running. Nothing you have saved has '
  + 'been lost.'
