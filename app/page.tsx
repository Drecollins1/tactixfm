import { supabase } from '../lib/supabase'

export default async function Home() {
  const { data: clubs, error } = await supabase
    .from('clubs')
    .select('name, league_tier')
    .order('name')

  if (error) {
    return <div style={{ padding: 40 }}>Error: {error.message}</div>
  }

  return (
    <div style={{ padding: 40, fontFamily: 'sans-serif' }}>
      <h1>Club Empire — Clubs ({clubs?.length})</h1>
      <ul>
        {clubs?.map((club) => (
          <li key={club.name}>
            {club.name} — {club.league_tier}
          </li>
        ))}
      </ul>
    </div>
  )
}