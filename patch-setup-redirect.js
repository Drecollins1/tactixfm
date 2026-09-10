// patch-setup-redirect.js
// Fixes the /setup dead end. Once a club is set up, the page now sends the
// manager on: to /squad/select if they have not picked a squad, otherwise
// to /dashboard.
//
// Edits three files. Checks ALL of them first; changes nothing unless every
// piece of text is found exactly once.
//
// Run from the project folder with:  node patch-setup-redirect.js

const fs = require('fs')

const nlOf = (text) => (text.includes('\r\n') ? '\r\n' : '\n')

const plan = [
  {
    file: 'app/api/me/route.ts',
    edits: [
      {
        find: "selected_tactic, setup_completed_at'",
        replace: () => "selected_tactic, setup_completed_at, squad_selected_at'",
      },
    ],
  },
  {
    file: 'lib/useManager.ts',
    edits: [
      {
        find: '  setup_completed_at: string | null',
        replace: (nl) =>
          '  setup_completed_at: string | null' + nl +
          '  squad_selected_at: string | null',
      },
    ],
  },
  {
    file: 'app/setup/page.tsx',
    edits: [
      {
        find: "import { useState } from 'react'",
        replace: (nl) =>
          "import { useEffect, useState } from 'react'" + nl +
          "import { useRouter } from 'next/navigation'",
      },
      {
        find: '  const [error, setError] = useState<string | null>(null)',
        replace: (nl) =>
          [
            '  const [error, setError] = useState<string | null>(null)',
            '',
            '  const router = useRouter()',
            '',
            '  // Setup is one-time. Once done, send the manager on: squad selection',
            '  // if they have not picked yet, otherwise the dashboard.',
            '  useEffect(() => {',
            '    if (loading || !club || !club.setup_completed_at) return',
            "    router.replace(club.squad_selected_at ? '/dashboard' : '/squad/select')",
            '  }, [loading, club, router])',
          ].join(nl),
      },
      {
        find: 'Your club is set up. The name is fixed from here.',
        replace: () => 'Your club is set up. Taking you on now.',
      },
    ],
  },
]

const count = (text, find) => text.split(find).length - 1

// 1. Check everything first.
const problems = []
const results = []

for (const { file, edits } of plan) {
  if (!fs.existsSync(file)) {
    problems.push(`${file}: file not found`)
    continue
  }

  let text = fs.readFileSync(file, 'utf8')
  const nl = nlOf(text)

  for (const { find, replace } of edits) {
    const n = count(text, find)
    if (n !== 1) {
      problems.push(`${file}: expected 1 match for "${find}", found ${n}`)
      continue
    }
    text = text.replace(find, replace(nl))
  }

  results.push({ file, text })
}

if (problems.length > 0) {
  console.log('STOPPED. Nothing was changed.')
  for (const p of problems) console.log('  ' + p)
  process.exit(1)
}

// 2. Everything matched. Write all three.
for (const { file, text } of results) {
  fs.writeFileSync(file, text, 'utf8')
  console.log(`patched  ${file}`)
}

console.log('DONE. 3 files patched.')
