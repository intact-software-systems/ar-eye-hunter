import { expect, type Locator, type Page, type Request } from '@playwright/test';
import { RELIC_TYPES } from '../../../packages/relic-hunters/mod.ts';
import { observeBrowserWebGlContexts } from '../../../packages/shared-test/observe-browser-web-gl-contexts.ts';
import { installPageVisibility, setPageVisibility } from '../page-visibility.ts';
import { roomBrowserTest, useIsolatedRoomPage } from '../room-browser-fixture.ts';
import { joinRelicHuntersWithKeeper, toGroupId } from '../room-player-journey.ts';
import { RoomSocketInterruption } from '../room-socket-interruption.ts';
import { registerRelicHunter, waitForExpeditionScene } from './relic-browser-room-workflow.ts';

roomBrowserTest(
    'continues an expedition after the Keeper leaves through the visible controls',
    async ({ page: host, guest }, testInfo) => {
        const link = await joinTwoHunters(host, guest);
        await expect(guest.getByRole('button', { name: 'Take over as Keeper', exact: true })).toBeDisabled();
        await host.getByRole('button', { name: 'Leave expedition', exact: true }).click();
        await expect(host.locator('.lobby-party-row')).toHaveCount(1);
        await expect(guest.locator('.lobby-begin-btn')).toBeEnabled();
        await guest.screenshot({ path: testInfo.outputPath('keeper-after-departure.png') });
        await expect(host.getByLabel('Room link', { exact: true })).toHaveValue(link);
        await guest.locator('.lobby-begin-btn').click();
        await guest.getByRole('button', { name: 'Submit Plan' }).click();
        await expect(guest.getByRole('region', { name: 'Round review', exact: true })).toBeVisible();
        await expect(host.getByRole('button', { name: 'Submit Plan' })).toHaveCount(0);
        await guest.getByRole('button', { name: 'Skip review', exact: true }).click();
        await expect(guest.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
    }
);

roomBrowserTest(
    'recovers the same hunter after disconnect without reclaiming Keeper authority',
    async ({ page: host, guest }) => {
        const link = await joinTwoHunters(host, guest);
        await host.locator('.lobby-begin-btn').click();
        await host.getByRole('button', { name: 'Submit Plan' }).click();
        await guest.getByRole('button', { name: 'Submit Plan' }).click();
        await expect(guest.getByRole('region', { name: 'Round review', exact: true })).toBeVisible();
        await host.goto('about:blank');
        // The server lease, not a browser offline hint, governs takeover. Allow the real 60s lease to expire.
        await expect(guest.getByRole('button', { name: 'Take over as Keeper', exact: true }))
            .toBeEnabled({ timeout: 70_000 });
        await guest.getByRole('button', { name: 'Take over as Keeper', exact: true }).click();
        await expect(guest.getByRole('button', { name: 'Take over as Keeper', exact: true })).toHaveCount(0);
        const review = guest.getByRole('button', { name: 'Skip review', exact: true });
        if (await review.isVisible()) {
            await review.click();
        }
        await expect(guest.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
        await host.goto(link);
        await waitForExpeditionScene(host);
        await expect(host.getByRole('button', { name: 'Leave expedition', exact: true })).toBeVisible();
        await expect(host.getByRole('button', { name: 'Take over as Keeper', exact: true })).toBeDisabled();
        await expect(host.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
        await host.getByRole('button', { name: 'Submit Plan' }).click();
        await guest.getByRole('button', { name: 'Submit Plan' }).click();
        await expect(guest.getByRole('region', { name: 'Round review', exact: true })).toBeVisible();
    }
);

roomBrowserTest(
    'withdraws a locked hunter and lets the remaining hunter finish without Reset',
    async ({ page: host, guest }) => {
        await joinTwoHunters(host, guest);
        await host.locator('.lobby-begin-btn').click();
        await guest.getByRole('button', { name: 'Submit Plan' }).click();
        await guest.getByRole('button', { name: 'Leave expedition', exact: true }).click();
        await expect(guest.getByRole('button', { name: 'Leave expedition', exact: true })).toHaveCount(0);
        await host.getByRole('button', { name: 'Submit Plan' }).click();
        await expect(host.getByRole('region', { name: 'Round review', exact: true })).toBeVisible();
        await host.getByRole('button', { name: 'Skip review', exact: true }).click();
        await expect(host.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
        await host.getByRole('button', { name: 'Leave expedition', exact: true }).click();
        await expect(host.getByRole('button', { name: 'Leave expedition', exact: true })).toHaveCount(0);
        await expect(guest.getByRole('button', { name: 'Submit Plan' })).toHaveCount(0);
        await expect(host.getByText(/The castle collapses as the expedition ends/).first()).toBeVisible();
    }
);

roomBrowserTest('withdraws only this hunter when two sessions use the same account', async ({ page: host, guest }) => {
    const link = await joinWithOneAccount(host, guest);
    await host.getByRole('button', { name: 'Leave expedition', exact: true }).click();
    await expect(guest.locator('.lobby-party-row')).toHaveCount(1);
    await expect(host.getByLabel('Room link', { exact: true })).toHaveValue(link);
    await expect(guest.getByLabel('Room link', { exact: true })).toHaveValue(link);
    await expect(guest.locator('.lobby-begin-btn')).toBeEnabled();
    await guest.locator('.lobby-begin-btn').click();
    await guest.getByRole('button', { name: 'Submit Plan' }).click();
    await expect(guest.getByRole('region', { name: 'Round review', exact: true })).toBeVisible();
});

roomBrowserTest(
    'shows a planning suggestion to the hunter\'s other session and to no other hunter',
    async ({ browser, page: asking, guest: sameHunter }, testInfo) => {
        const link = await joinWithOneAccount(asking, sameHunter);
        await useIsolatedRoomPage(
            browser,
            async (stranger) => {
                const strangerFrames: string[] = [];
                stranger.on('websocket', (socket) => {
                    socket.on('framereceived', ({ payload }) => strangerFrames.push(String(payload)));
                });
                await registerRelicHunter(stranger, 'stranger');
                await stranger.getByLabel('Room reference', { exact: true }).fill(toGroupId(link));
                await stranger.getByRole('button', { name: 'Enter room', exact: true }).click();
                await waitForExpeditionScene(stranger);
                await stranger.getByRole('button', { name: /Join as/ }).click();
                await expect(asking.locator('.lobby-party-row')).toHaveCount(3);
                await asking.locator('.lobby-begin-btn').click();
                await expect(stranger.locator('#hud-ai')).toBeVisible();
                await asking.locator('#hud-ai').getByRole('button', { name: 'Ask', exact: true }).click();

                const card = asking.locator('#hud-ai .relic-ai-card');
                const shown = sameHunter.locator('#hud-ai .relic-ai-card');
                await expect(card.locator('.relic-ai-card-head span')).toHaveText('You');
                await expect(shown).toBeVisible();
                await expect(shown.locator('.relic-ai-card-head span')).toHaveText(/same-account/);
                await expect(shown.locator('strong')).toHaveText(await card.locator('strong').innerText());
                await expect(shown.getByRole('button', { name: 'Prime', exact: true })).toHaveCount(0);

                // A state sent to the whole room after the suggestion shows the stranger had its chance to receive both.
                await asking.getByRole('button', { name: 'Submit Plan' }).click();
                await sameHunter.getByRole('button', { name: 'Submit Plan' }).click();
                await stranger.getByRole('button', { name: 'Submit Plan' }).click();
                await expect(stranger.getByRole('region', { name: 'Round review', exact: true })).toBeVisible();
                expect(strangerFrames.length).toBeGreaterThan(0);
                expect(strangerFrames.filter((frame) => frame.includes(RELIC_TYPES.aiPlanningProposal))).toEqual([]);
            },
            testInfo,
            'third',
            {}
        );
    }
);

roomBrowserTest(
    'recovers an uncertain Join after reload and then withdraws through visible controls',
    async ({ page }) => {
        await registerRelicHunter(page, 'join-recovery');
        await page.getByRole('button', { name: 'New unlisted room', exact: true }).click();
        await waitForExpeditionScene(page);
        const requestIds: string[] = [];
        await page.route('**/commands/requests/*', async (route) => {
            if (route.request().postDataJSON()?.kind !== 'join-expedition') {
                await route.continue();
                return;
            }
            requestIds.push(route.request().url());
            if (requestIds.length === 1) {
                const committed = await route.fetch();
                expect(committed.ok()).toBe(true);
                await route.abort('failed');
            }
            else {
                await route.continue();
            }
        });
        await page.getByRole('button', { name: /Join as/ }).click();
        await expect(page.getByText('Failed to fetch', { exact: true }).first()).toBeVisible();
        await page.reload();
        await waitForExpeditionScene(page);
        await expect(page.getByRole('button', { name: 'Leave expedition', exact: true })).toBeEnabled();
        expect(requestIds).toHaveLength(2);
        expect(requestIds[1]).toBe(requestIds[0]);
        await page.getByRole('button', { name: 'Leave expedition', exact: true }).click();
        await expect(page.locator('.lobby-party-row')).toHaveCount(0);
        await expect(page.getByRole('button', { name: /Join as/ })).toBeEnabled();
    }
);

roomBrowserTest(
    'allocates only native expedition graphics across room hydration',
    async ({ page: host, guest }) => {
        await host.addInitScript(observeBrowserWebGlContexts);
        await registerRelicHunter(guest, 'hydration-owner');
        await guest.getByRole('button', { name: 'New unlisted room', exact: true }).click();
        await waitForExpeditionScene(guest);
        const sourceLink = await guest.getByLabel('Room link', { exact: true }).inputValue();
        const sourceId = new URLSearchParams(new URL(sourceLink).hash.slice('#rallar-room?'.length)).get('groupId');
        if (!sourceId) {
            throw new Error('Expected the source expedition room reference');
        }
        await registerRelicHunter(host, 'hydration-hunter');
        await host.getByLabel('Room reference', { exact: true }).fill(sourceId);
        await host.getByRole('button', { name: 'Enter room', exact: true }).click();
        await waitForExpeditionScene(host);
        await host.getByRole('button', { name: /Join as/ }).click();
        await host.getByRole('button', { name: 'Leave expedition', exact: true }).click();
        await expect(host.getByRole('button', { name: /Join as/ })).toBeEnabled();
        // interaction: only the source expedition has allocated a graphics context.
        await expect(host.locator('html')).toHaveAttribute('data-test-webgl-contexts', '1');

        await guest.getByRole('button', { name: 'New unlisted room', exact: true }).click();
        const destinationLink = guest.getByLabel('Room link', { exact: true });
        await expect(destinationLink).not.toHaveValue(sourceLink);
        const destinationId = new URLSearchParams(
            new URL(await destinationLink.inputValue()).hash.slice('#rallar-room?'.length)
        )
            .get('groupId');
        if (!destinationId) {
            throw new Error('Expected the destination expedition room reference');
        }
        // A room member republishes its snapshot to the room's peers over RTC every 2 s, which hydrates an entering
        // tab without its game read. The owner leaves its page so that the held read below is the only way in;
        // otherwise the RTC repair can allocate the destination's graphics while the read is still held.
        await guest.goto('about:blank');
        const hydrationRequested = Promise.withResolvers<void>();
        const releaseHydration = Promise.withResolvers<void>();
        await host.route(`**/api/relic/games/${destinationId}`, async (route) => {
            if (route.request().method() !== 'GET') {
                await route.continue();
                return;
            }
            const response = await route.fetch();
            expect(response.ok()).toBe(true);
            hydrationRequested.resolve();
            await releaseHydration.promise;
            await route.fulfill({ response });
        });
        try {
            await host.getByLabel('Room reference', { exact: true }).fill(destinationId);
            await host.getByRole('button', { name: 'Enter room', exact: true }).click();
            await hydrationRequested.promise;
            const entry = host.getByRole('region', { name: 'Shared room entry', exact: true });
            await expect(entry.getByText(`Entered ${destinationId}.`, { exact: true })).toBeVisible();
            // interaction: admission must not allocate another native context before its snapshot hydrates.
            await expect(host.locator('html')).toHaveAttribute('data-test-webgl-contexts', '1');
            releaseHydration.resolve();
            await waitForExpeditionScene(host);
            // interaction: completing hydration adds only the destination expedition's graphics context.
            await expect(host.locator('html')).toHaveAttribute('data-test-webgl-contexts', '2');
            await expect(entry.getByRole('alert')).toHaveCount(0);
            await host.getByRole('button', { name: /Join as/ }).click();
            await expect(host.getByRole('button', { name: 'Leave expedition', exact: true })).toBeEnabled();
        }
        finally {
            releaseHydration.resolve();
        }
    }
);

roomBrowserTest(
    'withdraws across shared-session tabs and preserves withdrawal on room re-entry',
    async ({ page: host }) => {
        await host.addInitScript(observeBrowserWebGlContexts);
        await registerRelicHunter(host, 'shared-session');
        // interaction: signing in does not allocate graphics for decorative opening artwork.
        expect(await host.locator('html').getAttribute('data-test-webgl-contexts')).toBeNull();
        const { link, other } = await joinThenOpenSharedSessionTab(host);
        try {
            await withdrawFromSharedSessionTab(other);
            // Open the link in a new document to verify withdrawal independently of either tab's cache.
            await other.goto('about:blank');
            await other.goto(link);
            await waitForExpeditionScene(other, 'shared-context');
            await expect(other.locator('html')).toHaveAttribute('data-test-webgl-contexts', '1');
            await expectWithdrawnInRoom(other, link);
        }
        finally {
            await other.close();
        }
    }
);

roomBrowserTest(
    're-enters the room in the same document when it learns of its withdrawal only while it checks participation',
    async ({ page: host }) => {
        await registerRelicHunter(host, 'shared-reentry');
        const { link, other } = await joinThenOpenSharedSessionTab(host);
        const roomId = readRoomId(link);
        const isRoomRead = (url: URL) => url.pathname.endsWith(`/groups/${roomId}`);
        // This tab never hears the answer to its disconnect and learns of it only from a later group read; holding those reads
        // until the participation check reads the game snapshot forces the current room to move inside the check.
        // The holds go in before the leave: the lobby's periodic access check is such a read, and one answered between
        // the disconnect and the holds would let this tab learn of the withdrawal before the participation check.
        const snapshotHeld = Promise.withResolvers<void>();
        const sessionRemoved = Promise.withResolvers<void>();
        const releasedRoomReads = new Set<Request>();
        let navigated = false;
        let held = false;
        await other.route(isRoomRead, async (route) => {
            if (route.request().method() === 'GET') {
                await snapshotHeld.promise;
                releasedRoomReads.add(route.request());
            }
            await route.continue();
        });
        await other.route(`**/api/relic/games/${roomId}`, async (route) => {
            if (navigated && !held && route.request().method() === 'GET') {
                held = true;
                snapshotHeld.resolve();
                await sessionRemoved.promise;
            }
            await route.continue();
        });
        const disconnect = other.waitForRequest(isSessionDisconnect);
        try {
            await withdrawWithoutHearingOfIt(other);
            const sessionId = readDisconnectedSessionId(await disconnect);
            other.on('response', async (response) => {
                if (!releasedRoomReads.has(response.request()) || !response.ok()) {
                    return;
                }
                const activeSessionIds = decodeActiveSessionIds(await response.json().catch(() => undefined));
                if (activeSessionIds !== undefined && !activeSessionIds.includes(sessionId)) {
                    await response.finished();
                    sessionRemoved.resolve();
                }
            });
            const joinRequested = other.waitForRequest((request) =>
                request.method() === 'POST' && request.url().includes(`/groups/${roomId}/join/requests/`)
            );
            navigated = true;
            await other.goto(link);
            await joinRequested;
            await waitForExpeditionScene(other, 'shared-context');
            await expectWithdrawnInRoom(other, link);
            expect(held).toBe(true);
        }
        finally {
            snapshotHeld.resolve();
            sessionRemoved.resolve();
            await other.close();
        }
    }
);

roomBrowserTest(
    'waits for a Join another tab has in flight, then offers no implicit room switch',
    async ({ page: host }) => {
        await registerRelicHunter(host, 'shared-navigation');
        await host.getByRole('button', { name: 'New unlisted room', exact: true }).click();
        await waitForExpeditionScene(host);
        const link = await host.getByLabel('Room link', { exact: true }).inputValue();
        const requested = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        await host.route('**/commands/requests/*', async (route) => {
            if (route.request().postDataJSON()?.kind === 'join-expedition') {
                requested.resolve();
                await release.promise;
            }
            await route.continue();
        });
        const other = await host.context().newPage();
        try {
            await host.getByRole('button', { name: /Join as/ }).click();
            await requested.promise;
            await other.goto(link);
            await expect(takenOverNotice(host)).toBeVisible();
            const newRoom = other.getByRole('button', { name: 'New Room', exact: true });
            await expect(other.getByText(`Entered ${readRoomId(link)}.`, { exact: true })).toBeVisible();
            // Inside, and without the expedition for as long as the first tab holds the hunter's lock.
            await other.waitForTimeout(3_000);
            await expect(other.locator('canvas.relic-scene')).toHaveCount(0);
            release.resolve();
            await waitForExpeditionScene(other, 'shared-context');
            await expect(newRoom).toBeDisabled();
            await expect(other.getByLabel('Room link', { exact: true })).toHaveValue(link);
            await expect(other.locator('.lobby-party-row')).toHaveCount(1);
        }
        finally {
            release.resolve();
            await other.close();
        }
    }
);

roomBrowserTest(
    'a tab whose expedition was opened in another tab says so and takes the connection back when asked',
    async ({ page: host, guest }) => {
        const link = await joinTwoHunters(host, guest);
        await host.locator('.lobby-begin-btn').click();
        await expect(host.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
        const other = await host.context().newPage();
        try {
            await other.goto(link);
            await waitForExpeditionScene(other, 'shared-context');
            await expect(takenOverNotice(host)).toBeVisible();
            await host.keyboard.press('Escape');
            await expect(takenOverNotice(host)).toBeVisible();
            await expect(takenOverNotice(other)).toHaveCount(0);

            await host.getByRole('button', { name: 'Reconnect this tab', exact: true }).click();
            await expect(takenOverNotice(other)).toBeVisible();
            await expect(host.getByRole('alertdialog')).toHaveCount(0);
            await expect(host.getByLabel('Room link', { exact: true })).toHaveValue(link);
            await expect(host.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
        }
        finally {
            await other.close();
        }
    }
);

roomBrowserTest(
    'a hidden Keeper returns to the running expedition by itself, as a hunter once another took over',
    async ({ page: host, guest }) => {
        await host.addInitScript(installPageVisibility);
        const link = await joinTwoHunters(host, guest);
        await host.locator('.lobby-begin-btn').click();
        await expect(host.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
        const takeOver = guest.getByRole('button', { name: 'Take over as Keeper', exact: true });

        await setPageVisibility(host, 'hidden');
        await expect(host.getByText('Returning to your expedition', { exact: true })).toBeVisible();
        const entryPanel = host.getByRole('region', { name: 'Shared room entry', exact: true });
        await expect(entryPanel).toContainText('Still trying to connect you');
        await expect(takeOver).toBeEnabled();
        await setPageVisibility(host, 'visible');
        await expect(host.getByText('Returning to your expedition', { exact: true })).toHaveCount(0);
        await expect(host.getByLabel('Room link', { exact: true })).toHaveValue(link);
        await expect(entryPanel).not.toContainText('Still trying to connect you');
        await expect(takeOver).toBeDisabled();

        await setPageVisibility(host, 'hidden');
        await takeOver.click();
        await expect(takeOver).toHaveCount(0);
        await setPageVisibility(host, 'visible');
        await expect(host.getByRole('button', { name: 'Take over as Keeper', exact: true })).toBeDisabled();
        await expect(host.getByRole('alertdialog')).toHaveCount(0);
        await host.getByRole('button', { name: 'Submit Plan' }).click();
        await guest.getByRole('button', { name: 'Submit Plan' }).click();
        await expect(host.getByRole('region', { name: 'Round review', exact: true })).toBeVisible();
    }
);

roomBrowserTest(
    'a visible hunter without a network reads in both places that the page is returning to the expedition',
    async ({ page: host, guest }) => {
        const interruption = await RoomSocketInterruption.install(guest);
        await joinTwoHunters(host, guest);
        const entryPanel = guest.getByRole('region', { name: 'Shared room entry', exact: true });
        await expect(entryPanel).toContainText('Entered ');

        await interruption.disconnect();
        await expect(guest.getByText('Returning to your expedition', { exact: true })).toBeVisible();
        await expect(entryPanel).toContainText('Still trying to connect you', { timeout: 1_000 });
        await expect(entryPanel).not.toContainText('Entered ');

        await interruption.reconnect();
        await expect(guest.getByText('Returning to your expedition', { exact: true })).toHaveCount(0);
        await expect(entryPanel).toContainText('Entered ');
        await expect(entryPanel).not.toContainText('Still trying to connect you');
    }
);

/** Joins an expedition in a new unlisted room, and opens the room in a second tab, which takes over the connection. */
async function joinThenOpenSharedSessionTab(host: Page): Promise<{ readonly link: string; readonly other: Page; }> {
    await host.getByRole('button', { name: 'New unlisted room', exact: true }).click();
    await waitForExpeditionScene(host);
    const link = await host.getByLabel('Room link', { exact: true }).inputValue();
    await host.getByRole('button', { name: /Join as/ }).click();
    await expect(host.locator('.lobby-party-row')).toHaveCount(1);
    const other = await host.context().newPage();
    await other.addInitScript(observeBrowserWebGlContexts);
    await other.goto(link);
    await waitForExpeditionScene(other, 'shared-context');
    // interaction: direct room recovery allocates only the destination renderer, not a discarded opening context.
    await expect(other.locator('html')).toHaveAttribute('data-test-webgl-contexts', '1');
    await expect(takenOverNotice(host)).toBeVisible();
    return { link, other };
}

/** Withdraws the shared hunter from the second tab, whose Leave room is refused for the room's last owner. */
async function withdrawFromSharedSessionTab(other: Page): Promise<void> {
    await expect(other.locator('.lobby-party-row')).toHaveCount(1);
    const response = Promise.withResolvers<void>();
    await other.route((url) => url.pathname.includes('/members/'), async (route) => {
        if (route.request().method() === 'PUT') {
            await response.promise;
        }
        await route.continue();
    });
    try {
        const membershipRemoval = other.waitForResponse((result) =>
            result.request().method() === 'PUT' && result.url().includes('/members/')
        );
        await other.getByRole('button', { name: 'Leave room', exact: true }).click();
        await expect(other.getByRole('button', { name: 'Leave room', exact: true })).toBeDisabled();
        response.resolve();
        await expect(other.locator('.lobby-party-row')).toHaveCount(0);
        // Leaving disconnects this session; the account remains because it is the room's last owner.
        expect((await membershipRemoval).status()).toBe(403);
        // Relic drops a room entry that starts while the leave is still finishing; the page is out once it has.
        await expect(other.getByRole('button', { name: 'Leave room', exact: true })).toHaveCount(0);
    }
    finally {
        response.resolve();
    }
}

/**
 * The server ends the second tab's presence, but something before it answers in its place, so that tab still shows the
 * room. A leave whose request failed on the network would stand on the tab (D1205).
 */
async function withdrawWithoutHearingOfIt(other: Page): Promise<void> {
    await expect(other.locator('.lobby-party-row')).toHaveCount(1);
    const isDisconnect = (url: URL) => /\/sessions\/[^/]+\/disconnect\/requests\//.test(url.pathname);
    await other.route(isDisconnect, async (route) => {
        expect((await route.fetch()).ok()).toBe(true);
        await route.fulfill({ status: 503, body: 'unavailable' });
    });
    const leave = other.getByRole('button', { name: 'Leave room', exact: true });
    await leave.click();
    await expect(other.locator('.error-panel')).toContainText('did not confirm that you left the room', {
        timeout: 30_000
    });
    await expect(leave).toBeEnabled();
    await other.unroute(isDisconnect);
}

function takenOverNotice(page: Page): Locator {
    return page.getByRole('alertdialog', { name: 'Relic Hunters is open in another tab' });
}

async function expectWithdrawnInRoom(page: Page, link: string): Promise<void> {
    await expect(page.getByLabel('Room link', { exact: true })).toHaveValue(link);
    await expect(page.locator('.lobby-party-row')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Join as/ })).toBeEnabled();
}

function isSessionDisconnect(request: Request): boolean {
    return request.method() === 'POST' && /\/sessions\/[^/]+\/disconnect\/requests\//.test(request.url());
}

function readDisconnectedSessionId(request: Request): string {
    const sessionId = /\/sessions\/([^/]+)\/disconnect\//.exec(new URL(request.url()).pathname)?.[1];
    if (!sessionId) {
        throw new Error('Expected the disconnected session id');
    }
    return sessionId;
}

/** A body that is not a group snapshot with active sessions has no active session ids to read. */
function decodeActiveSessionIds(snapshot: unknown): string[] | undefined {
    if (
        typeof snapshot !== 'object' || snapshot === null || !('activeSessions' in snapshot) ||
        !Array.isArray(snapshot.activeSessions)
    ) {
        return undefined;
    }
    return snapshot.activeSessions.filter(isSessionPresence).map((session) => session.sessionId);
}

function isSessionPresence(value: unknown): value is { readonly sessionId: string; } {
    return typeof value === 'object' && value !== null && 'sessionId' in value && typeof value.sessionId === 'string';
}

function readRoomId(link: string): string {
    const roomId = new URLSearchParams(new URL(link).hash.slice('#rallar-room?'.length)).get('groupId');
    if (!roomId) {
        throw new Error('Expected the created expedition room reference');
    }
    return roomId;
}

async function joinTwoHunters(host: Page, guest: Page): Promise<string> {
    await registerRelicHunter(host, 'continuity-keeper');
    await host.getByRole('button', { name: 'New unlisted room', exact: true }).click();
    await waitForExpeditionScene(host);
    const link = await host.getByLabel('Room link', { exact: true }).inputValue();
    const roomId = readRoomId(link);
    await registerRelicHunter(guest, 'continuity-hunter');
    await guest.getByLabel('Room reference', { exact: true }).fill(roomId);
    await guest.getByRole('button', { name: 'Enter room', exact: true }).click();
    await waitForExpeditionScene(guest);
    await joinRelicHuntersWithKeeper(host, guest);
    return link;
}

/** Two sessions of one account join the same expedition, each as a hunter of its own. */
async function joinWithOneAccount(host: Page, guest: Page): Promise<string> {
    const credentials = await registerRelicHunter(host, 'same-account');
    await host.getByRole('button', { name: 'New unlisted room', exact: true }).click();
    await waitForExpeditionScene(host);
    const link = await host.getByLabel('Room link', { exact: true }).inputValue();
    await host.getByRole('button', { name: /Join as/ }).click();
    await guest.goto(link);
    await guest.getByLabel('Username', { exact: true }).fill(credentials.username);
    await guest.getByLabel('Password', { exact: true }).fill(credentials.password);
    await guest.getByRole('button', { name: 'Enter', exact: true }).click();
    await waitForExpeditionScene(guest);
    await guest.getByRole('button', { name: /Join as/ }).click();
    await expect(host.locator('.lobby-party-row')).toHaveCount(2);
    return link;
}
