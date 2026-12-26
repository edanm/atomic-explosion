# Atomic Explosion

A Chain Reaction game for the browser, on a flat board or inside a 3D cube, against friends or AI.

## Play

```bash
npm install
```

```bash
npm run dev
```

`npm run build` writes a single self-contained `dist/index.html`. Double-click it to play, no server needed.

## Code

| Path | What it does |
| --- | --- |
| `src/engine/` | Rules. No dependencies, fully deterministic. A 2D board is a cube of depth 1. |
| `src/ai/search.ts` | The AI and its six levels (`LEVELS`). Runs in a web worker. |
| `src/render/` | Three.js drawing, shaders, picking, camera. |
| `src/controller.ts` | Turns, undo and redo, replays, saving. |
| `src/settings.ts` | Every setting with its default, label and range. The settings panel is generated from it. |
| `src/ui/` | Menu, in-game panels, 3D layer map. |

To add a setting, add it to `FIELDS` and list it in `TABS`.

## Checks

`npm test` runs the rules tests. `npm run arena` plays AI levels against each other.

## Publishing

Every push to `main` is tested, built and published to GitHub Pages by `.github/workflows/pages.yml`.
