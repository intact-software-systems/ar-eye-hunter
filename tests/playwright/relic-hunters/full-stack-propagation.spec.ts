import {
    expect,
    test,
    type BrowserContext,
    type Page
} from '@playwright/test';

import { RELIC_TYPES } from '../../../packages/relic-hunters/src/protocol.ts';

interface RuntimeHook {
    readonly roomId?: string;
    readonly diagnostics: {
        readonly phase: string;
        readonly lastSnapshotSource?: string;
        readonly roundTransitionCues: readonly string[];
        readonly lastAcceptedSnapshot?: {
            readonly source: string;
            readonly phase: string;
            readonly round: number;
            readonly updatedAtEpochMs: number;
            readonly eventCount: number;
            readonly submittedCount: number;
        };
    };
    readonly snapshot?: RuntimeSnapshot;
}

interface RuntimeSnapshot {
    readonly gameId: string;
    readonly roomId: string;
    readonly phase: string;
    readonly round: number;
    readonly updatedAtEpochMs: number;
    readonly playerIds: readonly string[];
    readonly activePlayerCount: number;
    readonly submittedPlayerIds: readonly string[];
    readonly eventIds: readonly string[];
    readonly eventCount: number;
}

interface ComparableSnapshot {
    readonly gameId: string;
    readonly roomId: string;
    readonly phase: string;
    readonly round: number;
    readonly playerIds: readonly string[];
    readonly activePlayerCount: number;
    readonly submittedPlayerIds: readonly string[];
    readonly eventIds: readonly string[];
}

interface HunterRegistration {
    readonly username: string;
    readonly displayName: string;
    readonly password: string;
}

interface ConvergedSnapshotExpectation {
    readonly phase: string;
    readonly round: number;
    readonly playerCount: number;
    readonly submittedCount: number;
    readonly minEventCount?: number;
}

interface RelicCommandHold {
    hold(): void;
    release(): void;
    heldCount(): number;
}

/** What a `relic.event.v1` WS frame states of its audience and its place on the round track. */
interface RoundTransitionFrame {
    readonly targets: { readonly recipientPeerIds: readonly string[]; };
    readonly ordering: {
        readonly orderingKey: string;
        readonly epoch: number;
        readonly seq: number;
        readonly priorSeqByRecipient: Readonly<Record<string, number>>;
    };
    readonly payload: { readonly typeId: string; };
}

const fullStackEnabled = process.env.RELIC_HUNTERS_FULL_STACK === '1' ||
    process.env.RELIC_HUNTERS_FULL_STACK === 'true';

/** One checkpoint interval (1 s, the browser default) and a margin. */
const CHECKPOINT_SETTLE_MS = 2_000;
const REPEAT_WINDOW_MS = 3_000;
const RALLAR_WS_PATH = /\/api\/ws\//;

test.describe('full-stack Relic Hunters two-client propagation', () => {
    test.skip(
        !fullStackEnabled,
        'Set RELIC_HUNTERS_FULL_STACK=1 and run apps/relic-hunters-v1/playwright.full-stack.config.ts against the paired Relic server.'
    );

    test('two browsers converge through join, start, submit, reset, and reload recovery', async ({ browser, request }) => {
        test.setTimeout(180_000);

        const configResponse = await request.get('/api/config');
        expect(configResponse.ok()).toBe(true);

        const suffix = `${Date.now()}-${crypto.randomUUID()}`;
        const contextA = await browser.newContext();
        const contextB = await browser.newContext();
        const pageA = await contextA.newPage();
        const pageB = await contextB.newPage();

        try {
            await enterLobbyWithTwoHunters(pageA, pageB, suffix);

            await expect(pageA.locator('.lobby-begin-btn')).toBeEnabled();
            await pageA.locator('.lobby-begin-btn').click();
            await expectConverged(pageA, pageB, {
                phase: 'planning',
                round: 1,
                playerCount: 2,
                submittedCount: 0
            });
            await expectRoundTransitionCues([pageA, pageB], ['1:round-started']);

            await pageA.getByRole('button', { name: 'Submit Plan' }).click();
            await expectConverged(pageA, pageB, {
                phase: 'planning',
                round: 1,
                playerCount: 2,
                submittedCount: 1
            });

            await pageB.getByRole('button', { name: 'Submit Plan' }).click();
            await expectConverged(pageA, pageB, {
                phase: 'planning',
                round: 2,
                playerCount: 2,
                submittedCount: 0,
                minEventCount: 3
            });
            await expectRoundTransitionCues([pageA, pageB], [
                '1:round-started',
                '1:round-resolved',
                '2:review-continued'
            ]);

            await pageB.reload();
            await expect(pageB.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
            await expectConverged(pageA, pageB, {
                phase: 'planning',
                round: 2,
                playerCount: 2,
                submittedCount: 0,
                minEventCount: 3
            });

            await pageA.getByRole('button', { name: 'Submit Plan' }).click();
            await pageB.getByRole('button', { name: 'Submit Plan' }).click();
            await expectConverged(pageA, pageB, {
                phase: 'planning',
                round: 3,
                playerCount: 2,
                submittedCount: 0,
                minEventCount: 5
            });
            await expectCuesResumedAfterReload(pageA, pageB);

            await pageA.getByRole('button', { name: 'Reset' }).click();
            await expectConverged(pageA, pageB, {
                phase: 'lobby',
                round: 1,
                playerCount: 0,
                submittedCount: 0
            });

            await pageA.getByRole('button', { name: /Join as/ }).click();
            await pageB.getByRole('button', { name: /Join as/ }).click();
            await expectConverged(pageA, pageB, {
                phase: 'lobby',
                round: 1,
                playerCount: 2,
                submittedCount: 0
            });

            const [runtimeA, runtimeB] = await Promise.all([
                readRuntime(pageA),
                readRuntime(pageB)
            ]);
            expect(runtimeA?.diagnostics.lastSnapshotSource).toBeTruthy();
            expect(runtimeB?.diagnostics.lastSnapshotSource).toBeTruthy();
        }
        finally {
            await Promise.all([
                contextA.close(),
                contextB.close()
            ]);
        }
    });

    // The command's WS frame never reaches the server, so only the page's checkpoint carries it across the reload.
    test('a start command held on its WS leg survives a reload inside its deadline and is applied once', async ({ browser }) => {
        test.setTimeout(180_000);

        const suffix = `${Date.now()}-${crypto.randomUUID()}`;
        const contextA = await browser.newContext();
        const contextB = await browser.newContext();
        const commandHold = await routeRelicCommandHold(contextA);
        const pageA = await contextA.newPage();
        const pageB = await contextB.newPage();

        try {
            await enterLobbyWithTwoHunters(pageA, pageB, suffix);
            const eventCount = (await readRuntime(pageA))?.snapshot?.eventCount ?? 0;

            commandHold.hold();
            await pageA.locator('.lobby-begin-btn').click();
            await expect.poll(() => commandHold.heldCount()).toBeGreaterThan(0);
            // An admission inside the last checkpoint interval is lost with its page, so the reload waits one out.
            await pageA.waitForTimeout(CHECKPOINT_SETTLE_MS);
            expect((await readRuntime(pageB))?.snapshot?.phase).toBe('lobby');
            commandHold.release();
            await pageA.reload();

            await expectConverged(pageA, pageB, {
                phase: 'planning',
                round: 1,
                playerCount: 2,
                submittedCount: 0,
                minEventCount: eventCount + 1
            });
            await waitForRuntime(pageA, (runtime) => runtime.diagnostics.phase === 'ready');
            // A second application would append a second start event; give a repeat time to land before counting.
            await pageA.waitForTimeout(REPEAT_WINDOW_MS);
            const [runtimeA, runtimeB] = await Promise.all([readRuntime(pageA), readRuntime(pageB)]);
            expect(runtimeA?.snapshot?.eventCount).toBe(eventCount + 1);
            expect(runtimeB?.snapshot?.eventCount).toBe(eventCount + 1);
        }
        finally {
            await Promise.all([
                contextA.close(),
                contextB.close()
            ]);
        }
    });

    // A member who enters the room during round 1 was never sent its start, so the server states that on the wire.
    test('a member who enters during a round is sent its resolution as their first ordered transition, with no prior', async ({ browser }) => {
        test.setTimeout(180_000);

        const suffix = `${Date.now()}-${crypto.randomUUID()}`;
        const contextA = await browser.newContext();
        const contextB = await browser.newContext();
        const contextJoiner = await browser.newContext();
        const pageA = await contextA.newPage();
        const pageB = await contextB.newPage();
        const joiner = await contextJoiner.newPage();
        const transitionFrames = observeRoundTransitionFrames(joiner);

        try {
            await enterLobbyWithTwoHunters(pageA, pageB, suffix);
            await pageA.locator('.lobby-begin-btn').click();
            const started = await expectConverged(pageA, pageB, {
                phase: 'planning',
                round: 1,
                playerCount: 2,
                submittedCount: 0
            });
            await expectRoundTransitionCues([pageA, pageB], ['1:round-started']);

            await registerHunter(joiner, {
                username: `carol-${suffix}`,
                displayName: 'Carol',
                password: `carol-pass-${suffix}`
            });
            await enterRoomFromDirectory(joiner, started.roomId);
            await waitForRuntime(joiner, (runtime) => runtime.snapshot?.phase === 'planning');

            await pageA.getByRole('button', { name: 'Submit Plan' }).click();
            await pageB.getByRole('button', { name: 'Submit Plan' }).click();
            await expectConverged(pageA, joiner, {
                phase: 'planning',
                round: 2,
                playerCount: 2,
                submittedCount: 0,
                minEventCount: 3
            });
            await expectRoundTransitionCues([pageA, pageB], [
                '1:round-started',
                '1:round-resolved',
                '2:review-continued'
            ]);
            await expectRoundTransitionCues([joiner], ['1:round-resolved', '2:review-continued']);

            // A send that asks a receipt may arrive twice, so each frame is found by its place on the track.
            const entry = transitionFrames.find(({ ordering }) => ordering.epoch === 1);
            const next = transitionFrames.find(({ ordering }) => ordering.epoch === 2);
            const roundTrack = expect.stringContaining(`${started.gameId}:`);
            // In a casual game a player's id is their session id, so the one prior names a session that is no player.
            const [joinerSessionId, ...others] = Object.keys(entry?.ordering.priorSeqByRecipient ?? {});
            expect(others).toEqual([]);
            expect(started.playerIds).not.toContain(joinerSessionId);
            expect(entry?.targets.recipientPeerIds).toContain(joinerSessionId);
            expect(entry?.ordering).toEqual({
                orderingKey: roundTrack,
                epoch: 1,
                seq: 2,
                priorSeqByRecipient: { [String(joinerSessionId)]: 0 }
            });
            expect(next?.ordering).toEqual({ orderingKey: roundTrack, epoch: 2, seq: 1, priorSeqByRecipient: {} });
        }
        finally {
            await Promise.all([
                contextA.close(),
                contextB.close(),
                contextJoiner.close()
            ]);
        }
    });
});

/**
 * Once a socket has held a Relic command, it never forwards another command. Release allows replacement sockets
 * to forward commands, forcing reload recovery through the new page rather than an old-socket retry.
 */
async function routeRelicCommandHold(context: BrowserContext): Promise<RelicCommandHold> {
    let holding = false;
    let held = 0;
    await context.routeWebSocket(RALLAR_WS_PATH, (socket) => {
        const server = socket.connectToServer();
        let hasHeldCommand = false;
        socket.onMessage((message) => {
            if ((holding || hasHeldCommand) && String(message).includes(RELIC_TYPES.command)) {
                hasHeldCommand = true;
                held += 1;
                return;
            }
            server.send(message);
        });
    });
    return {
        hold: () => {
            holding = true;
        },
        release: () => {
            holding = false;
        },
        heldCount: () => held
    };
}

/** Every round transition the server sent this page, in arrival order, as its WS frames stated it. */
function observeRoundTransitionFrames(page: Page): RoundTransitionFrame[] {
    const frames: RoundTransitionFrame[] = [];
    page.on('websocket', (socket) => {
        socket.on('framereceived', ({ payload }) => {
            if (typeof payload !== 'string' || !payload.includes(RELIC_TYPES.event)) {
                return;
            }
            const frame = JSON.parse(payload) as Partial<RoundTransitionFrame>;
            if (frame.payload?.typeId === RELIC_TYPES.event) {
                frames.push(frame as RoundTransitionFrame);
            }
        });
    });
    return frames;
}

/** Two hunters register, Alice opens a room, both join it, and both pages agree on the lobby. */
async function enterLobbyWithTwoHunters(pageA: Page, pageB: Page, suffix: string): Promise<void> {
    await registerHunter(pageA, {
        username: `alice-${suffix}`,
        displayName: 'Alice',
        password: `alice-pass-${suffix}`
    });
    await registerHunter(pageB, {
        username: `bob-${suffix}`,
        displayName: 'Bob',
        password: `bob-pass-${suffix}`
    });

    await pageA.getByRole('button', { name: 'New Room' }).click();
    await expect(pageA.getByRole('button', { name: /Join as/ })).toBeVisible();
    const roomId = await waitForRoomId(pageA);

    await enterRoomFromDirectory(pageB, roomId);

    await pageA.getByRole('button', { name: /Join as/ }).click();
    await expectConverged(pageA, pageB, {
        phase: 'lobby',
        round: 1,
        playerCount: 1,
        submittedCount: 0
    });

    await pageB.getByRole('button', { name: /Join as/ }).click();
    await expectConverged(pageA, pageB, {
        phase: 'lobby',
        round: 1,
        playerCount: 2,
        submittedCount: 0
    });
}

/** The hunter finds the room in the directory and enters it, without joining the expedition. */
async function enterRoomFromDirectory(page: Page, roomId: string): Promise<void> {
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    const roomButton = page.locator(`button.room-row[data-room-id="${roomId}"]`);
    await expect(roomButton).toBeVisible();
    await roomButton.click();
    await waitForRuntime(page, (runtime) => runtime.roomId === roomId);
}

async function registerHunter(
    page: Page,
    input: HunterRegistration
): Promise<void> {
    await page.goto('/');
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel('Username').fill(input.username);
    await page.getByLabel('Display name').fill(input.displayName);
    await page.getByLabel('Password').fill(input.password);
    await page.getByRole('button', { name: 'Create Hunter' }).click();
    await expect(page.getByRole('button', { name: 'New Room' })).toBeVisible();
}

async function waitForRoomId(page: Page): Promise<string> {
    await expect.poll(async () => {
        const runtime = await readRuntime(page);
        return runtime?.roomId;
    }, {
        timeout: 30_000
    }).toBeTruthy();

    const runtime = await readRuntime(page);
    if (!runtime?.roomId) {
        throw new Error('Relic Hunters runtime did not expose a room id.');
    }

    return runtime.roomId;
}

async function expectConverged(
    pageA: Page,
    pageB: Page,
    expected: ConvergedSnapshotExpectation
): Promise<ComparableSnapshot> {
    let lastA: RuntimeHook | undefined;
    let lastB: RuntimeHook | undefined;

    await expect.poll(async () => {
        [lastA, lastB] = await Promise.all([
            readRuntime(pageA),
            readRuntime(pageB)
        ]);
        if (!lastA?.snapshot || !lastB?.snapshot) {
            return undefined;
        }

        const left = toComparableSnapshot(lastA.snapshot);
        const right = toComparableSnapshot(lastB.snapshot);
        if (JSON.stringify(left) !== JSON.stringify(right)) {
            return undefined;
        }

        if (
            left.phase !== expected.phase ||
            left.round !== expected.round ||
            left.playerIds.length !== expected.playerCount ||
            left.activePlayerCount !== expected.playerCount ||
            left.submittedPlayerIds.length !== expected.submittedCount ||
            left.eventIds.length < (expected.minEventCount ?? 0)
        ) {
            return undefined;
        }

        return left;
    }, {
        timeout: 45_000
    }).toBeTruthy();

    if (!lastA?.snapshot || !lastB?.snapshot) {
        throw new Error('Relic Hunters clients did not expose comparable snapshots.');
    }

    expect(lastA.diagnostics.lastAcceptedSnapshot).toBeTruthy();
    expect(lastB.diagnostics.lastAcceptedSnapshot).toBeTruthy();
    return toComparableSnapshot(lastA.snapshot);
}

/** Each page cued exactly these round transitions, in this order. */
async function expectRoundTransitionCues(pages: readonly Page[], expected: readonly string[]): Promise<void> {
    for (const page of pages) {
        await expect.poll(async () => (await readRuntime(page))?.diagnostics.roundTransitionCues ?? [], {
            timeout: 30_000
        }).toEqual(expected);
    }
}

/**
 * The page that stayed cued round 2 out and round 3 in. The reloaded page cues round 3 at the latest: what it cued of
 * round 2 depends on the server repairing that track for it, and whatever it cued is in the track order.
 */
async function expectCuesResumedAfterReload(stayed: Page, reloaded: Page): Promise<void> {
    const roundTwoAndThree = ['2:review-continued', '2:round-resolved', '3:review-continued'];
    await expect.poll(async () => (await readRuntime(stayed))?.diagnostics.roundTransitionCues ?? [], {
        timeout: 30_000
    }).toEqual(['1:round-started', '1:round-resolved', ...roundTwoAndThree]);
    await expect.poll(async () => (await readRuntime(reloaded))?.diagnostics.roundTransitionCues.at(-1), {
        timeout: 30_000
    }).toBe('3:review-continued');
    const reloadedCues = (await readRuntime(reloaded))?.diagnostics.roundTransitionCues ?? [];
    expect(roundTwoAndThree.filter((cue) => reloadedCues.includes(cue))).toEqual(reloadedCues);
}

async function waitForRuntime(
    page: Page,
    predicate: (runtime: RuntimeHook) => boolean
): Promise<void> {
    await expect.poll(async () => {
        const runtime = await readRuntime(page);
        return runtime ? predicate(runtime) : false;
    }, {
        timeout: 30_000
    }).toBe(true);
}

async function readRuntime(page: Page): Promise<RuntimeHook | undefined> {
    return await page.evaluate(() =>
        (window as Window & { __relicHuntersRuntime?: RuntimeHook; }).__relicHuntersRuntime
    );
}

function toComparableSnapshot(snapshot: RuntimeSnapshot): ComparableSnapshot {
    return {
        gameId: snapshot.gameId,
        roomId: snapshot.roomId,
        phase: snapshot.phase,
        round: snapshot.round,
        playerIds: [...snapshot.playerIds],
        activePlayerCount: snapshot.activePlayerCount,
        submittedPlayerIds: [...snapshot.submittedPlayerIds],
        eventIds: [...snapshot.eventIds]
    };
}
