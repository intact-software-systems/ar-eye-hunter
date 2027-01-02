import { type Browser, expect, type Page, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { SOCKET_CLOCK_REPLY_PREFIX, socketClockRequest } from '../../../packages/shared/websocket/socket-clock.ts';

import { decodeTownMatchSnapshot } from '../../../apps/grumpy-town/src/match/agreement/match-snapshot.ts';
import { decodeMatchWire, startTownMatch } from './match-browser.ts';
import { keepMatchOnWebSocket } from './match-rtc-browser.ts';

/**
 * From the network's return to being in the round again. Software rendering measured 4.5 to 6.1 s, and up to 8.7 s on a
 * slower machine before the match outlived the outage, which adds the drawing of its town.
 */
const RETURN_LIMIT_MS = 12_000;
/**
 * A page pauses 4.5 s after the last confirmation it heard, which its unit test pins. How soon a loaded machine draws
 * that is promised nowhere, so this only has to end before a new host resumes play, at the earliest 10 s after the cut.
 */
const PAUSE_LIMIT_MS = 10_000;
/** A round pauses for up to 7.8 s after a player's return, so play that goes on can stand still for a while. */
const PLAY_LIMIT_MS = 20_000;

test('two survivors replace a silently unreachable host and fence its return', ({ browser }) =>
    restoreHost(browser, false));

test('a player rejoins the same round after a total outage retires its clock', ({ browser }) =>
    restoreHost(browser, true));

async function readTick(page: Page): Promise<number> {
    return Number(await page.locator('#online-game').getAttribute('data-tick'));
}

/** The results title each time the page shows results from now on, also when they are gone before the test looks. */
async function recordShownResults(page: Page): Promise<readonly string[]> {
    const shown: string[] = [];
    await page.exposeFunction('recordShownResults', (title: string) => {
        shown.push(title);
    });
    await page.locator('#round-results').evaluate((results: HTMLElement) => {
        const recordShownResults: (title: string) => void = Reflect.get(window, 'recordShownResults');
        let visible = false;
        const record = () => {
            if (!results.hidden && !visible) {
                recordShownResults(results.querySelector('#round-result-title')?.textContent ?? '');
            }
            visible = !results.hidden;
        };
        new MutationObserver(record).observe(results, { attributeFilter: ['hidden'] });
        record();
    });
    return shown;
}

async function restoreHost(browser: Browser, fullOutage: boolean): Promise<void> {
    test.setTimeout(150_000);
    const contexts = await Promise.all([browser.newContext(), browser.newContext(), browser.newContext()]);
    await Promise.all(contexts.map(keepMatchOnWebSocket));
    const pages = await Promise.all(contexts.map((context) => context.newPage()));
    const [alice, bob, carol] = pages;
    const epochs: number[] = [];
    const graceByProposal = new Map<string, number>();
    let offline = false;
    let discarded = 0;
    let closes = 0;
    let connections = 0;
    let hostEpoch = 0;
    let resultsShown: readonly (readonly string[])[] = [];
    let pauseElapsedMs = 0;
    let recoveryElapsedMs = 0;
    await contexts[0].routeWebSocket(/\/api\/ws\//, (socket) => {
        const server = socket.connectToServer();
        socket.onMessage((message) => {
            // Clock retirement intentionally closes the socket. Exercise room lease loss on a live socket.
            if (offline && (fullOutage || !(typeof message === 'string' && message.startsWith(socketClockRequest(''))))) {
                discarded += 1;
            }
            else {
                server.send(message);
            }
        });
        server.onMessage((message) => {
            if (!offline || (!fullOutage && typeof message === 'string' && message.startsWith(SOCKET_CLOCK_REPLY_PREFIX))) {
                socket.send(message);
            }
        });
    });
    await contexts[0].route('**/api/**', (route) => offline ? route.abort() : route.continue());
    alice.on('websocket', (socket) => {
        if (!/\/api\/ws\//.test(socket.url())) return;
        connections += 1;
        socket.on('close', () => closes += 1);
        socket.on('framesent', ({ payload }) => {
            const frame = decodeMatchWire(payload);
            if (frame?.action.kind === 'proposal' && !offline) {
                hostEpoch = frame.epoch;
            }
        });
    });
    for (const survivor of [bob, carol]) {
        survivor.on('websocket', (socket) =>
            socket.on('framesent', ({ payload }) => {
                const frame = decodeMatchWire(payload);
                if (frame?.action.kind !== 'proposal') {
                    return;
                }
                if (!epochs.includes(frame.epoch)) {
                    epochs.push(frame.epoch);
                }
                if (offline && frame.epoch > hostEpoch) {
                    const match = decodeTownMatchSnapshot(frame.action.snapshot).right;
                    const away = match?.seats.find((seat) => seat.status === 'away');
                    if (away) {
                        graceByProposal.set(frame.action.digest, away.expiresAtEpochMs);
                    }
                }
            }));
    }
    try {
        await startTownMatch(pages);
        await expect(bob.getByRole('button', { name: 'Extend by 1 minute' })).toBeHidden();
        await alice.getByRole('button', { name: 'Extend by 1 minute' }).click();
        for (const page of pages) {
            await expect.poll(async () => parseInt(await page.locator('#round-clock').innerText())).toBeGreaterThan(
                220
            );
        }
        const matchId = await alice.locator('#online-game').getAttribute('data-match-id');
        const score = await bob.locator('#round-score').textContent();
        const originalEpoch = hostEpoch;
        expect(originalEpoch).toBeGreaterThan(0);
        resultsShown = await Promise.all([bob, carol].map(recordShownResults));
        const partitionedAt = Date.now();
        offline = true;
        await expect.poll(() => discarded).toBeGreaterThan(0);
        await expect(bob.locator('#round-status')).toContainText('Waiting for confirmed match state', {
            timeout: PAUSE_LIMIT_MS
        });
        pauseElapsedMs = Date.now() - partitionedAt;
        const confirmedTick = Number(await bob.locator('#online-game').getAttribute('data-tick'));
        await expect.poll(() => epochs.some((epoch) => epoch > originalEpoch), { timeout: 17000 }).toBe(true);
        for (const survivor of [bob, carol]) {
            await expect(survivor.locator('#round-status')).toContainText('Dash to make trouble', {
                timeout: PLAY_LIMIT_MS
            });
            await expect(survivor.locator('#online-game')).toHaveAttribute('data-match-id', matchId!);
            await expect(survivor.locator('#round-score')).toHaveText(score!);
            await expect.poll(() => readTick(survivor), { timeout: PLAY_LIMIT_MS }).toBeGreaterThan(confirmedTick);
        }
        recoveryElapsedMs = Date.now() - partitionedAt;
        console.log(`paused after ${pauseElapsedMs} ms, played on after ${recoveryElapsedMs} ms`);
        const director = await bob.locator('#online-game').getAttribute('data-director') === 'true' ? bob : carol;
        for (const survivor of [bob, carol]) {
            const remaining = parseInt(await survivor.locator('#round-clock').innerText());
            expect(remaining).toBeGreaterThan(210);
            expect(remaining).toBeLessThanOrEqual(240);
        }
        await director.getByRole('button', { name: 'Extend by 1 minute' }).click();
        for (const survivor of [bob, carol]) {
            await expect.poll(async () => parseInt(await survivor.locator('#round-clock').innerText())).toBeGreaterThan(
                270
            );
        }
        // The game interrupts a round nobody confirmed for 30 s (D1360); how long the new host took is only recorded (D1294).
        expect(resultsShown).toEqual([[], []]);
        if (!fullOutage) {
            expect(closes).toBe(0);
            await expect(alice.locator('#round-status')).toContainText('Waiting for confirmed match state');
        }
        await expect.poll(() => graceByProposal.size).toBeGreaterThan(1);
        const deadlines = [...new Set(graceByProposal.values())];
        expect(deadlines).toHaveLength(1);
        expect(deadlines[0]).toBeGreaterThanOrEqual(partitionedAt + 10_000);
        if (fullOutage) await expect.poll(() => closes, { timeout: 40_000 }).toBeGreaterThan(0);
        const ticksAtReturn = await Promise.all([bob, carol].map(readTick));
        const returnedAt = Date.now();
        offline = false;
        await expect(alice.locator('#online-game')).toHaveAttribute('data-director', 'false', { timeout: 15000 });
        await expect(alice.locator('#online-game')).toHaveAttribute('data-seat', fullOutage ? /^(active|observer)$/ : 'active');
        await expect(alice.locator('#online-game')).toHaveAttribute('data-match-id', matchId!);
        if (fullOutage) {
            // Her match outlives the lost connection, so it names the new host before it hears one.
            await expect(alice.locator('#round-results')).toBeHidden({ timeout: RETURN_LIMIT_MS });
            expect(Date.now() - returnedAt).toBeLessThan(RETURN_LIMIT_MS);
        }
        // The survivors' round goes on: a returned player who hears no host would hold up every checkpoint.
        for (const [index, survivor] of [bob, carol].entries()) {
            await expect.poll(() => readTick(survivor), { timeout: PLAY_LIMIT_MS }).toBeGreaterThan(ticksAtReturn[index] + 200);
        }
        for (const page of pages) {
            await expect(page.locator('#round-results')).toBeHidden();
            const observer = await page.locator('#online-game').getAttribute('data-seat') === 'observer';
            await expect(page.locator('#round-status')).toContainText(observer ? 'Watching until the next round' : 'Dash to make trouble');
        }
        await expect.poll(async () =>
            (await Promise.all(pages.map((page) => page.locator('#online-game').getAttribute('data-director'))))
                .filter((value) => value === 'true').length
        ).toBe(1);
        const before = Number(await bob.locator('#online-game').getAttribute('data-x'));
        await bob.keyboard.down('KeyD');
        await expect.poll(async () => Number(await bob.locator('#online-game').getAttribute('data-x')))
            .toBeGreaterThan(before + 1);
        await bob.keyboard.up('KeyD');
        const tick = await alice.locator('#online-game').getAttribute('data-tick');
        await expect.poll(() => alice.locator('#online-game').getAttribute('data-tick'), { timeout: PLAY_LIMIT_MS }).not.toBe(
            tick
        );
        if (fullOutage) {
            expect(connections).toBeGreaterThan(1);
            if (await alice.locator('#online-game').getAttribute('data-seat') === 'observer') return;
        }
        const returnedX = Number(await alice.locator('#online-game').getAttribute('data-x'));
        await alice.keyboard.down('KeyA');
        await expect.poll(async () => Number(await alice.locator('#online-game').getAttribute('data-x')))
            .toBeLessThan(returnedX - 1);
        await alice.keyboard.up('KeyA');
        if (!fullOutage) expect(closes).toBe(0);
    }
    finally {
        try {
            const views = await Promise.all(pages.map((page) =>
                page.evaluate(() => {
                    const game = document.querySelector('#online-game');
                    return {
                        phase: game?.getAttribute('data-phase') ?? null,
                        director: game?.getAttribute('data-director') ?? null,
                        tick: game?.getAttribute('data-tick') ?? null,
                        seat: game?.getAttribute('data-seat') ?? null,
                        status: document.querySelector('#round-status')?.textContent,
                        results: document.querySelector('#round-winners')?.textContent
                    };
                })
            ));
            const path = test.info().outputPath('silent-host-loss.json');
            await writeFile(
                path,
                JSON.stringify({ discarded, closes, epochs, pauseElapsedMs, recoveryElapsedMs, resultsShown, views })
            );
            await test.info().attach('silent-host-loss', { path, contentType: 'application/json' });
        }
        finally {
            offline = false;
            await Promise.allSettled(contexts.map((context) => context.close()));
        }
    }
}
