# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: tournaments.spec.ts >> four accounts play a server-scored arena tournament through both semifinals and the final
- Location: tests/playwright/ar-eye-hunter/tournaments.spec.ts:25:1

# Error details

```
Error: Channel closed
```

```
Error: expect(locator).toBeEnabled() failed

Locator:  getByRole('region', { name: 'Tournaments', exact: true }).getByRole('article', { name: 'final', exact: true }).getByRole('button', { name: 'Start tournament match', exact: true })
Expected: enabled
Received: disabled

Call log:
  - Expect "toBeEnabled" getByRole('region', { name: 'Tournaments', exact: true }).getByRole('article', { name: 'final', exact: true }).getByRole('button', { name: 'Start tournament match', exact: true }) with timeout 45000ms
  - waiting for getByRole('region', { name: 'Tournaments', exact: true }).getByRole('article', { name: 'final', exact: true }).getByRole('button', { name: 'Start tournament match', exact: true })
    51 × locator resolved to <button disabled type="button">Start tournament match</button>
       - unexpected value "disabled"
  - Target page, context or browser has been closed

```

```yaml
- button "Start tournament match" [disabled]
```

```
Error: browserContext.close: Target page, context or browser has been closed
```

# Test source

```ts
  1   | import {
  2   |     test,
  3   |     type Browser,
  4   |     type BrowserContextOptions,
  5   |     type CDPSession,
  6   |     type Page,
  7   |     type TestInfo
  8   | } from '@playwright/test';
  9   | import { appendFileSync, writeFileSync } from 'node:fs';
  10  | import { arch, availableParallelism, platform, totalmem } from 'node:os';
  11  | import { BrowserTimingCapture } from '../../packages/shared-test/browser-timing-capture.ts';
  12  | import { createDefaultTimers } from '../../packages/shared/resilience/timers.ts';
  13  | 
  14  | /** A player beside the host, each in its own browser process. */
  15  | export type IsolatedRoomPageRole = 'guest' | 'third' | 'fourth' | 'fifth' | 'sixth' | 'seventh' | 'eighth';
  16  | 
  17  | interface RoomBrowserFixtures {
  18  |     readonly guest: Page;
  19  |     readonly hostTiming: void;
  20  | }
  21  | 
  22  | export const roomBrowserTest = test.extend<RoomBrowserFixtures>({
  23  |     hostTiming: [async ({ page }, use, testInfo) => {
  24  |         const capture = await startPageTiming(page, testInfo, 'host');
  25  |         try {
  26  |             await use();
  27  |         }
  28  |         finally {
  29  |             await capture?.stop();
  30  |         }
  31  |     }, { auto: true }],
  32  |     guest: async ({ browser }, use, testInfo) => {
  33  |         await useIsolatedRoomPage(browser, use, testInfo, 'guest', {});
  34  |     }
  35  | });
  36  | 
  37  | /** Sets the page's device clock this far ahead of the server's, or behind it when negative, before it first loads. */
  38  | export async function setDeviceClockAhead(page: Page, aheadMs: number): Promise<void> {
  39  |     await page.addInitScript((offsetMs) => {
  40  |         const systemNow = Date.now;
  41  |         Date.now = () => systemNow() + offsetMs;
  42  |     }, aheadMs);
  43  | }
  44  | 
  45  | /** Owns one player's independent graphics process, timing capture and exported context trace. */
  46  | export async function useIsolatedRoomPage(
  47  |     browser: Browser,
  48  |     use: (page: Page) => Promise<void>,
  49  |     testInfo: TestInfo,
  50  |     role: IsolatedRoomPageRole,
  51  |     contextOptions: BrowserContextOptions
  52  | ): Promise<void> {
  53  |     // A project may name launch arguments for its isolated browsers; without them each takes the browser type's defaults.
  54  |     const launchArgs: readonly string[] | undefined = testInfo.project.metadata.isolatedRoomBrowserArgs;
  55  |     const isolatedBrowser = await browser.browserType().launch(
  56  |         launchArgs === undefined ? undefined : { args: [...launchArgs] }
  57  |     );
  58  |     try {
  59  |         const context = await isolatedBrowser.newContext(contextOptions);
  60  |         try {
  61  |             const page = await context.newPage();
  62  |             const capture = await startPageTiming(page, testInfo, role);
  63  |             try {
  64  |                 await use(page);
  65  |             }
  66  |             finally {
  67  |                 await capture?.stop();
  68  |             }
  69  |         }
  70  |         finally {
> 71  |             await context.close();
      |             ^ Error: browserContext.close: Target page, context or browser has been closed
  72  |         }
  73  |     }
  74  |     finally {
  75  |         await isolatedBrowser.close();
  76  |     }
  77  | }
  78  | 
  79  | async function startPageTiming(
  80  |     page: Page,
  81  |     testInfo: TestInfo,
  82  |     role: 'host' | IsolatedRoomPageRole
  83  | ): Promise<BrowserTimingCapture | undefined> {
  84  |     if (process.env.RALLAR_BROWSER_TIMING !== '1') {
  85  |         return undefined;
  86  |     }
  87  |     const browser = page.context().browser();
  88  |     if (!browser || browser.browserType().name() !== 'chromium') {
  89  |         throw new Error('Browser timing capture requires Chromium');
  90  |     }
  91  |     let renderer: CDPSession | undefined;
  92  |     let browserSession: CDPSession | undefined;
  93  |     try {
  94  |         renderer = await page.context().newCDPSession(page);
  95  |         browserSession = await browser.newBrowserCDPSession();
  96  |         const { gpu } = await browserSession.send('SystemInfo.getInfo');
  97  |         const artifactPath = testInfo.outputPath(`browser-timing-${role}.jsonl`);
  98  |         writeFileSync(
  99  |             artifactPath,
  100 |             JSON.stringify({
  101 |                 kind: 'environment',
  102 |                 startedAtEpochMs: Date.now(),
  103 |                 role,
  104 |                 sourceRevision: process.env.RALLAR_ROOM_JOURNEY_REVISION ?? null,
  105 |                 browserVersion: browser.version(),
  106 |                 nodeVersion: process.version,
  107 |                 platform: platform(),
  108 |                 arch: arch(),
  109 |                 availableParallelism: availableParallelism(),
  110 |                 totalMemoryBytes: totalmem(),
  111 |                 rendererTimeDomain: 'timeTicks',
  112 |                 sampleIntervalMs: 1000,
  113 |                 graphics: gpu.devices.map((device) => ({ vendor: device.vendorString, device: device.deviceString })),
  114 |                 testId: testInfo.testId,
  115 |                 repeatEachIndex: testInfo.repeatEachIndex,
  116 |                 retry: testInfo.retry
  117 |             }) + '\n'
  118 |         );
  119 |         const capture = new BrowserTimingCapture({
  120 |             renderer,
  121 |             browser: browserSession,
  122 |             timers: createDefaultTimers(),
  123 |             record: (observation) => appendFileSync(artifactPath, JSON.stringify(observation) + '\n')
  124 |         });
  125 |         await capture.start();
  126 |         return capture;
  127 |     }
  128 |     catch {
  129 |         await Promise.allSettled([renderer?.detach(), browserSession?.detach()]);
  130 |         throw new Error('Browser timing capture could not initialize');
  131 |     }
  132 | }
  133 | 
```