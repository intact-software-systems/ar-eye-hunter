# My First Friend v3.1

This offline, single-player experiment has its own origin. It shares read-only geometry, island art and installation code with the earlier prototypes. Fjordfall production has no entry point here.

Follow the dashed loop or start with a blob. If the pen crosses itself, **Try outer shape** can round the outside of the sketch and fill in dents. **Back to sketch** restores the line before you decide. Pull an edge, tap or stroke to paint, hold to press or drag after holding to bend. Drag beside the clay to turn. The sparkle suggests a change based on what you made. **?** demonstrates a gesture. Both previews wait for you to keep them.

Wake the friend and draw from shore to shore, raise stones from the water or try wings. Tap the friend to say hello. Hold until prompted and lift to shape it again. The [integration proposal](../../../plans/active/fjordfall-living-clay-integration.md) describes the comparisons still needed before changing Fjordfall.

Use the Node version in .nvmrc or later. From the repository root run

```sh
node_modules/.bin/vitest run packages/tests/fjordfall/living-clay
node_modules/.bin/tsc -p apps/fjordfall/living-clay
node_modules/.bin/playwright test -c apps/fjordfall/living-clay/playwright.config.ts
node apps/fjordfall/living-clay/measure-clay.ts
node_modules/.bin/vite build --config apps/fjordfall/living-clay/vite.config.ts
```

The Playwright suite builds its own isolated copy. The comparison command times local geometry only. It cannot measure touch latency or decide whether the game feels intuitive.

Serve the contents of tmp/living-clay-build at a dedicated HTTPS root. Open once online and wait for **Ready offline** before disconnecting. Use one tab per device. When upgrading from v3, allow the update to download online, close all prototype tabs, wait a few seconds and reopen. Check the tab title for v3.1 before going offline. The drawing, up to 256 completed edits, the last 16 undo steps and the island state live on this device. Clearing site data removes them. Choosing **Replace friend** starts a different drawing. There is no sync between devices.

See the [product plan](../../../plans/active/fjordfall-living-clay-product.md) for physical trials and the [implementation plan](../../../plans/active/fjordfall-living-clay-implementation.md) for remaining experiments.
