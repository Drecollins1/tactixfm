/**
 * Tactix FM — split a .sql file into statements the way Postgres reads it.
 *
 * Extracted so sim/release-files-run.ts and sim/rollback-rehearsal.ts share
 * one copy. Both learned the same two lessons the hard way:
 *
 *   `split(/;\s*\n/)` tears a `do $$ … $$;` block in half -- the body is full
 *   of semicolons -- and the run dies on "unterminated dollar-quoted
 *   string".
 *
 *   And it cuts a statement at a semicolon inside a STRING LITERAL. The
 *   preflight has one ('… RESTORE it; its'), which turned one select into six
 *   and then failed on an unterminated string.
 *
 * So dollar-quoted bodies, single-quoted literals, quoted identifiers and
 * both kinds of comment are skipped whole. Only a semicolon in open code
 * ends a statement.
 */
export function statements(sql: string): string[] {
  const out: string[] = []
  let buf = ''
  let i = 0
  const src = sql
  while (i < src.length) {
    const tag = /^\$[A-Za-z_]*\$/.exec(src.slice(i))
    if (tag) {
      const close = src.indexOf(tag[0], i + tag[0].length)
      const end = close === -1 ? src.length : close + tag[0].length
      buf += src.slice(i, end); i = end; continue
    }
    if (src[i] === "'") {
      let j = i + 1
      while (j < src.length) {
        if (src[j] === "'" && src[j + 1] === "'") { j += 2; continue }
        if (src[j] === "'") { j++; break }
        j++
      }
      buf += src.slice(i, j); i = j; continue
    }
    if (src[i] === '"') {
      const close = src.indexOf('"', i + 1)
      const end = close === -1 ? src.length : close + 1
      buf += src.slice(i, end); i = end; continue
    }
    if (src[i] === '-' && src[i + 1] === '-') {
      const nl = src.indexOf('\n', i)
      i = nl === -1 ? src.length : nl
      continue
    }
    if (src[i] === '/' && src[i + 1] === '*') {
      let depth = 1
      let j = i + 2
      while (j < src.length && depth > 0) {
        if (src[j] === '/' && src[j + 1] === '*') { depth++; j += 2; continue }
        if (src[j] === '*' && src[j + 1] === '/') { depth--; j += 2; continue }
        j++
      }
      i = j; buf += ' '; continue
    }
    if (src[i] === ';') { out.push(buf.trim()); buf = ''; i++; continue }
    buf += src[i]; i++
  }
  if (buf.trim()) out.push(buf.trim())
  return out.filter((s) => s.length > 0)
}

/** the same, with the file's own transaction control removed */
export function statementsNoTx(sql: string): string[] {
  return statements(sql).filter((s) => !/^(begin|commit|rollback)$/i.test(s.trim()))
}
