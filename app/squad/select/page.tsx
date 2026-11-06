'use client'

/**
 * Tactix FM — the squad picker, retired (chat 59).
 *
 * This screen asked a new manager to choose eighteen players from a pool of
 * thirty before he could play. Ola: that step goes. A squad now arrives with
 * the club, built to the same rules as every other squad in the league, and
 * the manager changes what he likes from his own Squad page afterwards.
 *
 * THE ROUTE STAYS, AND SENDS HIM ON. A manager who has the old address
 * open, bookmarked, or sitting in a tab from before the change must not
 * meet a 404 -- he has a club and a squad, and the Squad page is where he
 * was going. Deleting the folder would have given him an error instead.
 *
 * Nothing here reads or writes anything: /api/squad-pool and
 * /api/squad-select are no longer called by any screen.
 */

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

export default function RetiredSquadSelectPage() {
  const router = useRouter()

  useEffect(() => {
    router.replace('/squad')
  }, [router])

  return (
    <main style={{ padding: '2rem', fontFamily: 'system-ui, sans-serif' }}>
      <p>Your squad is ready. Taking you to it.</p>
    </main>
  )
}
