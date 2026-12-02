/**
 * The resolve hook ts-paths.mjs registers. See that file.
 *
 * Only relative specifiers, only when they carry no extension, and only if
 * the .ts (or .tsx) file actually exists -- anything else is handed straight
 * back to Node, so node_modules and real paths behave exactly as they would
 * without this.
 */
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export async function resolve(specifier, context, next) {
  if (specifier.startsWith('.') && !/\.[cm]?[jt]sx?$/.test(specifier)) {
    for (const ext of ['.ts', '.tsx']) {
      try {
        const url = new URL(specifier + ext, context.parentURL)
        if (existsSync(fileURLToPath(url))) return next(specifier + ext, context)
      } catch { /* not a file URL parent; fall through */ }
    }
  }
  return next(specifier, context)
}
