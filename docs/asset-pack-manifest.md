# Local asset-pack manifest

The active manifest is `public/local-assets/animation-packs.json`. It and every referenced media file are local-only and ignored by Git.

Start from `public/local-assets/animation-packs.example.json`.

## Pack fields

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Stable lowercase identifier unique within the manifest. |
| `url` | yes | Browser URL under `/local-assets/packs/`. |
| `format` | yes | `glb` or `fbx`. Prefer `glb`. |
| `author` | yes | Original asset author or publisher. |
| `pack` | yes | Exact released pack name. |
| `actorMode` | yes | `original-rig` or `pack-rig`. |
| `builtInProp` | yes | Whether the model already contains the required prop. |
| `rotationXDegrees` | no | Import-axis correction around X. |
| `rotationYDegrees` | no | Default facing correction around Y. |
| `mirrorX` | no | Mirror the imported model on X. |
| `preserveSourcePose` | no | Preserve the source rest pose in the calibration editor. |
| `lockHorizontalRootTranslation` | no | Remove horizontal root displacement during playback. |
| `groundingBaked` | no | Skip runtime grounding when the exported animation is already grounded. |
| `replacementProp` | no | Local prop URL, target bone, hide prefixes, scale, rotation, and position. |
| `clips` | yes | One or more playable clip records. |

## Clip fields

| Field | Required | Meaning |
| --- | --- | --- |
| `clipName` | yes | Name used by the WebApp. |
| `sourceClipName` | no | Actual animation name inside the model when different. |
| `displayName` | no | User-facing name. |
| `duration` | yes | Duration in seconds, greater than zero. |
| `sourcePath` | yes | Original filename or package-relative evidence path; never store a personal absolute path. |
| `boneMatch` | yes | Short verification result such as `verified` or `52/55`. |
| `series` | no | Optional group name; defaults to the pack name. |
| `groundOffset` | no | Constant vertical correction. |
| `groundingTime` | no | Known contact time used for grounding. |

After writing the manifest, run `npm run assets:validate`, then verify the real browser workflow described in `AGENTS.md`.
