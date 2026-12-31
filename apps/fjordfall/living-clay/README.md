# My First Friend v3

This offline, single-player experiment has its own origin. It shares read-only geometry, island art and installation code with the earlier prototypes. Fjordfall production has no entry point here.

Use the Node version in .nvmrc or later. From the repository root run

```sh
node_modules/.bin/vitest run packages/tests/fjordfall/living-clay
node_modules/.bin/tsc -p apps/fjordfall/living-clay
node_modules/.bin/playwright test -c apps/fjordfall/living-clay/playwright.config.ts
node apps/fjordfall/living-clay/measure-clay.ts
node_modules/.bin/vite build --config apps/fjordfall/living-clay/vite.config.ts
```

The Playwright suite builds its own isolated copy. The comparison command times local geometry only. It cannot measure touch latency or decide whether the game feels intuitive.

Serve the contents of tmp/living-clay-build at a dedicated HTTPS root. Open once online and wait for **Ready offline** before disconnecting. Use one tab per device. The drawing, up to 256 completed edits, the last 16 undo steps and the island state live on this device. Clearing site data removes them. Choosing **Replace friend** starts a different drawing. There is no sync between devices.

See the [product plan](../../../plans/active/fjordfall-living-clay-product.md) for physical trials and the [implementation plan](../../../plans/active/fjordfall-living-clay-implementation.md) for remaining experiments.
