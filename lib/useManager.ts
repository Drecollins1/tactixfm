'use client'

/**
 * Club Empire — useManager
 *
 * The one place a page asks "who is signed in, and what is their club".
 *
 * Use it like this:
 *
 *   const { loading, signedIn, manager, club } = useManager()
 *
 * Options:
 *   requireAuth  -- send the user to /login if they are not signed in
 *   requireSetup -- send them to /setup if they have not named their club yet
 *
 * Both default to false so the hook can also be used on public pages.
 */

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from './supabase'

export interface Manager {
  id: string
  username: string
  email: string
  coins: number
  cash_balance: number
}

export interface Club {
  id: string
  name: string
  league_tier: string | null
  badge_color: string | null
  home_kit_color: string | null
  away_kit_color: string | null
  selected_formation: string | null
  selected_tactic: string | null
  setup_completed_at: string | null
  squad_selected_at: string | null
}

export interface League {
  id: string
  name: string
  tier: string
}

interface State {
  loading: boolean
  signedIn: boolean
  manager: Manager | null
  club: Club | null
  league: League | null
  setupDone: boolean
  error: string | null
}

const EMPTY: State = {
  loading: true,
  signedIn: false,
  manager: null,
  club: null,
  league: null,
  setupDone: false,
  error: null,
}

export function useManager(opts: {
  requireAuth?: boolean
  requireSetup?: boolean
} = {}) {
  const { requireAuth = false, requireSetup = false } = opts
  const router = useRouter()
  const [state, setState] = useState<State>(EMPTY)

  const load = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token

    if (!token) {
      if (requireAuth) router.replace('/login')
      return { ...EMPTY, loading: false }
    }

    try {
      const res = await fetch('/api/me', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()

      if (!body.ok) {
        if (requireAuth && !body.signedIn) router.replace('/login')
        return {
          ...EMPTY,
          loading: false,
          signedIn: Boolean(body.signedIn),
          error: body.error ?? 'Could not load your account.',
        }
      }

      if (requireSetup && !body.setupDone) router.replace('/setup')

      return {
        loading: false,
        signedIn: true,
        manager: body.manager as Manager,
        club: (body.club ?? null) as Club | null,
        league: (body.league ?? null) as League | null,
        setupDone: Boolean(body.setupDone),
        error: null,
      }
    } catch {
      return {
        ...EMPTY,
        loading: false,
        error: 'Could not reach the server. Check your connection.',
      }
    }
  }, [requireAuth, requireSetup, router])

  useEffect(() => {
    let cancelled = false

    load().then((next) => {
      if (!cancelled) setState(next)
    })

    return () => {
      cancelled = true
    }
  }, [load])

  /** Re-read everything, e.g. after saving a change. */
  const refresh = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }))
    const next = await load()
    setState(next)
  }, [load])

  /** Sign out and go to the login page. */
  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
    router.replace('/login')
  }, [router])

  return { ...state, refresh, signOut }
}
