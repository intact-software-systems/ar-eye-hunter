import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { createTrout } from '../../../apps/fjordfall/src/drawing/create-trout.ts';
import { swimIssue } from '../../../apps/fjordfall/src/play/swimming/swim-issue.ts';
import { starterTerrain } from '../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../apps/fjordfall/src/world/fjord-world.ts';
import {
    button,
    drawBoot,
    picture,
    worldName
} from './studio-controls.ts';

test.use({ hasTouch: true });

function busyShore() {
    const world = { ...createWorld('bank'), name: 'Busy shore', terrain: starterTerrain('Archipelago') };
    const sketch = createTrout();
    const objects: WorldObject[] = [];
    for (let z = 20; z <= 42 && objects.length < 24; z += 3) {
        for (let x = -8; x <= 13 && objects.length < 24; x += 3) {
            const fish: WorldObject = {
                ...createObject(world, 'trout-' + objects.length, { x, z }),
                sketch,
                scale: .5,
                solid: false,
                swim: { mode: 'Free swim', personality: 'Social', radius: 3, route: [] }
            };
            if (!swimIssue(fish, world)) {
                objects.push(fish);
            }
        }
    }
    expect(objects).toHaveLength(24);
    // Keep the final swimmer in open water so swimShore does not move spawn to the opposite bank.
    return { ...world, objects: objects.reverse() };
}

// Browser dispatch and paint opportunities, not hardware touch latency or GPU presentations.
async function response(page: Page, label: 'Pose' | 'Turn right' | 'Map') {
    const control = button(page, label);
    const result = await control.evaluateHandle((node, action) => {
        let down = 0;
        const sample = { dispatch: -1, clickToFrame: -1, downToFrame: -1, downToPaper: -1 };
        node.addEventListener('pointerdown', (event) => {
            down = event.timeStamp;
            sample.dispatch = performance.now() - down;
        }, { once: true });
        node.addEventListener('click', (event) => {
            requestAnimationFrame(function observe () {
                if (
                    action === 'Pose' && sample.downToPaper < 0 &&
                    document.querySelector('dialog[open] .wake-paper svg')?.getClientRects().length
                ) {
                    sample.downToPaper = performance.now() - down;
                }
                const ready = action === 'Turn right'
                    ? document.querySelector('dialog[open] strong[aria-live]')?.textContent?.includes('Facing right')
                    : action === 'Map'
                    ? document.querySelector('dialog[open][aria-label="Exploration map"]')
                    : document.querySelector('dialog[open] canvas[aria-label="Bob preview"]');
                if (!ready) {
                    requestAnimationFrame(observe);
                    return;
                }
                const now = performance.now();
                sample.clickToFrame = now - event.timeStamp;
                sample.downToFrame = now - down;
            });
        }, { once: true });
        return sample;
    }, label);
    await control.tap();
    await expect.poll(() => result.evaluate((data) => data.clickToFrame)).toBeGreaterThanOrEqual(0);
    const { downToPaper, ...data } = await result.jsonValue();
    await result.dispose();
    expect(data.dispatch).toBeGreaterThanOrEqual(0);
    if (label === 'Pose') {
        expect(downToPaper).toBeGreaterThanOrEqual(0);
        return { label, downToPaper, ...data };
    }
    return { label, ...data };
}

async function cadence(page: Page) {
    const intervals = await page.evaluate(() =>
        new Promise<number[]>((resolve) => {
            const gaps: number[] = [];
            const start = performance.now();
            let last = start;
            function tick() {
                const now = performance.now();
                gaps.push(now - last);
                last = now;
                if (now - start < 2000 || gaps.length < 3) {
                    requestAnimationFrame(tick);
                }
                else {
                    resolve(gaps.slice(1));
                }
            }
            requestAnimationFrame(tick);
        })
    );
    intervals.sort((a, b) => a - b);
    const count = intervals.length;
    const fps = count * 1000 / intervals.reduce((sum, gap) => sum + gap, 0);
    return {
        count,
        fps,
        p95: intervals[Math.ceil(.95 * count) - 1],
        worst: intervals.at(-1),
        late: intervals.filter((gap) => gap > 1000 / 30).length
    };
}

async function switchWorlds(page: Page, chromium: boolean) {
    const session = chromium ? await page.context().newCDPSession(page) : undefined;
    const samples: number[] = [];
    async function measure() {
        if (session) {
            await session.send('HeapProfiler.collectGarbage');
            samples.push((await session.send('Runtime.getHeapUsage')).usedSize);
        }
    }
    await expect(button(page, 'Worlds')).toBeVisible();
    await measure();
    for (let pass = 0; pass < 3; pass++) {
        for (const label of ['Fjordfall · 0 objects', 'Busy shore · 24 objects']) {
            await button(page, 'Worlds').click();
            await button(page, label).click();
            await expect(worldName(page)).toHaveText(label.split(' · ')[0]);
        }
        await button(page, 'Enter world').click();
        await button(page, 'Edit world').click();
        await expect(button(page, 'Worlds')).toBeVisible();
        await measure();
    }
    await session?.detach();
    return samples;
}

for (const [width, height] of [[390, 844], [844, 390]]) {
    test(
        'offline wake and busy shore timing at ' + width + ' × ' + height,
        async ({ page, context, browserName, browser }, info) => {
            test.setTimeout(120000);
            await page.setViewportSize({ width, height });
            await page.emulateMedia({ reducedMotion: 'no-preference' });
            await page.goto('/');
            await expect(button(page, 'Start drawing')).toBeVisible();
            await page.evaluate(async () => {
                await navigator.serviceWorker.ready;
            });
            await context.setOffline(true);
            await page.reload();
            const lagoon = await page.getByAltText('Fjordfall lagoon').evaluate(async (image: HTMLImageElement) => {
                await image.decode();
                return { width: image.naturalWidth, height: image.naturalHeight, url: image.getAttribute('src') };
            });
            expect(lagoon.width).toBeGreaterThan(0);
            await button(page, 'Settings').click();
            await page.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('Muted');
            await page.getByLabel('Graphics quality').selectOption('Low');
            await button(page, 'Close').click();
            await button(page, 'Start drawing').click();
            await button(page, 'Draw mine').click();
            await drawBoot(page);
            await button(page, 'More tools').click();
            const wakeTap = await response(page, 'Pose');
            await expect(page.getByLabel('Bob preview')).toBeVisible();
            const wake = await cadence(page);
            await button(page, 'Pause preview').click();
            const turnTap = await response(page, 'Turn right');
            await expect(page.getByText('Facing right')).toBeVisible();
            await button(page, 'Back to drawing').click();
            await button(page, 'Worlds').click();
            await page.getByLabel('Import world').setInputFiles({
                name: 'busy.json',
                mimeType: 'application/json',
                buffer: Buffer.from(JSON.stringify(busyShore()))
            });
            await expect(worldName(page)).toHaveText('Busy shore');
            await button(page, 'Enter world').click();
            await expect(button(page, 'Edit world')).toBeVisible();
            for (let i = 0; i < 3; i++) {
                await page.mouse.move(64, height / 2);
                await page.mouse.down();
                await page.mouse.move(353, height / 2, { steps: 3 });
                await page.mouse.up();
            }
            const shore = await cadence(page);
            await picture(page, 'shore');
            const mapTap = await response(page, 'Map');
            await expect(page.getByRole('dialog', { name: 'Exploration map' })).toBeVisible();
            await button(page, 'Back').click();
            await button(page, 'Edit world').click();
            const heap = await switchWorlds(page, browserName === 'chromium');
            const results = {
                browserName,
                version: browser.version(),
                width,
                height,
                lagoon,
                wakeTap,
                turnTap,
                wake,
                shore,
                mapTap,
                heap
            };
            console.log(JSON.stringify(results));
            await info.attach('measurements.json', { body: JSON.stringify(results), contentType: 'application/json' });
        }
    );
}
