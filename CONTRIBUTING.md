# Contributing

Code, tests, documentation, and generic asset-import improvements are welcome.

Do not submit downloaded animation packs, marketplace files, character models, textures, converted GLB/FBX files, rendered videos, or other media derived from assets. Pull requests containing asset binaries will be rejected even when the source asset is free or CC0.

Before opening a pull request, run:

```powershell
npm ci
npm test
npm run build
npm run release:check
```

Changes to retargeting or export behavior should describe the source format used for testing without attaching the source asset. Include screenshots only when you have the right to publish them and place curated documentation screenshots under `docs/images/`.
