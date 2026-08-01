import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const required = [
  'AGENTS.md',
  'CONTRIBUTING.md',
  'LICENSE',
  'README.md',
  'THIRD_PARTY_NOTICES.md',
  'package-lock.json',
  'package.json',
  'public/local-assets/animation-packs.example.json',
]
const forbiddenDirectories = /^(?:asset-downloads|assets|blender-projects|dist|node_modules|reports|tools|unity-plugin|\.runtime)(?:\/|$)/
const forbiddenExtensions = /\.(?:7z|blend1?|dll|exe|fbx|glb|gltf|mov|mp4|obj|rar|unitypackage|webm|zip)$/i
const allowedImages = /^(?:docs\/images\/[^/]+\.png|public\/favicon\.ico)$/i

let tracked
try {
  tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
} catch {
  console.error('Release boundary check requires a Git worktree.')
  process.exit(1)
}

const errors = []
for (const file of required) {
  if (!tracked.includes(file)) errors.push(`required file is not tracked: ${file}`)
}
for (const file of tracked) {
  const normalized = file.replaceAll('\\', '/')
  if (forbiddenDirectories.test(normalized)) errors.push(`private directory is tracked: ${normalized}`)
  if (forbiddenExtensions.test(normalized)) errors.push(`asset or generated binary is tracked: ${normalized}`)
  if (/\.(?:jpe?g|png|webp)$/i.test(normalized) && !allowedImages.test(normalized)) {
    errors.push(`non-documentation image is tracked: ${normalized}`)
  }
  const absolute = path.resolve(normalized)
  if (!fs.existsSync(absolute) || fs.statSync(absolute).size > 2_000_000) continue
  if (!/\.(?:css|html|js|json|jsx|md|mjs|ps1|ts|tsx|txt|yml|yaml)$/i.test(normalized)) continue
  const text = fs.readFileSync(absolute, 'utf8')
  if (/[IEC]:\\(?:codex-made|Unity|Apps|Program Files)/i.test(text) || /C:\\Users\\/i.test(text)) {
    errors.push(`personal absolute path found in tracked text: ${normalized}`)
  }
}

if (errors.length > 0) {
  console.error(errors.map((error) => `- ${error}`).join('\n'))
  process.exit(1)
}
console.log(`Release boundary OK: ${tracked.length} tracked files, no local asset binaries or private workspaces.`)
