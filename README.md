# banana-live2d-player

Zero-dependency WebGL2 2.5D character player with spring-pendulum physics, lip sync, and optional face tracking.

## Installation

```bash
pnpm add banana-live2d-player
# or
npm install banana-live2d-player
```

Optional peer dependencies:

- `@mediapipe/tasks-vision` — required only if you use `WebcamFaceTracker` from `banana-live2d-player/tracking`
- `pinyin-pro` — required only if you use Chinese text-to-viseme alignment from `banana-live2d-player/lipsync`

```bash
pnpm add @mediapipe/tasks-vision pinyin-pro
```

## Entry Points

- `banana-live2d-player` — Core WebGL2 renderer, physics engine, rig manifest parser, URL loader, and framework-free `CuteRigPlayer` / `createPlayer` (0 runtime dependencies).
- `banana-live2d-player/lipsync` — Web Audio API lip-sync analyzer & viseme timeline alignment (optional peer: `pinyin-pro` for Chinese text-to-viseme).
- `banana-live2d-player/tracking` — Webcam ARKit 52 face tracker, gyro tracker, and iPhone VTS bridge helpers (optional peer: `@mediapipe/tasks-vision`).

## Quick Start

```ts
import { createPlayer } from 'banana-live2d-player'

const canvas = document.querySelector<HTMLCanvasElement>('#stage')!
const player = await createPlayer(canvas, {
  rigUrl: 'https://cdn.example.com/models/character/rig.json',
  autoBlink: true,
  autoBreath: true,
  cursorFollow: true,
})

player.setExpression('happy')
player.setView({ zoom: 1.1, panY: -0.04 })
```

## Scripts

```bash
pnpm run lint        # Lint with oxlint
pnpm run typecheck   # TypeScript check
pnpm run build       # Build ESM + .d.ts + publint check via tsdown
pnpm run test --run  # Run Vitest unit & API snapshot tests
pnpm run dev:demo    # Launch standalone vanilla HTML demo (port 5174)
```

## License

AGPL-3.0-only (see [LICENSE.md](./LICENSE.md)).
