# Fjordfall

A drawing studio and first-person sandbox. Draw a shape, turn it into a 3D
model, give it an ability and walk into the world with it. Solo play works
offline without an account. Up to 16 people can join a host's room.

- [Player guide](player-guide.md) covers every tool, world and adventure.
- [Performance notes](performance.md) describe the island measurements.
- [Design decisions](../../docs/decisions/fjordfall.md) record why it works this way.

## Run it

Run `npm --workspace fjordfall run dev` from the repository root and open
[the studio](http://localhost:5181). Solo play works without login or an API process.
Worlds are local to the browser profile. Use **Worlds → Export** to take an editable
copy elsewhere. **Import** creates a separate slot. A failed save leaves export available.

For rooms and accounts, also start the API with
`npm --workspace fjordfall run start:rallar`. See [Play together](player-guide.md#play-together).

## Offline solo play

Open the production build over HTTPS or localhost once while connected. After the browser finishes installing the game, reopen the same address or `/#studio` in the same browser profile. You can draw, release, play, edit and export offline. Multiplayer needs a connection. The development server leaves offline installation off.

The service worker caches only the built page and its static assets. A failed download or a file from another build prevents installation. Close all Fjordfall tabs to let a downloaded update take over. Clearing site data removes the offline game and local saves. Export worlds first.

A finished game offers **Save as an app**, also to the host and the guests of a room. The saved app opens the start page, also offline. On iPhone, iPad and in Safari on a Mac it has storage of its own, so worlds made in the browser stay there; export them first.

### Come back to an idea

On Home, **Continue** names the world and the task. **Place preview** returns
to a new creation and **Move preview** returns to a resident you’re moving.
Check the spot before choosing **Place here** or **Move here**. You can
finish offline in the same browser after installation.

### First visit download budget

Compare each graphics change with the previous production build. Track gzip
response bytes through offline installation and explain growth by asset. Keep
optimising download size while protecting visual quality and offline play.
[Worth Showing](audit/worth-showing/README.md#cold-installation) checks for fewer than 2,000,000 gzip response bytes on a successful cold installation.
Serve the production build over HTTPS with compression for JavaScript, CSS, HTML and
GLB models. The full-resolution AVIF already uses image compression. The measurement
excludes transport headers, multiplayer traffic and player files.

The [build](vite.config.ts) puts the [starter](src/start.ts) in the page and holds the
game tags in a template. On first use, the [worker](offline.ts) verifies the core
build before the game requests its assets. A separate request for `index.html` checks
that the page belongs to the same build. Returning players can start from the installed
copy while the browser checks for updates. A host with a strict script policy must
authorize the inline module by its build-specific hash.

If installation fails or takes more than eight seconds, the game can start from the
network. On a slow connection that fallback can repeat transfers. Wait for installation
before disconnecting. A browser that blocks service workers needs a connection.

Run `npm -w fjordfall run test:browser -- first-visit.spec.ts offline.spec.ts --workers 1`.
The [first-visit test](../../tests/playwright/fjordfall/first-visit.spec.ts) measures
response bodies at a local server, checks for repeat asset downloads and reopens
offline. Its **Cold visit** attachment lists each transfer.

## Verification

Run `npm --workspace fjordfall run test` and `npm --workspace fjordfall run build`.
Install Chromium and WebKit with Playwright and run
`npx playwright test --config apps/fjordfall/playwright.config.ts --workers=1`.
Pull requests run the smaller `apps/fjordfall/smoke.config.ts`; the full suite runs nightly.
Run `npx playwright test --config apps/fjordfall/multiplayer.config.ts` for the isolated
API and browser journeys on ports 18190 and 4282.
[Unit tests](../../packages/tests/fjordfall) cover document boundaries and deterministic simulation.
[Browser journeys](../../tests/playwright/fjordfall) exercise the built SPA and save screenshots
under `tmp/fjordfall-playwright`. Emulated viewports do not establish hardware performance.
