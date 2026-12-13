import {
    expect,
    type Locator,
    type Page
} from '@playwright/test';

import type { AdaptiveModels } from '../../../packages/game-assets/adaptive-models.ts';
import { installAnimationFrameGate } from '../../../packages/shared-test/install-animation-frame-gate.ts';
import { observeBrowserWebGlContexts } from '../../../packages/shared-test/observe-browser-web-gl-contexts.ts';
import type { GroupSnapshot } from '../../../packages/shared/api/group-types.ts';

import { roomBrowserTest } from '../room-browser-fixture.ts';
import { appointArenaDirector } from '../room-player-journey.ts';

interface RendererFrameInspection {
    readonly frame: number;
    readonly width: number;
    readonly height: number;
    readonly loops: number;
    readonly ready: boolean;
}

roomBrowserTest(
    'Quick Join recovers from an unavailable API and enters a replacement arena',
    async ({ page: alice, guest: bob }, testInfo) => {
        roomBrowserTest.skip(
            process.env.RALLAR_ARENA_FULL_STACK !== '1',
            'Requires the local API-v1 memory fixture on port 8080.'
        );
        await alice.addInitScript(observeBrowserWebGlContexts);
        await bob.addInitScript(observeBrowserWebGlContexts);
        const bobOperations = await signIn(bob, 'bob');
        await bob.route(
            '**/groups/quick-join/requests/*',
            (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: '404 Not Found' })
        );
        await bobOperations.getByRole('button', { name: 'Quick Join', exact: true }).click();
        await expect(bobOperations.getByRole('status').filter({ hasText: '404 Not Found' })).toBeVisible();
        await expect(bobOperations.getByRole('button', { name: 'Quick Join', exact: true })).toBeEnabled();
        await expect(bobOperations.locator('.room-row.active')).toHaveCount(0);
        await bob.unroute('**/groups/quick-join/requests/*');
        await bobOperations.getByRole('button', { name: 'Quick Join', exact: true }).click();
        await expect(
            bobOperations.getByRole('status').filter({
                hasText: /^No available arena\. Try again or create one\.$/
            })
        ).toBeVisible();
        await expect(bobOperations.getByRole('button', { name: 'New Arena', exact: true })).toBeEnabled();
        await bob.screenshot({ path: testInfo.outputPath('quick-join-unavailable.png'), fullPage: true });

        const aliceOperations = await signIn(alice, 'alice');
        const created = alice.waitForResponse((response) =>
            response.request().method() === 'POST' &&
            /\/groups\/requests\//.test(response.url())
        );
        await aliceOperations.getByRole('button', { name: 'New Arena', exact: true }).click();
        const snapshot: GroupSnapshot = await (await created).json();
        await expect(aliceOperations.locator('.room-row.active')).toContainText(snapshot.group.displayName);

        const admitted = bob.waitForResponse((response) => response.url().includes('/groups/quick-join/requests/'));
        await bobOperations.getByRole('button', { name: 'Quick Join', exact: true }).click();
        const response = await admitted;
        expect(response.status()).toBe(200);
        expect(await response.json()).toMatchObject({
            status: 'joined',
            snapshot: { group: { groupId: snapshot.group.groupId } }
        });
        await expect(bobOperations.getByRole('status').filter({ hasText: /^Joined arena\.$/ })).toBeVisible();
        await expect(bobOperations.locator('.room-row.active')).toContainText(snapshot.group.displayName);
        // A human can start another arena while still owning the previous one. That cleanup
        // denial must not prevent the host or a Quick Joining guest from entering the new match.
        const replacementCreated = alice.waitForResponse((candidate) =>
            candidate.request().method() === 'POST' && /\/groups\/requests\//.test(candidate.url())
        );
        await aliceOperations.getByRole('button', { name: 'New Arena', exact: true }).click();
        const replacement: GroupSnapshot = await (await replacementCreated).json();
        expect(replacement.group.groupId).not.toBe(snapshot.group.groupId);
        await expect(aliceOperations.locator('.room-row.active')).toContainText(replacement.group.displayName);
        await expect(aliceOperations.getByText(
            'The new arena is ready, but leaving the previous arena failed. Your membership there remains.',
            { exact: true }
        )).toBeVisible();
        await bobOperations.getByRole('button', { name: 'Quick Join', exact: true }).click();
        await expect(bobOperations.getByRole('status').filter({ hasText: /^Joined arena\.$/ })).toBeVisible();
        await expect(bobOperations.locator('.room-row.active')).toContainText(replacement.group.displayName);
        await bob.screenshot({ path: testInfo.outputPath('quick-join-replacement.png'), fullPage: true });
        // interaction: one WebGL acquisition per mounted canvas avoids repeating driver initialization on room changes.
        await expect(alice.locator('html')).toHaveAttribute(
            'data-test-webgl-contexts',
            '1'
        );
        await expect(bob.locator('html')).toHaveAttribute(
            'data-test-webgl-contexts',
            '1'
        );
    }
);

roomBrowserTest(
    'Quick Joined peers keep the match countdown and results when the host renderer was paused',
    { annotation: { type: 'room-journey', description: 'repeat-play' } },
    async ({ page: alice, guest: bob }) => {
        // Real one-minute play, paused-render setup and rematch recovery share this deadline.
        // Automatic failure artifacts own screenshots; full-page success captures add substantial diagnostic overhead.
        roomBrowserTest.setTimeout(180_000);
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture.');
        await alice.addInitScript(installAnimationFrameGate);
        await bob.addInitScript(installRematchClockFault);
        const [aliceOperations, bobOperations] = await Promise.all([signIn(alice, 'alice'), signIn(bob, 'bob')]);
        const created = alice.waitForResponse((response) =>
            response.request().method() === 'POST' && /\/groups\/requests\//.test(response.url())
        );
        await aliceOperations.getByRole('button', { name: 'New Arena', exact: true }).click();
        const snapshot: GroupSnapshot = await (await created).json();
        await expect(aliceOperations.locator('.room-row.active')).toContainText(snapshot.group.displayName);
        await bobOperations.getByRole('button', { name: 'Quick Join', exact: true }).click();
        await expect(bobOperations.getByRole('status').filter({ hasText: /^Joined arena\.$/ })).toBeVisible();
        await expect(bobOperations.locator('.room-row.active')).toContainText(snapshot.group.displayName);
        await appointArenaDirector(aliceOperations);
        await expect(bobOperations.locator('.match-panel strong')).toHaveText('infinite');
        await alice.evaluate(() => window.dispatchEvent(new Event('test-pause-animation-frames')));
        // Occluded renderers can stop producing frames while HTTP, WS and heartbeat timers continue.
        await bob.waitForTimeout(12_000);
        await aliceOperations.getByRole('button', { name: '1m', exact: true }).click();
        await expect(aliceOperations.locator('.match-panel strong')).toHaveText(/^(1:00|0:[0-5]\d)$/, {
            timeout: 20_000
        });
        await expect(bobOperations.locator('.match-panel strong')).toHaveText(/^(1:00|0:[0-5]\d)$/, {
            timeout: 20_000
        });
        await alice.evaluate(() => window.dispatchEvent(new Event('test-resume-animation-frames')));
        await assertRunningMatch(aliceOperations, bobOperations);
        await bob.getByRole('button', { name: 'Diag', exact: true }).click();
        await bob.getByRole('button', { name: 'Request sync', exact: true }).click();
        await assertRunningMatch(aliceOperations, bobOperations);
        await expect(bobOperations.getByRole('status').filter({ hasText: /^Joined arena\.$/ })).toBeVisible();
        const aliceResults = alice.getByRole('dialog', { name: 'Match results' });
        const bobResults = bob.getByRole('dialog', { name: 'Match results' });
        await expect(aliceResults).toBeVisible({ timeout: 65_000 });
        await expect(bobResults).toBeVisible({ timeout: 10_000 });
        await expect(aliceResults.locator('.match-results')).toContainText('alice');
        await expect(aliceResults.locator('.match-results')).toContainText('bob');
        await expect(bobResults.locator('.match-results')).toHaveText(
            await aliceResults.locator('.match-results').innerText(),
            { useInnerText: true }
        );
        await roomBrowserTest.step('room-journey:repeat-play', async () => {
            const startAgain = aliceResults.getByRole('button', { name: 'Start next match', exact: true });
            await expect(startAgain).toBeDisabled();
            await aliceResults.getByRole('button', { name: 'Play again', exact: true }).click();
            await expect(startAgain).toBeDisabled();
            await bob.evaluate(() => window.dispatchEvent(new Event('test-expire-next-click')));
            await bobResults.getByRole('button', { name: 'Play again', exact: true }).click();
            await expect(bobResults.getByRole('alert')).toContainText(/director|presence/i);
            await expect(startAgain).toBeDisabled();
            await bobResults.getByRole('button', { name: 'Play again', exact: true }).click();
            await expect(startAgain).toBeEnabled();
            await bob.reload();
            await expect(bobResults).toBeVisible({ timeout: 20_000 });
            await expect(bobResults.getByRole('button', { name: 'Cancel ready', exact: true })).toBeEnabled();
            await bobResults.getByRole('button', { name: 'Cancel ready', exact: true }).click();
            await expect(startAgain).toBeDisabled();
            await bobResults.getByRole('button', { name: 'Play again', exact: true }).click();
            await expect(startAgain).toBeEnabled();
            await expect(bobResults).toBeVisible();
            await startAgain.click();
            await expect(aliceResults).toBeHidden();
            await expect(bobResults).toBeHidden();
            const openOperations = bob.getByRole('button', { name: 'Ops', exact: true });
            if (await openOperations.isVisible()) {
                await openOperations.click();
            }
            await assertRunningMatch(aliceOperations, bobOperations);
            const canvas = bob.getByLabel('AR Eye Hunter gameplay canvas');
            const shotsBefore = Number(await canvas.getAttribute('data-arena-shot-sequence'));
            await clickArenaCanvas(canvas, { x: 400, y: 200 });
            await expect.poll(async () => Number(await canvas.getAttribute('data-arena-shot-sequence')))
                .toBeGreaterThan(shotsBefore);
            await bob.keyboard.press('Escape');
            expect(await bob.evaluate(() => document.pointerLockElement === null)).toBe(true);
            await expect(aliceOperations.getByLabel('Account reference', { exact: true })).toHaveValue('alice');
            await expect(bobOperations.getByLabel('Account reference', { exact: true })).toHaveValue('bob');
            await expect(aliceOperations.locator('.room-row.active')).toHaveAttribute(
                'data-room-id',
                snapshot.group.groupId
            );
            await expect(bobOperations.locator('.room-row.active')).toHaveAttribute(
                'data-room-id',
                snapshot.group.groupId
            );
        });
    }
);

async function clickArenaCanvas(canvas: Locator, position?: { x: number; y: number; }): Promise<void> {
    await canvas.click({ position });
    // Synthetic Escape leaves headless Linux Chromium generating pointer moves under lock.
    await canvas.page().evaluate(() => document.exitPointerLock());
}

async function signIn(page: Page, username: string) {
    await page.goto('http://127.0.0.1:5186/');
    await expect(page.getByRole('main')).toBeVisible();
    const open = page.getByRole('button', { name: 'Ops', exact: true });
    if (await open.isVisible()) {
        await open.click();
    }
    const operations = page.getByRole('region', { name: 'Arena operations' });
    await operations.getByLabel('Username', { exact: true }).fill(username);
    await operations.getByLabel('Password', { exact: true }).fill('secret');
    await operations.getByRole('button', { name: 'Enter Arena', exact: true }).click();
    await expect(operations.getByRole('button', { name: 'Quick Join', exact: true })).toBeVisible();
    return operations;
}

async function assertRunningMatch(host: Locator, guest: Locator): Promise<void> {
    const initial = await guest.locator('.match-panel strong').innerText();
    for (let observation = 0; observation < 5; observation += 1) {
        await host.page().waitForTimeout(1_000);
        await expect(host.locator('.match-panel strong')).toHaveText(/^(1:00|0:[0-5]\d)$/);
        await expect(guest.locator('.match-panel strong')).toHaveText(/^(1:00|0:[0-5]\d)$/);
    }
    expect(await guest.locator('.match-panel strong').innerText()).not.toBe(initial);
}

function installRematchClockFault(): void {
    const now = Date.now.bind(Date);
    let expireNextClick = false;
    let expired = false;
    // The runtime captures this clock at construction. Only the armed human click sees stale
    // presence/director time; native animation and heartbeat timers keep their normal behavior.
    Date.now = () => now() + (expired ? 65_000 : 0);
    window.addEventListener('test-expire-next-click', () => {
        expireNextClick = true;
    });
    window.addEventListener('click', () => {
        if (expireNextClick) {
            expireNextClick = false;
            expired = true;
            window.setTimeout(() => {
                expired = false;
            }, 0);
        }
    }, { capture: true });
}

roomBrowserTest(
    'director canvas shot fixture does not render the local player as a remote avatar without a session',
    async ({ page }) => {
        roomBrowserTest.skip(
            process.env.RALLAR_ARENA_FULL_STACK === '1',
            'Component integration uses the Vite source server.'
        );
        const fixturePath =
            new URL('../../../packages/tests/ar-eye-hunter-v1/arena-shot-browser-fixture.html', import.meta.url)
                .pathname;
        await page.goto(`/@fs${fixturePath}`);
        await page.getByRole('button', { name: 'Play without session' }).click();
        const canvas = page.getByLabel('AR Eye Hunter gameplay canvas');
        await expect(canvas).toHaveAttribute('data-arena-runtime-ready', 'true');
        await clickArenaCanvas(canvas);
        await page.keyboard.down('w');
        await page.waitForTimeout(500);
        await page.keyboard.up('w');
        await expect(canvas).toHaveAttribute('data-arena-avatar-count', '0');
    }
);

roomBrowserTest('director canvas shots keep current room state and reuse shaders until unmount', async ({ page }) => {
    roomBrowserTest.skip(
        process.env.RALLAR_ARENA_FULL_STACK === '1',
        'Component integration uses the Vite source server.'
    );
    await page.addInitScript(installAnimationFrameGate);
    const fixturePath =
        new URL('../../../packages/tests/ar-eye-hunter-v1/arena-shot-browser-fixture.html', import.meta.url).pathname;
    await page.goto(`/@fs${fixturePath}`);
    const canvas = page.getByLabel('AR Eye Hunter gameplay canvas');
    await expect(canvas).toHaveAttribute('data-arena-runtime-ready', 'true');
    await page.getByRole('button', { name: 'Inspect renderer' }).click();
    await page.evaluate(() => window.dispatchEvent(new Event('test-pause-animation-frames')));
    await page.getByRole('button', { name: 'Accept match snapshot' }).click();
    await expect(page.getByTestId('accepted-match')).toHaveText('accepted-match');
    await clickArenaCanvas(canvas, { x: 320, y: 240 });
    await expect(page.getByTestId('shot-hit')).toHaveText('true');
    await expect(page.getByTestId('published-match')).toHaveText('accepted-match');
    await page.getByRole('button', { name: 'Change room' }).click();
    await page.evaluate(() => window.dispatchEvent(new Event('test-resume-animation-frames')));
    await expect(canvas).toHaveAttribute('data-arena-runtime-ready', 'true');
    await expect(canvas).toHaveAttribute('data-arena-pointer-down-count', '0');
    await expect(page.getByTestId('published-match')).toHaveText('none');
    await clickArenaCanvas(canvas, { x: 320, y: 240 });
    await expect(page.getByTestId('shot-hit')).toHaveText('true');
    await expect(page.getByTestId('published-room')).toHaveText('replacement-arena');
    await expect(page.getByTestId('published-match')).toHaveText('none');
    await page.getByRole('button', { name: 'Change player' }).click();
    await expect(canvas).toHaveAttribute('data-arena-pointer-down-count', '0');
    await page.getByRole('button', { name: 'Inspect renderer' }).click();
    // interaction: room replacement releases scene state but reuses compiled terrain shaders and the canvas engine.
    expect(JSON.parse(await page.getByTestId('renderer-inspection').innerText())).toEqual({
        sameEngine: true,
        originalEngineDisposed: false,
        originalSceneDisposed: true,
        originalFloorEffectDisposed: false,
        sameFloorEffect: true,
        multisampling: false,
        effectLayers: 0,
        scenes: 1,
        loops: 1
    });
    await page.getByRole('button', { name: 'Unmount arena' }).click();
    await expect(canvas).toHaveCount(0);
    await page.getByRole('button', { name: 'Inspect renderer' }).click();
    expect(JSON.parse(await page.getByTestId('renderer-inspection').innerText())).toEqual({
        sameEngine: false,
        originalEngineDisposed: true,
        originalSceneDisposed: true,
        originalFloorEffectDisposed: true,
        sameFloorEffect: false,
        multisampling: false,
        effectLayers: 0,
        scenes: 0,
        loops: 0
    });
});

roomBrowserTest.describe('touch aiming at different render resolutions', () => {
    roomBrowserTest.use({ hasTouch: true });
    for (const scale of [1, 2]) {
        for (const offsetX of [32, 72, 160]) {
            roomBrowserTest(
                `canvas touch aim preserves CSS radius and ray at scale ${scale}, offset ${offsetX}`,
                async ({ page }) => {
                    roomBrowserTest.skip(
                        process.env.RALLAR_ARENA_FULL_STACK === '1',
                        'Component integration uses the Vite source server.'
                    );
                    await page.clock.setFixedTime(new Date('2030-01-02T12:00:00Z'));
                    await page.addInitScript(installAnimationFrameGate);
                    const fixturePath = new URL(
                        '../../../packages/tests/ar-eye-hunter-v1/arena-shot-browser-fixture.html',
                        import.meta.url
                    ).pathname;
                    await page.goto(`/@fs${fixturePath}`);
                    const canvas = page.getByLabel('AR Eye Hunter gameplay canvas');
                    await expect(canvas).toHaveAttribute('data-arena-runtime-ready', 'true');
                    await page.getByRole('button', { name: `Render scale ${scale}`, exact: true }).click();
                    await page.evaluate(() => window.dispatchEvent(new Event('test-pause-animation-frames')));
                    const bounds = await canvas.boundingBox();
                    if (!bounds) {
                        throw new Error('The visible gameplay canvas must have a bounding box.');
                    }
                    await page.touchscreen.tap(bounds.x + bounds.width / 2 + offsetX, bounds.y + bounds.height / 2);
                    await expect(page.getByTestId('shot-direction')).not.toHaveText('[]');
                    const [x, y, z]: number[] = JSON.parse(await page.getByTestId('shot-direction').innerText());
                    // The centered target assists only within 48 CSS pixels, independent of the render buffer.
                    const horizontal = offsetX < 48 ? 0 : offsetX / (bounds.height / 2) * Math.tan(0.94 / 2);
                    const length = Math.hypot(horizontal, 1);
                    expect(x).toBeCloseTo(horizontal / length, 2);
                    expect(y).toBeCloseTo(0, 2);
                    expect(z).toBeCloseTo(1 / length, 2);
                }
            );
        }
    }
});

async function inspectRendererFrame(page: Page): Promise<RendererFrameInspection> {
    await page.getByRole('button', { name: 'Inspect renderer', exact: true }).click();
    return JSON.parse(await page.getByTestId('renderer-frame-inspection').innerText());
}

async function readModelLevels(canvas: Locator): Promise<readonly (number | undefined)[]> {
    const state: AdaptiveModels.Diagnostics = JSON.parse((await canvas.getAttribute('data-arena-models'))!);
    expect(
        state.placements.every((entry) => entry.wanted === undefined || entry.visible && entry.level === entry.wanted)
    ).toBe(true);
    return state.placements.map((entry) => entry.visible ? entry.level : undefined);
}

async function waitForIdleFrame(
    canvas: Locator,
    size?: Pick<RendererFrameInspection, 'width' | 'height'>
): Promise<void> {
    await expect(async () => {
        await readModelLevels(canvas);
        expect(await inspectRendererFrame(canvas.page())).toMatchObject({ loops: 0, ready: true, ...size });
    }).toPass({ timeout: 8000 });
}

async function assertIdleResize(page: Page, initial: RendererFrameInspection): Promise<RendererFrameInspection> {
    const canvas = page.getByLabel('AR Eye Hunter gameplay canvas');
    const revision = await canvas.getAttribute('data-arena-snapshot-revision');
    const before = await readModelLevels(canvas);
    const resize = page.getByRole('button', { name: 'Resize arena', exact: true });
    await resize.click();
    await waitForIdleFrame(canvas, { width: 720, height: 400 });
    const after = await readModelLevels(canvas);
    const resized = await inspectRendererFrame(page);
    const changed = after.filter((level, index) => level !== undefined && level !== before[index]);
    // A detail replacement may invalidate one frame per newly visible placement.
    expect(resized.frame).toBeGreaterThan(initial.frame);
    expect(resized.frame).toBeLessThanOrEqual(initial.frame + 1 + changed.length);
    await resize.click();
    await page.waitForTimeout(250);
    const unchanged = await inspectRendererFrame(page);
    expect(unchanged).toEqual({ ...resized, frame: resized.frame + 1 });
    expect(await canvas.getAttribute('data-arena-snapshot-revision')).toBe(revision);
    return unchanged;
}

roomBrowserTest.describe('untouched mobile preview', () => {
    roomBrowserTest.use({ hasTouch: true });
    for (const action of ['Fire', 'Jump', 'Move and sprint', 'Look and aim', 'Gyro']) {
        roomBrowserTest(`untouched preview wakes from real ${action} input`, async ({ page }) => {
            roomBrowserTest.skip(
                process.env.RALLAR_ARENA_FULL_STACK === '1',
                'Component integration uses the Vite source server.'
            );
            const fixture =
                new URL('../../../packages/tests/ar-eye-hunter-v1/arena-shot-browser-fixture.html', import.meta.url)
                    .pathname;
            await page.goto(`/@fs${fixture}`);
            await page.getByRole('button', { name: 'Open untouched preview', exact: true }).click();
            const canvas = page.getByLabel('AR Eye Hunter gameplay canvas');
            await waitForIdleFrame(canvas);
            if (action === 'Gyro') {
                await page.context().grantPermissions(['gyroscope', 'accelerometer', 'magnetometer']);
                await page.getByRole('button', { name: 'Tune', exact: true }).click();
                await page.getByRole('button', { name: 'Enable gyro fine-aim', exact: true }).click();
                await expect(page.getByRole('button', { name: 'Gyro fine-aim on' })).toBeVisible();
                expect((await inspectRendererFrame(page)).loops).toBe(0);
                await page.evaluate(() => {
                    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { beta: 0, gamma: 0 }));
                    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { beta: 1, gamma: 1 }));
                });
                await expect(canvas).toHaveAttribute('data-arena-gyro-enabled', 'true');
            }
            else if (action === 'Fire' || action === 'Jump') {
                const button = page.getByRole('button', { name: action, exact: true });
                await button.scrollIntoViewIfNeeded();
                if (action === 'Fire') {
                    await button.hover();
                    await page.mouse.down();
                    try {
                        await expect.poll(async () => Number(await canvas.getAttribute('data-arena-shot-sequence')))
                            .toBeGreaterThan(0);
                    }
                    finally {
                        await page.mouse.up();
                    }
                }
                else {
                    await button.click();
                }
            }
            else {
                await page.getByLabel(action, { exact: true }).click();
                await expect(canvas).toHaveAttribute('data-arena-input-mode', 'touch');
            }
            await expect.poll(async () => (await inspectRendererFrame(page)).loops).toBe(1);
            const active = await inspectRendererFrame(page);
            await expect.poll(async () => (await inspectRendererFrame(page)).frame).toBeGreaterThan(active.frame);
            await page.getByRole('button', { name: 'Unmount arena', exact: true }).click();
            await expect(canvas).toHaveCount(0);
            expect((await inspectRendererFrame(page)).loops).toBe(0);
        });
    }
});

roomBrowserTest(
    'untouched preview idles while Ops typing and resize preserve interactive solo and room entry',
    async ({ page }) => {
        roomBrowserTest.skip(
            process.env.RALLAR_ARENA_FULL_STACK === '1',
            'Component integration uses the Vite source server.'
        );
        const fixture =
            new URL('../../../packages/tests/ar-eye-hunter-v1/arena-shot-browser-fixture.html', import.meta.url)
                .pathname;
        await page.goto(`/@fs${fixture}`);
        await page.getByRole('button', { name: 'Open untouched preview', exact: true }).click();
        const canvas = page.getByLabel('AR Eye Hunter gameplay canvas');
        await expect(canvas).toHaveAttribute('data-arena-runtime-ready', 'true');
        await waitForIdleFrame(canvas);
        const initial = await inspectRendererFrame(page);
        await page.getByRole('textbox', { name: 'Ops note', exact: true }).pressSequentially('wasd');
        await page.waitForTimeout(250);
        expect(await inspectRendererFrame(page)).toEqual(initial);
        await assertIdleResize(page, initial);
        await clickArenaCanvas(canvas, { x: 320, y: 200 });
        await expect.poll(async () => Number(await canvas.getAttribute('data-arena-shot-sequence'))).toBeGreaterThan(0);
        await expect.poll(async () => (await inspectRendererFrame(page)).loops).toBe(1);
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'Join fixture room', exact: true }).click();
        await expect.poll(async () => (await inspectRendererFrame(page)).loops).toBe(1);
        await expect(canvas).toHaveAttribute('data-arena-runtime-ready', 'true');
        await page.getByRole('button', { name: 'Open untouched preview', exact: true }).click();
        await expect.poll(async () => (await inspectRendererFrame(page)).loops).toBe(0);
        await page.getByRole('button', { name: 'Toggle spectator', exact: true }).click();
        await expect.poll(async () => (await inspectRendererFrame(page)).loops).toBe(1);
        const watched = await inspectRendererFrame(page);
        await expect.poll(async () => (await inspectRendererFrame(page)).frame).toBeGreaterThan(watched.frame);
        await page.getByRole('button', { name: 'Unmount arena', exact: true }).click();
        await expect(canvas).toHaveCount(0);
        expect((await inspectRendererFrame(page)).loops).toBe(0);
    }
);

roomBrowserTest(
    'director canvas shots idle completed native games and resume without replacing graphics',
    async ({ page }) => {
        roomBrowserTest.skip(
            process.env.RALLAR_ARENA_FULL_STACK === '1',
            'Component integration uses the Vite source server.'
        );
        const fixturePath =
            new URL('../../../packages/tests/ar-eye-hunter-v1/arena-shot-browser-fixture.html', import.meta.url)
                .pathname;
        await page.goto(`/@fs${fixturePath}`);
        const canvas = page.getByLabel('AR Eye Hunter gameplay canvas');
        await expect(canvas).toHaveAttribute('data-arena-runtime-ready', 'true');
        await page.getByRole('button', { name: 'Enter native match', exact: true }).click();
        await expect(canvas).toHaveAttribute('data-arena-match-id', 'native-match-1');
        await inspectRendererFrame(page);
        const controls = page.getByTestId('native-controls');
        const readMoveZ = async () => {
            const message = await controls.innerText();
            return message ? JSON.parse(message).controls.moveZ : undefined;
        };
        // Hover makes the canvas focusable without firing a shot or locking the pointer.
        await canvas.hover();
        await canvas.focus();
        await page.keyboard.down('w');
        await expect.poll(readMoveZ).toBe(1);
        await page.getByRole('button', { name: 'Finish native match', exact: true }).click();
        // interaction: a terminal view submits its final frame, then owns no ongoing graphics loop.
        await expect(canvas).toHaveAttribute('data-arena-snapshot-revision', '40');
        await waitForIdleFrame(canvas);
        const terminal = await inspectRendererFrame(page);
        await page.getByRole('button', { name: 'Poll unchanged native match', exact: true }).click();
        await page.getByRole('button', { name: 'Poll unchanged native match', exact: true }).click();
        // The absence of frame submissions is the graphics lifecycle contract, across decoded poll objects.
        await page.waitForTimeout(250);
        expect(await inspectRendererFrame(page)).toEqual(terminal);
        const resized = await assertIdleResize(page, terminal);
        await page.getByRole('button', { name: 'Update terminal revision', exact: true }).click();
        await expect(canvas).toHaveAttribute('data-arena-snapshot-revision', '41');
        await expect.poll(async () => (await inspectRendererFrame(page)).frame).toBe(resized.frame + 1);
        await page.getByRole('button', { name: 'Show another terminal game', exact: true }).click();
        await expect(canvas).toHaveAttribute('data-arena-match-id', 'another-terminal-match');
        await expect.poll(async () => (await inspectRendererFrame(page)).loops).toBe(0);
        await page.getByRole('button', { name: 'Enter next native match', exact: true }).click();
        await expect(canvas).toHaveAttribute('data-arena-match-id', 'native-match-2');
        await expect.poll(async () => (await inspectRendererFrame(page)).loops).toBe(1);
        await expect.poll(readMoveZ).toBe(0);
        await page.keyboard.up('w');
        const resumed = await inspectRendererFrame(page);
        await expect.poll(async () => (await inspectRendererFrame(page)).frame).toBeGreaterThan(resumed.frame);
        await page.getByRole('button', { name: 'Return to casual play', exact: true }).click();
        await expect.poll(async () => (await inspectRendererFrame(page)).frame).toBeGreaterThan(resumed.frame + 1);
        await inspectRendererFrame(page);
        expect(JSON.parse(await page.getByTestId('renderer-inspection').innerText())).toMatchObject({
            sameEngine: true,
            originalEngineDisposed: false,
            originalSceneDisposed: false,
            originalFloorEffectDisposed: false,
            sameFloorEffect: true,
            scenes: 1,
            loops: 1
        });
    }
);

roomBrowserTest(
    'director canvas shot cancelled native rooms idle on mount while scheduled spectators remain live',
    async ({ page }) => {
        roomBrowserTest.skip(
            process.env.RALLAR_ARENA_FULL_STACK === '1',
            'Component integration uses the Vite source server.'
        );
        const fixturePath =
            new URL('../../../packages/tests/ar-eye-hunter-v1/arena-shot-browser-fixture.html', import.meta.url)
                .pathname;
        await page.goto(`/@fs${fixturePath}`);
        const canvas = page.getByLabel('AR Eye Hunter gameplay canvas');
        await expect(canvas).toHaveAttribute('data-arena-runtime-ready', 'true');
        await page.getByRole('button', { name: 'Enter native match', exact: true }).click();
        await page.getByRole('button', { name: 'Toggle spectator', exact: true }).click();
        const playing = await inspectRendererFrame(page);
        await expect.poll(async () => (await inspectRendererFrame(page)).frame).toBeGreaterThan(playing.frame);
        await page.getByRole('button', { name: 'Cancel native match without state', exact: true }).click();
        await expect.poll(async () => (await inspectRendererFrame(page)).loops).toBe(0);
        await page.getByRole('button', { name: 'Unmount arena', exact: true }).click();
        await expect(canvas).toHaveCount(0);
        await page.getByRole('button', { name: 'Poll unchanged native match', exact: true }).click();
        expect((await inspectRendererFrame(page)).loops).toBe(0);
        await page.getByRole('button', { name: 'Mount arena', exact: true }).click();
        await expect(canvas).toHaveAttribute('data-arena-runtime-ready', 'true');
        await waitForIdleFrame(canvas);
        const initial = await inspectRendererFrame(page);
        await page.getByRole('button', { name: 'Poll unchanged native match', exact: true }).click();
        await page.waitForTimeout(250);
        expect(await inspectRendererFrame(page)).toEqual(initial);
        await page.getByRole('button', { name: 'Schedule native match', exact: true }).click();
        await expect.poll(async () => (await inspectRendererFrame(page)).loops).toBe(1);
        await expect.poll(async () => (await inspectRendererFrame(page)).frame).toBeGreaterThan(initial.frame);
        await page.getByRole('button', { name: 'Unmount arena', exact: true }).click();
        await expect(canvas).toHaveCount(0);
        expect((await inspectRendererFrame(page)).loops).toBe(0);
    }
);
