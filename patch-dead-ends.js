// patch-dead-ends.js
// Adds a way forward to the two remaining dead-end screens:
//   /signup        "You're in."       -> button: Name your club (or Go to login)
//   /squad/select  "Squad locked."    -> button: Go to my club
//   /squad/select  "Already picked."  -> button: Go to my club
//
// Checks ALL edits first; changes nothing unless every piece of text is found
// exactly once.
//
// Run from the project folder with:  node patch-dead-ends.js

const fs = require('fs')

const nlOf = (text) => (text.includes('\r\n') ? '\r\n' : '\n')

const LINK_CSS = 'a.ce-go { display: block; text-align: center; text-decoration: none; box-sizing: border-box; }'

const dashboardLink = (nl) =>
  [
    '            <Link className="ce-go" href="/dashboard">',
    '              Go to my club',
    '            </Link>',
  ].join(nl)

const plan = [
  {
    file: 'app/signup/page.tsx',
    edits: [
      {
        find: () => "import { useState } from 'react'",
        replace: (nl) =>
          "import { useState } from 'react'" + nl +
          "import Link from 'next/link'",
      },
      {
        find: (nl) =>
          [
            '                the login page to continue.',
            '              </p>',
            '            )}',
          ].join(nl),
        replace: (nl) =>
          [
            '                the login page to continue.',
            '              </p>',
            '            )}',
            '',
            '            <Link',
            '              className="ce-go"',
            "              href={done.signedIn ? '/setup' : '/login'}",
            '            >',
            "              {done.signedIn ? 'Name your club' : 'Go to login'}",
            '            </Link>',
          ].join(nl),
      },
      {
        find: () => '.ce-go:disabled { opacity: 0.55; cursor: default; }',
        replace: (nl) =>
          '.ce-go:disabled { opacity: 0.55; cursor: default; }' + nl + LINK_CSS,
      },
    ],
  },
  {
    file: 'app/squad/select/page.tsx',
    edits: [
      {
        find: () => "import { useCallback, useEffect, useState } from 'react'",
        replace: (nl) =>
          "import { useCallback, useEffect, useState } from 'react'" + nl +
          "import Link from 'next/link'",
      },
      {
        find: (nl) =>
          [
            '              reserves added automatically.',
            '            </p>',
          ].join(nl),
        replace: (nl) =>
          [
            '              reserves added automatically.',
            '            </p>',
            dashboardLink(nl),
          ].join(nl),
      },
      {
        find: (nl) =>
          [
            '              {clubName} has its squad. You cannot pick again.',
            '            </p>',
          ].join(nl),
        replace: (nl) =>
          [
            '              {clubName} has its squad. You cannot pick again.',
            '            </p>',
            dashboardLink(nl),
          ].join(nl),
      },
      {
        find: () => '.ce-go:disabled { opacity: 0.4; cursor: default; }',
        replace: (nl) =>
          '.ce-go:disabled { opacity: 0.4; cursor: default; }' + nl + LINK_CSS,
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

  if (text.includes("import Link from 'next/link'")) {
    problems.push(`${file}: already patched (Link import found)`)
    continue
  }

  for (const { find, replace } of edits) {
    const f = find(nl)
    const n = count(text, f)
    if (n !== 1) {
      const firstLine = f.split(nl)[0].trim()
      problems.push(`${file}: expected 1 match for "${firstLine}", found ${n}`)
      continue
    }
    text = text.replace(f, replace(nl))
  }

  results.push({ file, text })
}

if (problems.length > 0) {
  console.log('STOPPED. Nothing was changed.')
  for (const p of problems) console.log('  ' + p)
  process.exit(1)
}

// 2. Everything matched. Write both files.
for (const { file, text } of results) {
  fs.writeFileSync(file, text, 'utf8')
  console.log(`patched  ${file}`)
}

console.log('DONE. 2 files patched.')
