import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const projectRoot = process.cwd()
const localRoot = path.resolve(projectRoot, 'public', 'local-assets')
const manifestPath = path.join(localRoot, 'animation-packs.json')

if (!fs.existsSync(manifestPath)) {
  console.log('No local asset manifest found. The code-only empty library is valid.')
  process.exit(0)
}

const fail = (message) => {
  console.error(`Local asset validation failed: ${message}`)
  process.exitCode = 1
}

let manifest
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
} catch (error) {
  fail(`cannot parse ${path.relative(projectRoot, manifestPath)}: ${error.message}`)
  process.exit()
}

if (manifest.version !== 1) fail('manifest.version must be 1')
if (!Array.isArray(manifest.packs)) {
  fail('manifest.packs must be an array')
  process.exit()
}

const ids = new Set()
let clipCount = 0

function validateLocalUrl(url, label, extensions) {
  if (typeof url !== 'string' || !url.startsWith('/local-assets/')) {
    fail(`${label} must start with /local-assets/`)
    return
  }
  const relative = url.slice('/local-assets/'.length).replaceAll('/', path.sep)
  const resolved = path.resolve(localRoot, relative)
  if (resolved !== localRoot && !resolved.startsWith(`${localRoot}${path.sep}`)) {
    fail(`${label} escapes public/local-assets`)
    return
  }
  if (!extensions.includes(path.extname(resolved).toLowerCase())) {
    fail(`${label} must reference ${extensions.join(' or ')}`)
  }
  if (!fs.existsSync(resolved)) fail(`${label} does not exist: ${path.relative(projectRoot, resolved)}`)
}

for (const [packIndex, pack] of manifest.packs.entries()) {
  const label = `packs[${packIndex}]`
  if (!pack || typeof pack !== 'object') {
    fail(`${label} must be an object`)
    continue
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(pack.id ?? '')) fail(`${label}.id must be a lowercase slug`)
  else if (ids.has(pack.id)) fail(`${label}.id is duplicated: ${pack.id}`)
  else ids.add(pack.id)
  if (!['glb', 'fbx'].includes(pack.format)) fail(`${label}.format must be glb or fbx`)
  validateLocalUrl(pack.url, `${label}.url`, pack.format === 'fbx' ? ['.fbx'] : ['.glb'])
  for (const field of ['author', 'pack']) {
    if (typeof pack[field] !== 'string' || !pack[field].trim()) fail(`${label}.${field} is required`)
  }
  if (!['pack-rig', 'original-rig'].includes(pack.actorMode)) fail(`${label}.actorMode is invalid`)
  if (typeof pack.builtInProp !== 'boolean') fail(`${label}.builtInProp must be boolean`)
  if (pack.replacementProp?.url) {
    validateLocalUrl(pack.replacementProp.url, `${label}.replacementProp.url`, ['.glb'])
  }
  if (!Array.isArray(pack.clips) || pack.clips.length === 0) {
    fail(`${label}.clips must contain at least one clip`)
    continue
  }
  for (const [clipIndex, clip] of pack.clips.entries()) {
    const clipLabel = `${label}.clips[${clipIndex}]`
    for (const field of ['clipName', 'sourcePath', 'boneMatch']) {
      if (typeof clip[field] !== 'string' || !clip[field].trim()) fail(`${clipLabel}.${field} is required`)
    }
    if (!Number.isFinite(clip.duration) || clip.duration <= 0) fail(`${clipLabel}.duration must be greater than zero`)
    if (/^[A-Za-z]:[\\/]/.test(clip.sourcePath ?? '')) fail(`${clipLabel}.sourcePath must not contain a personal absolute path`)
    clipCount += 1
  }
}

if (!process.exitCode) console.log(`Local assets OK: ${manifest.packs.length} pack(s), ${clipCount} clip(s).`)
