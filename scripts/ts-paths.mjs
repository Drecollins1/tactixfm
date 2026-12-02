/**
 * Tactix FM — let a check script import the app's own .ts modules
 *
 *     node --import ./scripts/ts-paths.mjs scripts/whatever-check.mjs
 *
 * Node strips TypeScript types on its own now, so a check can run the real
 * module instead of a copy of it. What Node will not do is guess an
 * extension: the app writes `from './adRotation'` because the bundler
 * resolves that, and Node wants `./adRotation.ts`. This adds the extension
 * when, and only when, a relative specifier has none and the .ts file is
 * there -- so a check keeps testing the shipped code rather than a
 * transcription of it.
 *
 * Nothing in the application loads this. It exists for scripts/.
 */
import { register } from 'node:module'
import { pathToFileURL } from 'node:url'

register('./ts-paths-hook.mjs', pathToFileURL('./scripts/'))
