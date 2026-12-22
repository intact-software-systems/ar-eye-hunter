import { expect, test, type Locator, type Page } from '@playwright/test';

import { installAnimationFrameGate } from '../../../packages/shared-test/install-animation-frame-gate.ts';

import { installLiveRtcFault } from '../dropworks/live-rtc-trial.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import {
    findConfirmingSessions,
    readFirstDirectorSend,
    RECEIPT_FRAME_MARK
} from './director-message-receipt.ts';
import {
    observeDirectorPoseFrames,
    type DirectorFramePose,
    type DirectorPoseFrameArrival
} from './director-pose-frames.ts';
import { DirectorShotArrivals, type DirectorShotArrival } from './director-shot-arrivals.ts';
import { enterDirectedArena } from './enter-directed-arena.ts';
import { getArenaDiagnosticsValue } from './get-arena-diagnostics-value.ts';
import { MarkedPageFrames } from './marked-page-frames.ts';

/**
 * How long a shot the test gave up on may still reach the guest's count: a shot lives 5 s, and the page needs a moment
 * to show it. A retry waits that long, so the count it starts from is settled.
 */
const SHOT_SETTLED_MS = 6_000;

/** The life the late shot must have left when it is handed over: time for one more shot to be fired and shown. */
const LATE_SHOT_MARGIN_MS = 1_000;

/** How often a round looks for a shot: the late one lives 5 s, so slow looking would use up its life. */
const SHOWN_SHOT_POLL_MS = 100;

/** How long the guest's page may take to draw a count it already holds. */
const COUNT_DRAWN_MS = 1_000;

/** A page drops a player 10 s after the last new pose, looking every 2 s; the rest is room for a stalled page. */
const POSE_FORGOTTEN_MS = 14_000;

const DIRECTOR_SNAPSHOT_MARK = 'room.ar-eye-hunter.director.snapshot.v1';

/** The arena's snapshots: the director topic's, and those on the game's own RTC lane. */
const SNAPSHOT_FRAME_MARKS: readonly string[] = [DIRECTOR_SNAPSHOT_MARK, '"kind":"snapshot"'];

const MATCH_START_MARK = 'director-match-started';

/** The reason the Diagnostics drawer's "Request sync" states in its request. */
const DRAWER_SYNC_MARK = 'diagnostics-drawer';

/** A director sends its last changed snapshot within 1 s and answers a request within 250 ms; past this it owes none. */
const SNAPSHOTS_SETTLED_MS = 3_000;

/** One player's shots, and where the other player's page counts the ones it is shown. */
interface ShotExchange {
    readonly director: Page;
    readonly arrivals: DirectorShotArrivals;
    readonly shownShots: Locator;
}

test('manual director appointment shows capability transport evidence', async ({ page }, testInfo) => {
    test.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture on port 8080.');
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    await expect(page.getByRole('main')).toBeVisible();
    const operations = page.getByRole('region', { name: 'Arena operations' });
    const openOperations = page.getByRole('button', { name: 'Ops', exact: true });
    if (await openOperations.isVisible()) {
        await openOperations.click();
    }
    await operations.getByLabel('Username', { exact: true }).fill('alice');
    await operations.getByLabel('Password', { exact: true }).fill('secret');
    await operations.getByRole('button', { name: 'Enter Arena', exact: true }).click();
    const createArena = operations.getByRole('button', { name: 'New Arena', exact: true });
    await expect(createArena).toBeVisible();
    await createArena.click();
    await expect(operations.getByRole('region', { name: 'Shared room entry' })).toContainText('Entered ');
    const closeOperations = page.getByRole('button', { name: 'Close Ops', exact: true });
    if (await closeOperations.isVisible()) {
        await closeOperations.click();
    }
    await page.getByRole('button', { name: 'Diag', exact: true }).click();
    const diagnostics = page.getByRole('complementary', { name: 'Arena diagnostics' });
    const retryResponse = page.waitForResponse((response) =>
        response.request().method() === 'POST' && response.url().includes('/director/appoint/requests/')
    );
    await diagnostics.getByRole('button', { name: 'Retry appoint', exact: true }).click();
    expect((await retryResponse).status()).toBe(200);
    const attempt = diagnostics.locator('.diagnostics-row').filter({ has: page.getByText('Attempt', { exact: true }) });
    await expect(attempt).toContainText('manual succeeded');
    const delivery = diagnostics.locator('.diagnostics-row').filter({
        has: page.getByText('Capability delivery', { exact: true })
    });
    await expect(delivery).toContainText('transport accepted (hop)');
    await page.screenshot({ path: testInfo.outputPath('capability-delivery.png'), fullPage: true });
    await diagnostics.getByText('JSON', { exact: true }).click();
    expect(JSON.parse(await diagnostics.locator('pre').innerText())).toMatchObject({
        directorAttempt: {
            source: 'manual',
            status: 'succeeded',
            capabilityDelivery: { state: 'confirmed', evidence: 'transport-accepted' }
        },
        transport: { ws: { readyState: 'open' } }
    });
    expect(errors).toEqual([]);
    await diagnostics.getByText('JSON', { exact: true }).click();
});

test('copies the displayed diagnostics JSON and resets the copy state when reopened', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await page.getByRole('button', { name: 'Diag', exact: true }).click();
    const diagnostics = page.getByRole('complementary', { name: 'Arena diagnostics' });
    await diagnostics.getByText('JSON', { exact: true }).click();
    const displayed = await diagnostics.locator('pre').innerText();
    await diagnostics.getByRole('button', { name: 'Copy JSON', exact: true }).click();
    await expect(diagnostics.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(JSON.parse(copied)).toEqual(JSON.parse(displayed));
    await diagnostics.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Diag', exact: true }).click();
    await diagnostics.getByText('JSON', { exact: true }).click();
    await expect(diagnostics.getByRole('button', { name: 'Copy JSON', exact: true })).toBeVisible();
});

roomBrowserTest(
    'a guest is shown the director\'s shots over RTC and then the WebSocket, but not one that a newer shot overtook',
    async ({ page: alice, guest: bob }) => {
        // Longer than the limits of the arena's entry and of every phase together, so a slow run ends on a named one.
        roomBrowserTest.setTimeout(480_000);
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture.');
        await alice.addInitScript(installLiveRtcFault, false);
        const arrivals = await DirectorShotArrivals.observe(bob);
        await enterDirectedArena(alice, bob);
        await bob.getByRole('button', { name: 'Diag', exact: true }).click();
        // The guest drops a director's output until it has accepted that director.
        await expect(getArenaDiagnosticsValue(bob, 'Fresh')).toHaveText('yes');
        const shownShots = getArenaDiagnosticsValue(bob, 'Shots');
        const exchange: ShotExchange = { director: alice, arrivals, shownShots };

        await fireUntilShownOver(exchange, 'rtc');
        const shown = await handOverShotBetweenNewerOnes(exchange);
        await expect(shownShots, 'the guest is not shown the shot a newer one overtook').toHaveText(String(shown));

        await alice.evaluate(() => window.__dropworksLiveRtcFault.block());
        await fireUntilShownOver(exchange, 'ws');
        await fireUntilShownOver(exchange, 'ws');

        const stamps = (await arrivals.read()).toSorted((left, right) => left.shotSeq - right.shotSeq)
            .map(({ edgeOrder }) => edgeOrder);
        expect([...new Set(stamps.map((stamp) => stamp?.stream))], 'the shots of both carriers state one stream')
            .toEqual([expect.any(String)]);
        const positions = stamps.map((stamp) => stamp?.position ?? Number.NaN);
        expect(positions, 'the shots state rising positions in the order they were fired')
            .toEqual([...new Set(positions)].toSorted((left, right) => left - right));
    }
);

roomBrowserTest(
    'a guest without RTC to the director is kept shown the director\'s player by live pose frames alone',
    async ({ page: alice, guest: bob }, testInfo) => {
        roomBrowserTest.setTimeout(300_000);
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture.');
        // A player also sends its pose to each peer on a raw RTC lane, which has no WebSocket fallback. With that lane
        // down from the start, only the director's pose frame can bring alice's player to bob's page.
        await alice.addInitScript(installLiveRtcFault, true);
        const poseFrames = observeDirectorPoseFrames(bob);
        await enterDirectedArena(alice, bob);
        const shownDirector = bob.locator('.peer-chip').filter({ has: bob.getByText('alice', { exact: true }) });
        await expect(shownDirector, 'the guest is shown the director\'s player').toBeVisible({ timeout: 60_000 });

        const stoodAt = readNewestPose(poseFrames, 'alice').position;
        await alice.mouse.click(400, 200);
        await alice.evaluate(() => document.exitPointerLock());
        await alice.keyboard.down('KeyW');
        await bob.waitForTimeout(POSE_FORGOTTEN_MS);
        await expect(
            shownDirector,
            'the guest is shown the director\'s player after longer than a page remembers one without new poses'
        ).toBeVisible();
        await expect(async () => {
            const { position, vitals } = readNewestPose(poseFrames, 'alice');
            expect(Math.hypot(position[0] - stoodAt[0], position[2] - stoodAt[2]), 'the pose frames follow the walk')
                .toBeGreaterThan(1);
            await expect(shownDirector, 'the guest is shown the health the newest pose frame states')
                .toContainText(`${Math.ceil(vitals.health)} hp`, { timeout: 1_000 });
        }).toPass({ timeout: 30_000 });

        const longestGapMs = computeLongestGapMs(poseFrames.map(({ atEpochMs }) => atEpochMs));
        testInfo.annotations.push({ type: 'longest-pose-frame-gap-ms', description: String(longestGapMs) });
        // The lane's reporter prints no annotation, and its log is where a hosted run is read.
        console.log(`Longest gap between pose frames: ${longestGapMs} ms`);
        for (const { delivery } of poseFrames) {
            expect(delivery, 'a pose frame is a live value').toEqual({
                topicId: 'room.ar-eye-hunter.director',
                resourceId: 'rallar-game-live',
                reliability: 'best-effort',
                ack: 'none',
                durability: 'volatile',
                supersedence: 'latest-wins',
                lifetimeMs: 1_000
            });
        }
        const streams = [...new Set(poseFrames.map(({ stream }) => stream))];
        expect(streams, 'each pose frame is the newest value of one stream').toEqual([expect.any(String)]);
    }
);

roomBrowserTest(
    'the director confirms a guest\'s request and shows it the arena, and the guest confirms the match start it is shown',
    async ({ page: alice, guest: bob }) => {
        roomBrowserTest.setTimeout(240_000);
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture.');
        await alice.addInitScript(installAnimationFrameGate);
        const aliceFrames = await MarkedPageFrames.observe(alice, {
            marks: [...SNAPSHOT_FRAME_MARKS, MATCH_START_MARK, RECEIPT_FRAME_MARK],
            withheldMarks: []
        });
        const bobFrames = await MarkedPageFrames.observe(bob, {
            marks: [DRAWER_SYNC_MARK, RECEIPT_FRAME_MARK],
            withheldMarks: SNAPSHOT_FRAME_MARKS
        });
        await enterDirectedArena(alice, bob);
        await Promise.all([alice, bob].map((page) => page.getByRole('button', { name: 'Diag', exact: true }).click()));
        await bob.getByText('Stats', { exact: true }).click();
        await expect(getArenaDiagnosticsValue(bob, 'Fresh')).toHaveText('yes');

        // The director's scene sends a snapshot whenever its arena changes. With that scene paused, and every snapshot
        // it owed kept from the guest, only an answer to the guest's own request can bring the guest the arena.
        await alice.evaluate(() => window.dispatchEvent(new Event('test-pause-animation-frames')));
        await expect.poll(() => readTimeSinceLastSnapshot(aliceFrames), {
            message: 'the director has sent every snapshot it owed',
            timeout: 30_000
        }).toBeGreaterThan(SNAPSHOTS_SETTLED_MS);
        await bobFrames.withholdEvery([]);
        const wave = bob.locator('.arena-details div').filter({ has: bob.getByText('Wave', { exact: true }) })
            .locator('dd');
        await expect(wave, 'the guest holds no arena yet').toHaveText('arming');
        await bob.getByRole('button', { name: 'Request sync', exact: true }).click();
        await expect(wave, 'the guest is shown the arena it asked for').toHaveText(/^\d+ [a-z]+$/);

        const request = readFirstDirectorSend(await bobFrames.read(), DRAWER_SYNC_MARK);
        expect(request, 'the request asks the room\'s director to confirm it, and claims nothing').toMatchObject({
            topicId: 'room.ar-eye-hunter.director',
            delivery: { ownership: 'shared', reliability: 'at-least-once', ack: 'group-leader' }
        });
        const director = readFirstDirectorSend(await aliceFrames.read(), DIRECTOR_SNAPSHOT_MARK).senderId;
        await expect.poll(async () => findConfirmingSessions(await bobFrames.read(), request.msgId), {
            message: 'the director\'s confirmation comes back to the guest'
        }).toEqual([director]);

        // A snapshot follows the match start and states the same match: without it, only the start can show it.
        await bobFrames.withholdEvery(SNAPSHOT_FRAME_MARKS);
        await alice.getByRole('button', { name: '1m', exact: true }).click();
        await expect(bob.locator('.match-panel strong'), 'the guest is shown the match the director started')
            .toHaveText(/^(1:00|0:[0-5]\d)$/);
        await expect(getArenaDiagnosticsValue(alice, 'Match delivery'), 'the director is told that everyone has it')
            .toHaveText('acknowledged by all 1');

        const matchStart = readFirstDirectorSend(await aliceFrames.read(), MATCH_START_MARK);
        expect(matchStart, 'the match start asks every player to confirm it').toMatchObject({
            topicId: 'room.ar-eye-hunter.director',
            delivery: { ownership: 'shared', reliability: 'at-least-once', ack: 'all-logical-recipients' }
        });
        expect(
            findConfirmingSessions(await aliceFrames.read(), matchStart.msgId),
            'the guest\'s confirmation came back to the director'
        ).toEqual([request.senderId]);
    }
);

/** How long ago the page sent a snapshot; 0 while it has sent none. */
async function readTimeSinceLastSnapshot(frames: MarkedPageFrames): Promise<number> {
    const last = (await frames.read()).findLast(({ direction, text }) =>
        direction === 'sent' && SNAPSHOT_FRAME_MARKS.some((mark) => text.includes(mark))
    );
    return last === undefined ? 0 : Date.now() - last.atEpochMs;
}

/** The longest time between two arrivals that follow each other. */
function computeLongestGapMs(arrivalsAtEpochMs: readonly number[]): number {
    return Math.max(0, ...arrivalsAtEpochMs.slice(1).map((atEpochMs, index) => atEpochMs - arrivalsAtEpochMs[index]!));
}

function readNewestPose(poseFrames: readonly DirectorPoseFrameArrival[], username: string): DirectorFramePose {
    const pose = poseFrames.findLast(({ poses }) => poses.some((candidate) => candidate.username === username))
        ?.poses.find((candidate) => candidate.username === username);
    if (pose === undefined) {
        throw new Error(`No pose frame brought ${username}'s pose.`);
    }
    return pose;
}

/**
 * Fires until one shot reaches the guest over `carrier` and is shown. A shot is sent once and lives 5 s, so a stalled
 * page may rightly drop one; the next is fired once that one can no longer count.
 */
async function fireUntilShownOver(exchange: ShotExchange, carrier: DirectorShotArrival['carrier']): Promise<void> {
    const { director, arrivals, shownShots } = exchange;
    await expect(async () => {
        const shown = Number(await shownShots.innerText());
        const earlier = (await arrivals.read()).length;
        await fireShot(director);
        await expect.poll(async () => (await arrivals.read()).slice(earlier).map((arrival) => arrival.carrier), {
            message: `a director shot reaches the guest over ${carrier}`,
            timeout: SHOT_SETTLED_MS
        }).toEqual([carrier]);
        await expect(shownShots, `a director shot that came over ${carrier} is shown`)
            .toHaveText(String(shown + 1), { timeout: SHOT_SETTLED_MS });
    }).toPass({ timeout: 60_000, intervals: [SHOT_SETTLED_MS] });
}

/**
 * Fires two shots and hands the guest the first one late, once the second is shown; then fires a third, and waits until
 * the first can no longer be shown. Answers the guest's count with the second and the third in it. The late shot goes in
 * only once the newer one is shown because the guest admits each arrival on its own, so two handed over together could
 * change places. The third shows that the guest still took shots while the late one lived: a guest that stalled would
 * drop the late shot for its age, whatever its order. A round whose second or third shot was not shown in time, or
 * whose late one was near the end of its life, says nothing of order: a fresh round is fired.
 */
async function handOverShotBetweenNewerOnes(exchange: ShotExchange): Promise<number> {
    const { director, arrivals, shownShots } = exchange;
    let shown = 0;
    let lateShotEndsAtMs = 0;
    await expect(async () => {
        shown = Number(await shownShots.innerText()) + 1;
        await arrivals.withholdNextShot();
        await fireShot(director);
        await expect.poll(() => arrivals.isShotWithheld(), { timeout: SHOT_SETTLED_MS }).toBe(true);
        await fireShot(director);
        await expect.poll(async () => Number(await shownShots.innerText()), {
            message: 'the newer shot is shown',
            timeout: SHOT_SETTLED_MS,
            intervals: [SHOWN_SHOT_POLL_MS]
        }).toBe(shown);
        const late = await arrivals.handOverWithheldShot();
        lateShotEndsAtMs = Date.now() + late.remainingMs;
        expect(late.remainingMs, 'the late shot is handed over well within its lifetime')
            .toBeGreaterThan(LATE_SHOT_MARGIN_MS);
        await fireShot(director);
        // At least: a guest that wrongly shows the late shot too must fail the caller's count, not this round.
        await expect.poll(async () => Number(await shownShots.innerText()), {
            message: 'the guest is shown a third shot while the late one lives',
            timeout: Math.max(1, lateShotEndsAtMs - Date.now()),
            intervals: [SHOWN_SHOT_POLL_MS]
        }).toBeGreaterThan(shown);
    }).toPass({ timeout: 90_000, intervals: [SHOT_SETTLED_MS] });
    await director.waitForTimeout(Math.max(0, lateShotEndsAtMs - Date.now()) + COUNT_DRAWN_MS);
    return shown + 1;
}

/**
 * A click of the mouse alone: on a software-rendered page a locator's click waits seconds for a settled frame, longer
 * than a shot lives. The pause outlasts the weapon's cooldown.
 */
async function fireShot(player: Page): Promise<void> {
    await player.mouse.click(400, 200);
    await player.waitForTimeout(250);
}
