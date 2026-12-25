import { expect, test, type TestInfo } from '@playwright/test';

import { installAnimationFrameGate } from '../../../packages/shared-test/install-animation-frame-gate.ts';

import { installLiveRtcFault } from '../dropworks/live-rtc-trial.ts';
import { MarkedPageFrames } from '../marked-page-frames.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import {
    findConfirmingSessions,
    readDirectorSends,
    RECEIPT_FRAME_MARK
} from './director-message-receipt.ts';
import {
    observeDirectorPoseFrames,
    type DirectorFramePose,
    type DirectorPoseFrameArrival
} from './director-pose-frames.ts';
import { enterDirectedArena } from './enter-directed-arena.ts';
import { getArenaDiagnosticsValue } from './get-arena-diagnostics-value.ts';
import { keepPointerFree } from './keep-pointer-free.ts';

/** A page drops a player 10 s after the last new pose, looking every 2 s; the rest is room for a stalled page. */
const POSE_FORGOTTEN_MS = 14_000;

const LIVE_VALUE_LIFETIME_MS = 1_000;
/** A message is dated at the earliest possible server time and its lifetime starts at the latest: they are this far apart. */
const MAX_CLOCK_UNCERTAINTY_MS = 1_000;
const DIRECTOR_SNAPSHOT_MARK = 'room.ar-eye-hunter.director.snapshot.v1';

/** The arena's snapshots: the director topic's, and those on the game's own RTC lane. */
const SNAPSHOT_FRAME_MARKS: readonly string[] = [DIRECTOR_SNAPSHOT_MARK, '"kind":"snapshot"'];

const MATCH_START_MARK = 'director-match-started';

/** The type of the message that asks the director for the arena. */
const SYNC_REQUEST_MARK = 'rallar.game.snapshot-request.v1';

/**
 * A snapshot may wait 5 s before it leaves, and a guest's page looks every 2.5 s for a peer it can ask for one; a
 * director that sent none for longer than either owes none.
 */
const SNAPSHOTS_SETTLED_MS = 6_000;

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
    'a guest without RTC to the director is kept shown the director\'s player by live pose frames alone',
    async ({ page: alice, guest: bob }, testInfo) => {
        roomBrowserTest.setTimeout(300_000);
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture.');
        // A player also sends its pose to each peer on a raw RTC lane, which has no WebSocket fallback. With that lane
        // down from the start, only the director's pose frame can bring alice's player to bob's page.
        await alice.addInitScript(installLiveRtcFault, true);
        const poseFrames = observeDirectorPoseFrames(bob);
        await enterDirectedArena(alice, bob);
        try {
            const shownDirector = bob.locator('.peer-chip').filter({ has: bob.getByText('alice', { exact: true }) });
            await expect(shownDirector, 'the guest is shown the director\'s player').toBeVisible({ timeout: 60_000 });

            const stoodAt = readNewestPose(poseFrames, 'alice').position;
            await keepPointerFree(alice);
            await alice.mouse.click(400, 200);
            await alice.keyboard.down('KeyW');
            await bob.waitForTimeout(POSE_FORGOTTEN_MS);
            await expect(
                shownDirector,
                'the guest is shown the director\'s player after longer than a page remembers one without new poses'
            ).toBeVisible();
            await expect(async () => {
                const { position, vitals } = readNewestPose(poseFrames, 'alice');
                const walked = Math.hypot(position[0] - stoodAt[0], position[2] - stoodAt[2]);
                expect(walked, 'the pose frames follow the walk').toBeGreaterThan(1);
                await expect(shownDirector, 'the guest is shown the health the newest pose frame states')
                    .toContainText(`${Math.ceil(vitals.health)} hp`, { timeout: 1_000 });
            }).toPass({ timeout: 30_000 });
        }
        finally {
            reportLongestPoseFrameGap(poseFrames, testInfo);
        }

        for (const { delivery: { lifetimeMs, ...delivery } } of poseFrames) {
            expect(lifetimeMs, 'a pose frame has the whole lifetime of a live value')
                .toBeGreaterThanOrEqual(LIVE_VALUE_LIFETIME_MS);
            expect(lifetimeMs, 'a pose frame lives no longer than a live value may')
                .toBeLessThanOrEqual(LIVE_VALUE_LIFETIME_MS + MAX_CLOCK_UNCERTAINTY_MS);
            expect(delivery, 'a pose frame is a live value').toEqual({
                topicId: 'room.ar-eye-hunter.director',
                resourceId: 'rallar-game-live',
                reliability: 'best-effort',
                ack: 'none',
                durability: 'volatile',
                supersedence: 'latest-wins'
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
            marks: [SYNC_REQUEST_MARK, RECEIPT_FRAME_MARK],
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
        const automaticRequests = readDirectorSends(await bobFrames.read(), SYNC_REQUEST_MARK);
        expect(automaticRequests, 'the guest\'s page asked for the arena by itself').not.toEqual([]);
        await bob.getByRole('button', { name: 'Request sync', exact: true }).click();
        await expect(wave, 'the guest is shown the arena it asked for').toHaveText(/^\d+ [a-z]+$/);

        const automaticMsgIds = new Set(automaticRequests.map(({ msgId }) => msgId));
        const request = readDirectorSends(await bobFrames.read(), SYNC_REQUEST_MARK)
            .find(({ msgId }) => !automaticMsgIds.has(msgId))!;
        for (const { topicId, delivery } of [...automaticRequests, request]) {
            expect({ topicId, delivery }, 'a request asks the room\'s director to confirm it, and claims nothing')
                .toEqual({
                    topicId: 'room.ar-eye-hunter.director',
                    delivery: { ownership: 'shared', reliability: 'at-least-once', ack: 'group-leader' }
                });
        }
        const director = readDirectorSends(await aliceFrames.read(), DIRECTOR_SNAPSHOT_MARK)[0]!.senderId;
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

        const matchStart = readDirectorSends(await aliceFrames.read(), MATCH_START_MARK)[0]!;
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

/**
 * States the longest time the page went without a pose frame, from the first one until now. The lane's reporter prints
 * no annotation, and its log is where a hosted run is read, so both state it.
 */
function reportLongestPoseFrameGap(poseFrames: readonly DirectorPoseFrameArrival[], testInfo: TestInfo): void {
    const arrivals = poseFrames.map(({ atEpochMs }) => atEpochMs);
    const gaps = arrivals.map((atEpochMs, index) => (arrivals[index + 1] ?? Date.now()) - atEpochMs);
    const longestGap = gaps.length === 0 ? 'no pose frame arrived' : `${Math.max(...gaps)} ms`;
    testInfo.annotations.push({ type: 'longest-pose-frame-gap', description: longestGap });
    console.log(`Longest gap between pose frames: ${longestGap}`);
}

function readNewestPose(poseFrames: readonly DirectorPoseFrameArrival[], username: string): DirectorFramePose {
    const pose = poseFrames.findLast(({ poses }) => poses.some((candidate) => candidate.username === username))
        ?.poses.find((candidate) => candidate.username === username);
    if (pose === undefined) {
        throw new Error(`No pose frame brought ${username}'s pose.`);
    }
    return pose;
}
