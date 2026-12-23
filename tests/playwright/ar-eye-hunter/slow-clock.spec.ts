import { expect, type BrowserContext, type Page } from '@playwright/test';
import { appendFileSync } from 'node:fs';

import { installAnimationFrameGate } from '../../../packages/shared-test/install-animation-frame-gate.ts';
import { SOCKET_CLOCK_REPLY_PREFIX } from '../../../packages/shared/websocket/socket-clock.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { appointArenaDirector, signInRoomPlayer } from '../room-player-journey.ts';

interface Link {
    clockMs: number;
    allMs: number;
    lastReplyAtMs: number;
    readonly log: (text: string) => void;
}

const out = process.env.SLOW_CLOCK_OUT ?? '/dev/stdout';
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Delays only the clock's answers (clockMs), or every request and frame by a whole round trip (allMs). */
async function installLink(context: BrowserContext, link: Link): Promise<void> {
    await context.route(/\/api\//, async (route) => {
        const isTime = new URL(route.request().url()).pathname === '/api/time';
        const waitMs = link.allMs + (isTime ? link.clockMs : 0);
        if (waitMs > 0) {
            await sleep(waitMs);
        }
        await route.continue().catch(() => {});
    });
    await context.routeWebSocket(/\/api\/ws\//, (page) => {
        link.log('socket opened');
        const server = page.connectToServer();
        let upDueMs = 0;
        let downDueMs = 0;
        page.onMessage((message) => {
            upDueMs = Math.max(upDueMs, performance.now() + link.allMs / 2);
            setTimeout(() => server.send(message), upDueMs - performance.now());
        });
        server.onMessage((message) => {
            const isClock = typeof message === 'string' && message.startsWith(SOCKET_CLOCK_REPLY_PREFIX);
            if (isClock && link.clockMs > 0) {
                setTimeout(() => page.send(message), link.clockMs);
                return;
            }
            if (isClock) {
                link.lastReplyAtMs = performance.now();
            }
            downDueMs = Math.max(downDueMs, performance.now() + link.allMs / 2);
            setTimeout(() => page.send(message), downDueMs - performance.now());
        });
        page.onClose((code, reason) => {
            link.log(`socket closed by page ${code} ${reason}`);
            void server.close({ code: code === undefined || code === 1005 ? 1000 : code, reason });
        });
        server.onClose((code, reason) => {
            link.log(`socket closed by server ${code} ${reason}`);
            void page.close({ code, reason });
        });
    });
}

async function readView(page: Page): Promise<string> {
    return await page.evaluate(() => {
        const text = document.body.innerText;
        const dialog = document.querySelector('[role=alertdialog]')?.textContent ?? '';
        const parts = [
            document.querySelectorAll('.room-row.active').length > 0 ? 'in arena' : 'no arena',
            /(\d+) hunters? linked/.exec(text)?.[0] ?? 'no link count',
            /Rejoining arena\.\.\.|Reconnecting\.\.\./.exec(text)?.[0] ?? '',
            dialog ? `NOTICE: ${dialog}` : ''
        ];
        return parts.filter(Boolean).join(' | ');
    }).catch(() => 'unreadable');
}

async function watch(link: Link, bob: Page, alice: Page, forMs: number, seen: { bob: string; alice: string; }) {
    const untilMs = performance.now() + forMs;
    while (performance.now() < untilMs) {
        const [bobView, aliceView] = await Promise.all([readView(bob), readView(alice)]);
        if (bobView !== seen.bob) {
            link.log(`BOB sees: ${seen.bob = bobView}`);
        }
        if (aliceView !== seen.alice) {
            link.log(`alice sees: ${seen.alice = aliceView}`);
        }
        await sleep(500);
    }
}

function createLink(name: string): Link & { start(): void; } {
    let startedAtMs = performance.now();
    return {
        clockMs: 0,
        allMs: 0,
        lastReplyAtMs: 0,
        start: () => {
            startedAtMs = performance.now();
        },
        log: (text) =>
            appendFileSync(out, `${name}\t${((performance.now() - startedAtMs) / 1000).toFixed(1)}\t${text}\n`)
    };
}

/** Pages that do not draw, so a slow answer is the network's; `readStallMs` proves how free the page was. */
async function prepare(...pages: readonly Page[]): Promise<void> {
    for (const page of pages) {
        await page.addInitScript(installAnimationFrameGate);
        await page.addInitScript(() => {
            const state = { lastMs: performance.now(), worstMs: 0 };
            Object.assign(window, { slowClockStall: state });
            setInterval(() => {
                const nowMs = performance.now();
                state.worstMs = Math.max(state.worstMs, nowMs - state.lastMs - 50);
                state.lastMs = nowMs;
            }, 50);
        });
    }
}

async function draw(page: Page, change: 'pause' | 'resume'): Promise<void> {
    await page.evaluate((name) => window.dispatchEvent(new Event(`test-${name}-animation-frames`)), change);
}

async function takeStallMs(page: Page): Promise<number> {
    return await page.evaluate(() => {
        const state = (window as unknown as { slowClockStall: { worstMs: number; }; }).slowClockStall;
        const worstMs = state.worstMs;
        state.worstMs = 0;
        return Math.round(worstMs);
    });
}

async function startMatch(alice: Page, bob: Page): Promise<void> {
    await host(alice);
    await signInRoomPlayer(bob, 'bob', 'arena');
    await bob.getByRole('button', { name: 'Quick Join', exact: true }).click();
    await expect(bob.locator('.room-row.active')).toHaveCount(1);
    await appointArenaDirector(alice);
    await alice.getByRole('button', { name: '3m', exact: true }).click();
    await expect(bob.getByLabel('AR Eye Hunter gameplay canvas')).toHaveAttribute('data-arena-match-id', /^match:/);
    await draw(alice, 'pause');
    await draw(bob, 'pause');
}

/** The worst phase: the slowness begins 13 s after a reading, just before its renewal. */
async function waitForWorstPhase(link: Link): Promise<void> {
    const replyAtMs = link.lastReplyAtMs;
    while (link.lastReplyAtMs === replyAtMs) {
        await sleep(50);
    }
    await sleep(13_000);
}

async function host(alice: Page): Promise<void> {
    await signInRoomPlayer(alice, 'alice', 'arena');
    await alice.getByRole('button', { name: 'New Arena', exact: true }).click();
    await expect(alice.locator('.room-row.active')).toHaveCount(1);
}

const CLOCK = [
    ['clock-600-constant', 600, 120_000],
    ['clock-1000-constant', 1_000, 120_000],
    ['clock-3000-constant', 3_000, 120_000],
    ['clock-600-20s', 600, 20_000],
    ['clock-1000-20s', 1_000, 20_000],
    ['clock-3000-20s', 3_000, 20_000]
] as const;

for (const [name, delayMs, slowForMs] of CLOCK) {
    roomBrowserTest(name, async ({ page: alice, guest: bob }) => {
        const link = createLink(name);
        await installLink(bob.context(), link);
        await prepare(alice, bob);
        await startMatch(alice, bob);
        await waitForWorstPhase(link);
        await takeStallMs(bob);
        link.start();
        link.clockMs = delayMs;
        link.log(`clock answers now take ${delayMs} ms`);
        const seen = { bob: '', alice: '' };
        await watch(link, bob, alice, slowForMs, seen);
        link.log(`bob's page stalled at most ${await takeStallMs(bob)} ms while slow`);
        link.clockMs = 0;
        link.log('clock answers are fast again');
        await watch(link, bob, alice, slowForMs > 60_000 ? 45_000 : 60_000, seen);
        link.log(`bob's page stalled at most ${await takeStallMs(bob)} ms afterwards`);
        const button = bob.getByRole('button', { name: 'Reconnect this tab' });
        if (await button.isVisible()) {
            link.log('player clicks Reconnect this tab');
            await draw(bob, 'resume');
            await button.click();
            await draw(bob, 'pause');
            await watch(link, bob, alice, 20_000, seen);
        }
        link.log(`END bob: ${seen.bob}`);
    });
}

for (const roundTripMs of [300, 450, 600, 800]) {
    const name = `network-${roundTripMs}`;
    roomBrowserTest(name, async ({ page: alice, guest: bob }) => {
        const link = createLink(name);
        await installLink(bob.context(), link);
        await prepare(alice, bob);
        await host(alice);
        await draw(alice, 'pause');
        link.allMs = roundTripMs;
        link.start();
        link.log(`every request and frame takes ${roundTripMs} ms`);
        await signInRoomPlayer(bob, 'bob', 'arena');
        const seen = { bob: '', alice: '' };
        const join = bob.getByRole('button', { name: 'Quick Join', exact: true });
        const usable = await expect(join).toBeEnabled({ timeout: 45_000 }).then(() => true, () => false);
        if (usable) {
            link.log('connected; joins');
            await join.click();
        }
        else {
            link.log(
                `NOT connected after 45 s: ${
                    (await bob.locator('body').innerText()).replaceAll('\n', ' / ').slice(0, 700)
                }`
            );
        }
        await sleep(3_000);
        await draw(bob, 'pause');
        await takeStallMs(bob);
        await watch(link, bob, alice, 90_000, seen);
        link.log(`bob's page stalled at most ${await takeStallMs(bob)} ms`);
        link.log(
            `END bob: ${seen.bob}: ${
                (await bob.locator('body').innerText()).match(/Remote clock[^.]*\./)?.[0] ?? 'no clock message'
            }`
        );
        await bob.screenshot({ path: `${out}.${name}.png` });
    });
}

for (const [name, stallMs] of [['busy-400', 400], ['busy-1500', 1_500]] as const) {
    roomBrowserTest(name, async ({ page: alice, guest: bob }) => {
        const link = createLink(name);
        await installLink(bob.context(), link);
        await prepare(alice, bob);
        await startMatch(alice, bob);
        await waitForWorstPhase(link);
        await takeStallMs(bob);
        link.start();
        link.log(`the network stays fast; bob's page is busy ${stallMs} of every ${stallMs + 50} ms for 40 s`);
        await bob.evaluate((busyMs) => {
            const untilMs = performance.now() + 40_000;
            const burn = () => {
                const endMs = performance.now() + busyMs;
                while (performance.now() < endMs);
                if (performance.now() < untilMs) {
                    setTimeout(burn, 50);
                }
            };
            setTimeout(burn, 0);
        }, stallMs);
        const seen = { bob: '', alice: '' };
        await watch(link, bob, alice, 42_000, seen);
        link.log('the page is free again');
        await watch(link, bob, alice, 60_000, seen);
        link.log(`END bob: ${seen.bob}`);
    });
}
