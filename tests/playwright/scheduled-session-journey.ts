import { expect, type Browser, type Page, type Request } from '@playwright/test';
import { assertIdleViewReads } from './assert-idle-view-reads.ts';
import { localStartInput } from './local-start-input.ts';
import {
    clickArenaCanvas,
    joinRelicHuntersWithKeeper,
    openArenaOperations,
    prepareRoomPlayers,
    signInRoomPlayer,
    startAndVerifyRoomPlay
} from './room-player-journey.ts';

/** Exercise only visible SPA controls against the actual API and game authority. */
export async function scheduledSessionRecoveryJourney(host: Page, guest: Page, game: 'arena' | 'relic'): Promise<void> {
    await signInRoomPlayer(host, 'alice', game);
    await signInRoomPlayer(guest, 'bob', game);
    const session = await scheduleThroughControls(host, 20 * 60_000);
    await followSessionLink(guest, session.link, game);
    await observeUnreservedPreviewChange(host, guest, game);
    const guestPanel = guest.getByRole('region', { name: 'Scheduled sessions', exact: true });
    const hostPanel = host.getByRole('region', { name: 'Scheduled sessions', exact: true });
    await expect(guestPanel.getByRole('button', { name: 'Enter lobby', exact: true })).toBeDisabled();
    await guestPanel.getByRole('button', { name: 'Reserve a seat', exact: true }).click();
    await expect(guestPanel.getByRole('article', { name: 'Session details' })).toContainText('Your seat is reserved');
    await guest.reload();
    if (game === 'arena') {
        await openArenaOperations(guest);
    }
    await expect(guestPanel.getByRole('article', { name: 'Session details' })).toContainText('Your seat is reserved');
    await guestPanel.getByRole('button', { name: 'Cancel reservation', exact: true }).click();
    await expect(guestPanel.getByRole('button', { name: 'Reserve a seat', exact: true })).toBeEnabled();
    await guestPanel.getByRole('button', { name: 'Reserve a seat', exact: true }).click();
    await expect(guestPanel.getByRole('button', { name: 'Cancel reservation', exact: true })).toBeEnabled();
    await hostPanel.getByText('Change schedule', { exact: true }).click();
    const next = await localStartInput(host, 25 * 60_000);
    await hostPanel.getByLabel('New session start', { exact: true }).fill(next.input);
    await hostPanel.getByRole('button', { name: 'Reschedule session', exact: true }).click();
    await expect(guestPanel.getByRole('button', { name: 'Confirm new time', exact: true })).toBeEnabled({
        timeout: 30_000
    });
    await guest.reload();
    if (game === 'arena') {
        await openArenaOperations(guest);
    }
    await expect(guestPanel.getByRole('button', { name: 'Confirm new time', exact: true })).toBeEnabled();
    await guestPanel.getByRole('button', { name: 'Confirm new time', exact: true }).click();
    await expect(guestPanel.getByRole('article', { name: 'Session details' })).toContainText('Your seat is reserved');
    await hostPanel.getByText('Change schedule', { exact: true }).click();
    await hostPanel.getByRole('button', { name: 'Cancel session', exact: true }).click();
    await expect(guestPanel.getByRole('article', { name: 'Session details' })).toContainText(
        'This session was cancelled.',
        { timeout: 30_000 }
    );
    await expect(guestPanel.getByRole('button', { name: 'Enter lobby', exact: true })).toBeDisabled();
}

/** A share-link visitor receives updates before acquiring any reservation or room membership. */
async function observeUnreservedPreviewChange(host: Page, guest: Page, game: 'arena' | 'relic'): Promise<void> {
    const hostPanel = host.getByRole('region', { name: 'Scheduled sessions', exact: true });
    const guestPanel = guest.getByRole('region', { name: 'Scheduled sessions', exact: true });
    const previewName = await guestPanel.getByRole('article', { name: 'Session details' }).getByRole('heading')
        .innerText();
    const savedPreview = guestPanel.getByLabel('Your scheduled sessions', { exact: true })
        .getByRole('button', { name: previewName });
    await expect(savedPreview).toHaveCount(0);
    await expect(guestPanel).toContainText('Reserve a seat before entering.');
    await assertIdleViewReads(guest, 'sessions');
    const oldStart = await guestPanel.getByText(/^Starts /).innerText();
    await hostPanel.getByText('Change schedule', { exact: true }).click();
    const next = await localStartInput(host, 22 * 60_000);
    await hostPanel.getByLabel('New session start', { exact: true }).fill(next.input);
    await hostPanel.getByRole('button', { name: 'Reschedule session', exact: true }).click();
    await expect(guestPanel.getByText(/^Starts /)).not.toHaveText(oldStart);
    await expect(guestPanel.getByText(/^Starts /)).toHaveText(await hostPanel.getByText(/^Starts /).innerText());
    await expect(savedPreview).toHaveCount(0);
    await assertIdleViewReads(guest, 'sessions');
    const previewLink = guest.url();
    await guest.goto('about:blank');
    await hostPanel.getByText('Change schedule', { exact: true }).click();
    const whileAway = await localStartInput(host, 23 * 60_000);
    await hostPanel.getByLabel('New session start', { exact: true }).fill(whileAway.input);
    await hostPanel.getByRole('button', { name: 'Reschedule session', exact: true }).click();
    await followSessionLink(guest, previewLink, game);
    await expect(guestPanel.getByText(/^Starts /)).toHaveText(await hostPanel.getByText(/^Starts /).innerText());
    await expect(savedPreview).toHaveCount(0);
}

interface ScheduledPlayOptions {
    readonly liveStandby?: boolean;
    /** Holds back each of the host's session calls by this much from its start click on. */
    readonly sessionCallDelayMs?: number;
}

export async function scheduledSessionPlayJourney(
    host: Page,
    guest: Page,
    game: 'arena' | 'relic',
    { liveStandby = false, sessionCallDelayMs = 0 }: ScheduledPlayOptions = {}
): Promise<void> {
    const guestErrors: string[] = [];
    guest.on('pageerror', (error) => guestErrors.push(error.stack ?? error.message));
    await signInRoomPlayer(host, 'alice', game);
    await signInRoomPlayer(guest, 'bob', game);
    const session = await scheduleThroughControls(host, liveStandby ? 25_000 : 90_000, { liveStandby });
    await followSessionLink(guest, session.link, game);
    const guestPanel = guest.getByRole('region', { name: 'Scheduled sessions', exact: true });
    if (!liveStandby) {
        await guestPanel.getByRole('button', { name: 'Reserve a seat', exact: true }).click();
        await expect(guestPanel.getByRole('article', { name: 'Session details' })).toContainText(
            'Your seat is reserved'
        );
    }
    for (const page of [host, guest]) {
        const panel = page.getByRole('region', { name: 'Scheduled sessions', exact: true });
        await panel.getByRole('button', { name: 'Enter lobby', exact: true }).click();
        await expect(page.getByText(`Entered ${session.groupId}.`, { exact: true })).toBeVisible({ timeout: 30_000 });
    }
    await prepareRoomPlayers(host, guest, game);
    const startButton = game === 'arena'
        ? host.getByRole('button', { name: '1m', exact: true })
        : host.locator('.lobby-begin-btn');
    if (!liveStandby) {
        expect(Date.now()).toBeLessThan(session.startsAtEpochMs);
        await startButton.click();
        await expect(host.getByText('Wait until the scheduled start time before starting gameplay.', { exact: true }))
            .toBeVisible();
    }
    await expect.poll(() => Date.now(), { timeout: 120_000, intervals: [500] }).toBeGreaterThanOrEqual(
        session.startsAtEpochMs
    );
    await expect(startButton).toBeEnabled();
    if (sessionCallDelayMs > 0) {
        await delaySessionCalls(host, session.groupId, sessionCallDelayMs);
    }
    if (liveStandby) {
        const [sessionStart] = await Promise.all([
            host.waitForResponse((response) =>
                response.request().method() === 'POST' &&
                new URL(response.url()).pathname.includes('/groups/' + session.groupId + '/session/requests/') &&
                response.request().postDataJSON()?.action === 'start-session'
            ),
            startAndVerifyRoomPlay(host, guest, game),
            ...(sessionCallDelayMs > 0 ? [expectStartingUntilMatchRuns(host)] : [])
        ]);
        expect(sessionStart.ok()).toBe(true);
        expect(await readStandbyOpen(host, sessionStart.request())).toBe(false);
    }
    else {
        await startAndVerifyRoomPlay(host, guest, game);
    }
    if (game === 'arena') {
        await fireFirstShot(guest, guestErrors);
    }
}

/** What the server says of the session after the host's start, read as the host that sent it. */
async function readStandbyOpen(host: Page, sessionStart: Request): Promise<boolean> {
    const { authorization, 'x-client-id': clientId } = await sessionStart.allHeaders();
    const sessionUrl = sessionStart.url().replace(/\/requests\/[^/]+$/, '');
    const response = await host.request.get(sessionUrl, { headers: { authorization, 'x-client-id': clientId } });
    expect(response.ok()).toBe(true);
    return (await response.json()).standbyOpen;
}

async function delaySessionCalls(host: Page, groupId: string, delayMs: number): Promise<void> {
    await host.route((url) => url.pathname.includes(`/groups/${groupId}/session`), async (route) => {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        await route.continue();
    });
}

/** The start buttons stay off from the click until the match's clock runs. */
async function expectStartingUntilMatchRuns(host: Page): Promise<void> {
    const label = host.locator('.match-panel strong');
    await expect(label).toHaveText('Starting…');
    await expect(host.getByRole('button', { name: '1m', exact: true })).toBeDisabled();
    await expect(label).toHaveText(/^[01]:\d{2}$/, { timeout: 20_000 });
}

/** The shot counter reaches the page only while the scene draws and restarts with a new scene, so a failure names which. */
async function fireFirstShot(guest: Page, guestErrors: readonly string[]): Promise<void> {
    const canvas = guest.getByLabel('AR Eye Hunter gameplay canvas');
    await expect(canvas).toHaveAttribute('data-arena-avatar-count', /^[1-9]\d*$/, { timeout: 20_000 });
    const readShots = async () => Number(await canvas.getAttribute('data-arena-shot-sequence'));
    const shotsBefore = await readShots();
    const before = await readArenaPage(guest);
    await clickArenaCanvas(canvas, { x: 400, y: 200 });
    try {
        await expect.poll(readShots).toBeGreaterThan(shotsBefore);
    }
    catch (error) {
        const after = await readArenaPage(guest);
        throw new Error(
            `The guest's click counted no shot. ${JSON.stringify({ before, after, guestErrors }, undefined, 2)}`,
            { cause: error }
        );
    }
}

/** `drawing` is whether the scene writes its own ready mark again within two seconds of its removal. */
async function readArenaPage(page: Page) {
    return page.getByLabel('AR Eye Hunter gameplay canvas').evaluate(async (canvas: HTMLElement) => {
        delete canvas.dataset.arenaRuntimeReady;
        const deadlineMs = performance.now() + 2_000;
        while (canvas.dataset.arenaRuntimeReady === undefined && performance.now() < deadlineMs) {
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return {
            drawing: canvas.dataset.arenaRuntimeReady !== undefined,
            pointerDownCount: canvas.dataset.arenaPointerDownCount,
            matchId: canvas.dataset.arenaMatchId,
            playerIds: canvas.dataset.arenaPlayerIds,
            roomReady: canvas.parentElement?.dataset.roomReady,
            spectating: document.querySelector<HTMLElement>('[data-spectating]')?.dataset.spectating
        };
    });
}

export interface ScheduledSessionDestination {
    readonly link: string;
    readonly groupId: string;
    readonly startsAtEpochMs: number;
}

export async function scheduleThroughControls(
    page: Page,
    delayMs: number,
    options: { guestBooking?: boolean; liveStandby?: boolean; } = {}
): Promise<ScheduledSessionDestination> {
    const panel = page.getByRole('region', { name: 'Scheduled sessions', exact: true });
    await expect(panel).toBeVisible();
    await panel.getByText('Schedule a session', { exact: true }).click();
    const start = await localStartInput(page, delayMs);
    await panel.getByLabel('Session name', { exact: true }).fill(`Together ${Date.now()}`);
    await panel.getByLabel('Session start', { exact: true }).fill(start.input);
    await panel.getByLabel('Player seats', { exact: true }).fill('2');
    if (options.liveStandby) {
        await panel.getByLabel('Allow live standby', { exact: true }).check();
    }
    if (options.guestBooking) {
        await panel.getByLabel('Allow guest reservations').check();
    }
    await panel.getByRole('button', { name: 'Create scheduled session', exact: true }).click();
    const link = panel.getByLabel('Session share link', { exact: true });
    await expect(link).toHaveValue(/#rallar-session\?/);
    const value = await link.inputValue();
    const groupId = new URLSearchParams(new URL(value).hash.slice('#rallar-session?'.length)).get('groupId');
    if (!groupId) {
        throw new Error('Scheduled session did not expose its scoped room identity');
    }
    return { link: value, groupId, startsAtEpochMs: start.epochMs };
}

async function followSessionLink(page: Page, link: string, game: 'arena' | 'relic'): Promise<void> {
    await page.goto(link);
    if (game === 'arena') {
        await openArenaOperations(page);
    }
    await expect(page.getByRole('article', { name: 'Session details', exact: true })).toBeVisible();
}

interface GuestSessionBookingJourneyInput {
    readonly page: Page;
    readonly guest: Page;
    readonly browser: Browser;
    readonly game: 'arena' | 'relic';
}

export async function guestSessionBookingJourney(
    { page, guest, browser, game }: GuestSessionBookingJourneyInput
): Promise<void> {
    await signInRoomPlayer(page, 'alice', game);
    // The relic guest plays on from its claim, so its session starts within the test's time.
    const session = await scheduleThroughControls(page, game === 'relic' ? 90_000 : 300_000, { guestBooking: true });
    await guest.goto(session.link);
    if (game === 'arena') {
        await openArenaOperations(guest);
    }
    const booking = guest.getByRole('region', { name: 'Guest reservation' });
    await guest.route('**/session/guest/requests/*', async (route) => {
        await route.fetch();
        await route.abort();
    }, { times: 1 });
    await booking.getByRole('button', { name: 'Reserve as a guest' }).click();
    await expect(booking.getByRole('alert')).toBeVisible();
    await guest.reload();
    if (game === 'arena') {
        await openArenaOperations(guest);
    }
    await expect(booking).toContainText('Your lobby seat is reserved.');
    const other = await browser.newPage();
    try {
        await other.goto(session.link);
        if (game === 'arena') {
            await openArenaOperations(other);
        }
        await expect(other.getByRole('button', { name: 'Reserve as a guest' })).toBeDisabled();
        await expect(other.getByRole('button', { name: 'Claim my lobby seat' })).toHaveCount(0);
    }
    finally {
        await other.close();
    }
    const claim = booking.getByRole('button', { name: 'Claim my lobby seat' });
    const requests: string[] = [];
    const accountOnlyReads: string[] = [];
    guest.on('request', (request) => {
        const path = new URL(request.url()).pathname;
        if (/\/(?:group-directory|tournament|clients|groups)$/.test(path)) {
            accountOnlyReads.push(path);
        }
    });
    await guest.route('**/session/guest/requests/*', async (route) => {
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        requests.push(route.request().url());
        if (requests.length === 1) {
            await guest.evaluate(() => {
                const getItem = Storage.prototype.getItem;
                Storage.prototype.getItem = function (key: string) {
                    if (key === 'auth.session') {
                        throw new DOMException('Browser session storage temporarily unavailable', 'SecurityError');
                    }
                    return getItem.call(this, key);
                };
                window.addEventListener('restore-test-storage', () => {
                    Storage.prototype.getItem = getItem;
                }, { once: true });
            });
        }
        await route.fulfill({ response });
    });
    await claim.click();
    await expect(booking.getByRole('alert')).toContainText('Browser session storage temporarily unavailable');
    await guest.evaluate(() => {
        window.dispatchEvent(new Event('restore-test-storage'));
    });
    await claim.click();
    await expect(page.getByRole('region', { name: 'Scheduled sessions', exact: true })).toContainText(
        '0 of 2 player seats available.'
    );
    await expect(guest.getByText(`Entered ${session.groupId}.`, { exact: true })).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Logout', exact: true })).toBeVisible();
    const refresh = guest.waitForResponse((response) => {
        const path = new URL(response.url()).pathname;
        return response.request().method() === 'GET' &&
            (path.endsWith('/groups') || path.endsWith('/groups/' + session.groupId));
    });
    await guest.getByRole('button', { name: 'Refresh', exact: true }).click();
    expect((await refresh).status()).toBe(200);
    await expect(guest.getByRole('button', { name: 'Logout', exact: true })).toBeVisible();
    if (game === 'arena') {
        await expect(guest.getByRole('button', { name: 'Appoint this SPA' })).toBeDisabled();
    }
    expect(accountOnlyReads).toEqual([]);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toBe(requests[0]);
    await enterHostLobby(page, session.groupId, game);
    if (game === 'relic') {
        await playExpeditionAsGuestKeeper(guest, page, session.startsAtEpochMs);
    }
    await endGuestSeat(page);
    await expectSeatEndNotice(guest, game);
}

/** The guest joins first, so it leads: it starts, plans, moves the party on to the next round and then leaves. */
async function playExpeditionAsGuestKeeper(guest: Page, host: Page, startsAtEpochMs: number): Promise<void> {
    await joinRelicHuntersWithKeeper(guest, host);
    await expect(host.locator('.lobby-party-row').filter({ hasText: 'Guest 1' })).toHaveCount(1);
    await expect.poll(() => Date.now(), { timeout: 120_000, intervals: [500] }).toBeGreaterThanOrEqual(
        startsAtEpochMs
    );
    await startAndVerifyRoomPlay(guest, host, 'relic');
    await expect(guest.locator('#hud-ai')).toHaveCount(0);
    await expect(guest.getByRole('button', { name: 'Reset', exact: true })).toHaveCount(0);
    const leave = guest.getByRole('button', { name: 'Leave expedition', exact: true });
    await leave.click();
    await expect(leave).toHaveCount(0);
}

async function enterHostLobby(host: Page, groupId: string, game: 'arena' | 'relic'): Promise<void> {
    if (game === 'arena') {
        await openArenaOperations(host);
    }
    await host.getByRole('region', { name: 'Scheduled sessions', exact: true })
        .getByRole('button', { name: 'Enter lobby', exact: true }).click();
    await expect(host.getByText(`Entered ${groupId}.`, { exact: true })).toBeVisible({ timeout: 30_000 });
}

async function endGuestSeat(host: Page): Promise<void> {
    const moderation = host.getByRole('region', { name: 'Room moderation', exact: true });
    await moderation.getByRole('button', { name: /^Remove / }).click();
    await moderation.getByRole('button', { name: 'Confirm remove', exact: true }).click();
    await expect(moderation.getByRole('status')).toContainText('was removed');
}

/** The notice shows once the page has cleared what the session stored, which takes a slow machine seconds. */
async function expectSeatEndNotice(guest: Page, game: 'arena' | 'relic'): Promise<void> {
    const notice = guest.getByRole('alertdialog', { name: 'Your seat has ended', exact: true });
    await expect(notice).toContainText(
        `Your seat in this ${game === 'arena' ? 'arena' : 'expedition'} has ended. ` +
            'Open a new invitation or sign in to play again.',
        { timeout: 30_000 }
    );
    await notice.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(notice).toHaveCount(0);
    await expect(guest.getByLabel('Username', { exact: true })).toBeVisible();
}
