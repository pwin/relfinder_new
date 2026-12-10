// Copies the production build into the Semantechs website checkout, where it is served as
// https://semantechs.co.uk/relfinder/ beside /turtle-editor-viewer/.
//
//   npm run site                       # builds, then copies to ../../semantechs/relfinder
//   node scripts/publish-to-site.mjs <folder>
//
// The build uses relative paths (base: './'), so the folder can sit anywhere on the site.
// The target is emptied first, so files from an older build do not linger beside the new
// one. Because of that, it must be a folder called `relfinder` inside a site root (a folder
// with an index.html), which keeps a mistyped path from emptying anything else.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const target = resolve(process.argv[2] ?? process.env.SEMANTECHS_SITE_RELFINDER ?? join(root, '..', '..', 'semantechs', 'relfinder'))

if (!existsSync(join(dist, 'index.html'))) {
  console.error(`No build in ${dist}. Run "npm run build" first.`)
  process.exit(1)
}
if (basename(target) !== 'relfinder' || !existsSync(join(dirname(target), 'index.html'))) {
  console.error(`Refusing to publish to ${target}: expected a folder named "relfinder" inside a site root.`)
  process.exit(1)
}

mkdirSync(target, { recursive: true })
for (const entry of readdirSync(target)) rmSync(join(target, entry), { recursive: true, force: true })
cpSync(dist, target, { recursive: true })
console.log(`Published ${dist} to ${target}`)
