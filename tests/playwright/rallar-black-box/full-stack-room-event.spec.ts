import { delayGuestEventNotice } from './delay-guest-event-notice.ts';
import { assertIdleViewReads } from '../assert-idle-view-reads.ts';
import { controlRoomConnection } from './control-room-connection.ts';
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type { GroupRef } from '@shared/api/group-types.ts';
import { readFullStackConfig } from './full-stack-helpers.ts';

const config = readFullStackConfig();
const sharedWeb = '/@fs' + fileURLToPath(new URL('../../../packages/shared-web/browser/', import.meta.url));
const pageUrl = '/@fs' + fileURLToPath(new URL('../../../examples/room-scoreboard/index.html', import.meta.url));

async function openEvent(page: Page, lobby: GroupRef, entry: 'create' | 'return' | { invitationSecret: string } | { username: string; password: string }) {
    await page.goto(pageUrl);
    return page.evaluateHandle(async ({ lobby, entry, sharedWeb, apiBaseUrl }) => {
        const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(sharedWeb + 'rallar.ts');
        const { RallarRoomEvent }: typeof import('@shared-web/browser/rooms/events/rallar-room-event.ts') =
            await import(sharedWeb + 'rooms/events/rallar-room-event.ts');
        const { createRoomGuestSecret, redeemRoomGuestInvitation }: typeof import('@shared-web/browser/rooms/entry/redeem-guest-invitation.ts') =
            await import(sharedWeb + 'rooms/entry/redeem-guest-invitation.ts');
        rallar.configure({ apiBaseUrl });
        rallar.setDefaults({ applicationId: lobby.applicationId, workspaceId: lobby.workspaceId });
        if (typeof entry === 'object' && 'invitationSecret' in entry) {
            const access = await redeemRoomGuestInvitation(lobby, { guestSecret: createRoomGuestSecret(), invitationSecret: entry.invitationSecret }, { requestId: crypto.randomUUID() });
            await rallar.auth.activateGuest({ room: lobby, access, username: 'Guest' });
            await rallar.connect();
            await rallar.rooms.join(lobby, { presenceOnly: true });
        } else {
            await rallar.auth.login(typeof entry === 'object' ? entry : { username: 'admin', password: 'admin' });
            await rallar.connect();
            if (entry === 'create') {
                await rallar.rooms.createAndSwitch({ ...lobby, displayName: 'Pickup event', joinMode: 'invite-only', directoryListing: 'unlisted' });
            } else {
                if (typeof entry === 'object') await rallar.rooms.acceptInvite(lobby);
                await rallar.rooms.join(lobby, { presenceOnly: true });
            }
        }
        const event = new RallarRoomEvent(rallar, lobby);
        await event.start();
        return { event, rallar, createRoomGuestSecret };
    }, { lobby, entry, sharedWeb, apiBaseUrl: config.apiBaseUrl });
}

test('temporary friends consent to one party, independently enter their court and recover a missed removal', async ({ page, browser, baseURL }) => {
    test.skip(!config.enabled, config.skipReason);
    const lobby = { applicationId: 'club', workspaceId: crypto.randomUUID(), groupId: 'lounge' };
    const operator = await openEvent(page, lobby, 'create');
    const invitation = await operator.evaluate(async ({ event, rallar, createRoomGuestSecret }, { lobby, invitationModule }) => {
        const { hashRoomInvitationSecret }: typeof import('@shared/api/room-guests/invitation.ts') = await import(invitationModule);
        const secret = createRoomGuestSecret();
        const verifier = await hashRoomInvitationSecret(secret);
        await rallar.rooms.update({ roomRef: lobby, guestInvitationVerifier: verifier });
        await event.act({ action: 'create', courts: [{ groupId: 'first', capacity: 2 }, { groupId: 'second', capacity: 2 }],
            closesAt: Date.now() + 120_000 });
        if (event.getState().error) throw new Error(event.getState().error!);
        return secret;
    }, { lobby, invitationModule: '/@fs' + fileURLToPath(new URL('../../../packages/shared/api/room-guests/invitation.ts', import.meta.url)) });
    const guestPage = await browser.newPage({ baseURL });
    const friendPage = await browser.newPage({ baseURL });
    try {
        const guest = await openEvent(guestPage, lobby, { invitationSecret: invitation });
        const guestId = await guest.evaluate(({ rallar }) => rallar.session()!.clientId);
        const friend = await openEvent(friendPage, lobby, { invitationSecret: invitation });
        const friendId = await friend.evaluate(({ rallar }) => rallar.session()!.clientId);
        await guest.evaluate(({ event }, players) => event.act({ action: 'propose', players, partyId: 'friends' }), [guestId, friendId]);
        await expect.poll(() => friend.evaluate(({ event }) => event.getState().view?.proposals[0]?.id)).toBe('friends');
        expect(await guest.evaluate(({ event }) => event.getState().view?.offer)).toBeNull();
        await friend.evaluate(async ({ event }) => {
            const proposal = event.getState().view!.proposals[0];
            await event.act({ action: 'accept', partyId: proposal.id, proposalRevision: proposal.proposalRevision });
            if (event.getState().error) throw new Error(event.getState().error!);
        });
        await expect.poll(() => guest.evaluate(({ event }) => event.getState().view?.offer?.groupId)).toBe('first');
        await guest.evaluate(({ event }) => event.enterCourt());
        expect(await friend.evaluate(({ rallar }) => rallar.rooms.selected()?.groupId)).toBe('lounge');
        await friend.evaluate(({ event }) => event.enterCourt());
        expect(await friend.evaluate(({ rallar }) => [rallar.session()!.clientId, rallar.rooms.selected()?.groupId])).toEqual([friendId, 'first']);
        await expect.poll(() => guest.evaluate(({ rallar }) => rallar.rooms.selected()?.groupId)).toBe('first');
        expect(await guest.evaluate(({ rallar }) => rallar.session()!.clientId)).toBe(guestId);
        await guest.evaluate(({ event }) => event.returnToLobby());
        await expect.poll(() => guest.evaluate(({ rallar }) => rallar.rooms.selected()?.groupId)).toBe('lounge');
        await guestPage.context().setOffline(true);
        await guest.evaluate(({ rallar }) => rallar.disconnect());
        await operator.evaluate(({ event }) => event.act({ action: 'release', groupId: 'first', occurrence: 1, requeue: true }));
        await guestPage.context().setOffline(false);
        await guest.evaluate(({ rallar }) => rallar.connect().then(() => undefined));
        await expect.poll(() => guest.evaluate(({ event }) => event.getState().view?.offer?.occurrence)).toBe(2);
        await guest.evaluate(({ event }) => event.stop());
        await operator.evaluate(({ event }, targetId) => event.act({ action: 'remove', targetId }), guestId);
        await guest.evaluate(({ event }) => event.start());
        // The guest's own refused read and the end of the session come in either order (D1312).
        await expect.poll(() => guest.evaluate(({ event }) => event.getState()))
            .toMatchObject({ view: null, error: 'Your seat has ended. Open a new invitation or sign in to continue.' });
        await guest.evaluate(({ event }) => {
            event.stop();
            return event.start();
        });
        expect(await guest.evaluate(({ event }) => event.getState().error)).toContain('Your seat has ended.');
    } finally {
        await Promise.all([guestPage.close(), friendPage.close()]);
    }
});

test('a signed-in player re-enters their claimed court from a second browser', async ({ page, browser, baseURL }) => {
    test.skip(!config.enabled, config.skipReason);
    const lobby = { applicationId: 'club', workspaceId: crypto.randomUUID(), groupId: 'lounge' };
    const first = await openEvent(page, lobby, 'create');
    const assignment = await first.evaluate(async ({ event, rallar }) => {
        await event.act({ action: 'create', courts: [{ groupId: 'court', capacity: 1 }], closesAt: Date.now() + 120_000 });
        await event.act({ action: 'propose', players: [rallar.session()!.clientId], partyId: 'solo' });
        await event.enterCourt();
        return event.getState().view?.offer;
    });
    expect(assignment).toMatchObject({ groupId: 'court', deadline: null });

    await first.evaluate(({ rallar }) => rallar.disconnect());
    const returningPage = await browser.newPage({ baseURL });
    try {
        const returning = await openEvent(returningPage, lobby, 'return');
        expect(await returning.evaluate(({ event }) => event.getState().view?.offer)).toEqual(assignment);
        await returning.evaluate(({ event }) => event.enterCourt());
        expect(await returning.evaluate(({ rallar }) => rallar.rooms.selected()?.groupId)).toBe('court');
        expect(await returning.evaluate(({ event }) => event.getState().view?.offer)).toEqual(assignment);
    } finally {
        await returningPage.close();
    }
});

test('a guest retries a committed queue request on the same page, and joining again drops their expired court alert', async ({ page, browser, baseURL }) => {
    test.skip(!config.enabled, config.skipReason);
    const lobby = { applicationId: 'club', workspaceId: crypto.randomUUID(), groupId: 'pickup' };
    const operator = await openEvent(page, lobby, 'create');
    const invitationSecret = await operator.evaluate(async ({ event, rallar, createRoomGuestSecret }, { lobby, invitationModule }) => {
        const { hashRoomInvitationSecret }: typeof import('@shared/api/room-guests/invitation.ts') = await import(invitationModule);
        const secret = createRoomGuestSecret();
        await rallar.rooms.update({ roomRef: lobby, guestInvitationVerifier: await hashRoomInvitationSecret(secret) });
        await event.act({ action: 'create', courts: [{ groupId: 'east', capacity: 1 }], closesAt: Date.now() + 120_000 });
        return secret;
    }, { lobby, invitationModule: '/@fs' + fileURLToPath(new URL('../../../packages/shared/api/room-guests/invitation.ts', import.meta.url)) });
    const guest = await browser.newPage({ baseURL });
    try {
        await guest.route('**/api/room-event-alerts/public-key', route => route.fulfill({ status: 503 }));
        await guest.route('**/event.json', route => route.fulfill({ json: { lobby, invitationSecret, apiBaseUrl: config.apiBaseUrl } }));
        const exampleUrl = '/@fs' + fileURLToPath(new URL('../../../examples/pickup-event/index.html', import.meta.url));
        await guest.goto(exampleUrl);
        await expect(guest.getByText('Alerts are unavailable in this browser. You can still join the queue.')).toBeVisible({ timeout: 3000 });
        await guest.getByRole('button', { name: 'Join event' }).click();
        const queueAttempts: { path: string; body: object }[] = [];
        await guest.route('**/event/requests/*', async route => {
            const request = route.request();
            const body = request.postDataJSON();
            if (body.action !== 'propose') return route.continue();
            queueAttempts.push({ path: new URL(request.url()).pathname, body });
            if (queueAttempts.length > 1) return route.continue();
            const committed = await route.fetch();
            expect(committed.ok()).toBe(true);
            await route.abort('failed');
        });
        await guest.getByRole('button', { name: 'Join queue' }).click();
        const retry = guest.getByRole('button', { name: 'Retry last action' });
        await expect(retry).toBeVisible({ timeout: 3000 });
        // The committed request's view refresh moves the retry button; click only once the page has settled.
        await expect(guest.getByRole('status')).toHaveText('Your court is ready: east');
        await expect(guest.getByRole('button', { name: 'Enter east' })).toBeDisabled();
        await expect(guest.locator('#queue:visible, #enter:visible')).toBeDisabled();
        await retry.click();
        await expect(retry).toBeHidden();
        await expect.poll(() => queueAttempts.length).toBe(2);
        await expect(guest.getByRole('button', { name: 'Enter east' })).toBeEnabled();
        expect(queueAttempts[1]).toEqual(queueAttempts[0]);
        const allocation = await operator.evaluate(async ({ event }) => {
            const roster = event.organizerView();
            await roster.start();
            try { return roster.getState().view?.courts.map(court => ({ occurrence: court.occurrence, seats: court.seats.length })); }
            finally { roster.stop(); }
        });
        expect(allocation).toEqual([{ occurrence: 1, seats: 1 }]);
        await expect(guest.getByRole('button', { name: 'Enter east' })).toBeVisible();
        const alert = { type:'rallar-court-ready', lobby, offerRevision:2, tag:'a'.repeat(32) };
        const launch = exampleUrl + '#' + new URLSearchParams({courtAlert:JSON.stringify(alert)});
        await guest.goto(launch);
        // An installed app can reuse its open window and only change the fragment.
        await expect(guest.getByRole('status')).toHaveText('Your court is ready: east');
        await expect(guest.getByRole('button', { name: 'Enter east' })).toBeVisible();
        await operator.evaluate(({ event }) => event.act({action:'release',groupId:'east',occurrence:1,requeue:false}));
        await expect(guest.getByRole('status')).toContainText('Your earlier offer has expired.', { timeout: 3000 });
        const alertModule = sharedWeb + 'rooms/events/court-alert-click.ts';
        const click = await guest.evaluate(async ({ alertModule, exampleUrl, alert }) => {
            const { openCourtAlertClick, readCourtAlertClick }: typeof import('@shared-web/browser/rooms/events/court-alert-click.ts') = await import(alertModule);
            const scope = new URL('./', new URL(exampleUrl, location.origin)).href;
            const wake: string[] = [];
            await openCourtAlertClick({
                scope, storage: caches, message: alert,
                openWindow: async () => { throw new Error('The installed window already exists.'); },
                windows: async () => [{ url: scope, focus: async () => { wake.push('focused'); return {}; },
                    postMessage: message => { wake.push(message); } }]
            });
            return { wake, otherEvent: await readCourtAlertClick(caches, scope, { ...alert.lobby, groupId: 'other' }) };
        }, { alertModule, exampleUrl, alert: { ...alert, type: 'rallar-court-ready' as const } });
        expect(click).toEqual({ wake: ['rallar:court-alert-opened', 'focused'], otherEvent: null });
        await guest.goto(exampleUrl);
        await guest.reload();
        await expect(guest.getByRole('status')).toContainText('Your earlier offer has expired.');
        await guest.getByRole('button', {name:'Join queue'}).click();
        // The offer can show before the page has dropped the old alert; without its sentence the alert is gone.
        await expect(guest.getByRole('status')).toHaveText('Your court is ready: east');
        await guest.reload();
        await expect(guest.getByRole('status')).toHaveText('Your court is ready: east');
        await operator.evaluate(async ({ event }) => {
            await event.refresh();
            const { occurrence } = event.getState().view!.courts[0];
            await event.act({ action: 'release', groupId: 'east', occurrence, requeue: false });
        });
        await expect(guest.getByRole('status')).toHaveText('Ready to join the queue.');
        await guest.evaluate(alert => { location.hash = new URLSearchParams({ courtAlert: JSON.stringify(alert) }).toString(); }, alert);
        await expect(guest.getByRole('status')).toHaveText('Your earlier offer has expired. Ready to join the queue.');
        // A refused view read gives up a lost queue request, so the retry of a later action leaves the alert alone.
        await operator.evaluate(({ event, rallar }) => event.act({ action: 'propose', players: [rallar.session()!.clientId], partyId: 'operator' }));
        queueAttempts.length = 0;
        await guest.route('**/event', route => route.fulfill({ status: 403, json: {} }), { times: 1 });
        await guest.getByRole('button', { name: 'Join queue' }).click();
        await expect(guest.getByRole('status')).toHaveText('Recovering your event…');
        await expect(retry).toBeHidden();
        await guest.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await expect(guest.getByRole('status')).toHaveText('Your earlier offer has expired. Waiting for a court.');
        await guest.route('**/event/requests/*', async route => {
            await route.fetch();
            await route.abort('failed');
        }, { times: 1 });
        await guest.getByRole('button', { name: 'Leave queue' }).click();
        await expect(guest.getByRole('status')).toHaveText('Your earlier offer has expired. Ready to join the queue.');
        await retry.click();
        await expect(retry).toBeHidden();
        await expect(guest.getByRole('button', { name: 'Join queue' })).toBeEnabled();
        await expect(guest.getByRole('status')).toHaveText('Your earlier offer has expired. Ready to join the queue.');
        await operator.evaluate(async ({ event }) => {
            await event.refresh();
            await event.act({ action: 'release', groupId: 'east', occurrence: event.getState().view!.courts[0].occurrence, requeue: false });
        });
        queueAttempts.length = 0;
        await guest.getByRole('button', { name: 'Join queue' }).click();
        // The committed request's view refresh moves the retry button; click only once the page has settled.
        await expect(guest.getByRole('status')).toHaveText('Your earlier offer has expired. Your court is ready: east');
        await retry.click();
        await expect.poll(() => queueAttempts.length).toBe(2);
        await expect(guest.getByRole('status')).toHaveText('Your court is ready: east');
        await operator.evaluate(async ({ event }) => {
            const roster = event.organizerView();
            await roster.start();
            const targetId = roster.getState().view!.courts[0].seats[0].principalId;
            roster.stop();
            await event.act({ action: 'remove', targetId });
        });
        await expect(guest.getByRole('alert')).toHaveText('Your seat has ended. Open a new invitation or sign in to continue.');
        await expect(guest.getByRole('status')).toHaveText('Event unavailable.');
    } finally { await guest.close(); }
});

test('a bare Home Screen launch recovers an expired personal offer after another player claims', async ({ page, browser, baseURL }) => {
    test.skip(!config.enabled, config.skipReason);
    const lobby = { applicationId: 'club', workspaceId: crypto.randomUUID(), groupId: 'pickup' };
    const host = await openEvent(page, lobby, 'create');
    const invitationSecret = await host.evaluate(async ({ event, rallar, createRoomGuestSecret }, { lobby, invitationModule }) => {
        const { hashRoomInvitationSecret }: typeof import('@shared/api/room-guests/invitation.ts') = await import(invitationModule);
        const secret = createRoomGuestSecret();
        await rallar.rooms.update({ roomRef: lobby, guestInvitationVerifier: await hashRoomInvitationSecret(secret) });
        await event.act({ action: 'create', courts: [{ groupId: 'east', capacity: 1 }], claimWindowMs: 4000, closesAt: Date.now() + 120_000 });
        await event.act({ action: 'propose', partyId: 'host', players: [rallar.session()!.clientId] });
        await event.enterCourt();
        return secret;
    }, { lobby, invitationModule: '/@fs' + fileURLToPath(new URL('../../../packages/shared/api/room-guests/invitation.ts', import.meta.url)) });
    const guest = await browser.newContext({ baseURL });
    const exampleUrl = '/@fs' + fileURLToPath(new URL('../../../examples/pickup-event/index.html', import.meta.url));
    try {
        await guest.route('**/event.json', route => route.fulfill({ json: { lobby, invitationSecret, apiBaseUrl: config.apiBaseUrl } }));
        const first = await guest.newPage();
        await first.goto(exampleUrl);
        await first.getByRole('button', { name: 'Join event' }).click();
        await first.getByRole('button', { name: 'Join queue' }).click();
        await expect(first.getByRole('status')).toHaveText('Waiting for a court.');
        await first.close();
        await host.evaluate(({ event }) => event.act({ action: 'release', groupId: 'east', occurrence: 1, requeue: true }));
        await expect.poll(() => host.evaluate(({ event }) => event.getState().view?.offer?.occurrence), { timeout: 15000 }).toBe(3);
        await host.evaluate(({ event }) => event.enterCourt());
        const successor = await host.evaluate(({ event }) => event.getState().view?.offer);
        expect(successor).toMatchObject({ occurrence: 3, deadline: null });
        const restored = await guest.newPage();
        await restored.goto(exampleUrl);
        await expect(restored.getByRole('status')).toHaveText('Your earlier offer has expired. Ready to join the queue.', { timeout: 5000 });
        await restored.getByRole('button', { name: 'Join queue' }).click();
        await expect(restored.getByRole('status')).toHaveText('Waiting for a court.');
        expect(await host.evaluate(async ({ event }) => { await event.refresh(); return event.getState().view?.offer; })).toEqual(successor);
    } finally { await guest.close(); }
});

test('organizer follows the other court from their own court and recovers a missed expiry', async ({ page, browser, baseURL }) => {
    test.skip(!config.enabled, config.skipReason);
    const lobby = { applicationId: 'club', workspaceId: crypto.randomUUID(), groupId: 'pickup' };
    const connection = await controlRoomConnection(page, config.apiBaseUrl);
    const host = await openEvent(page, lobby, 'create');
    const invitation = await host.evaluate(async ({ event, rallar, createRoomGuestSecret }, { lobby, invitationModule }) => {
        const { hashRoomInvitationSecret }: typeof import('@shared/api/room-guests/invitation.ts') = await import(invitationModule);
        const secret = createRoomGuestSecret();
        await rallar.rooms.update({ roomRef: lobby, guestInvitationVerifier: await hashRoomInvitationSecret(secret) });
        await event.act({ action: 'create', courts: [{ groupId: 'north', capacity: 1 }, { groupId: 'south', capacity: 2 }],
            closesAt: Date.now() + 120_000, claimWindowMs: 12_000 });
        await event.act({ action: 'propose', partyId: 'operator', players: [rallar.session()!.clientId] });
        await event.enterCourt();
        return secret;
    }, { lobby, invitationModule: '/@fs' + fileURLToPath(new URL('../../../packages/shared/api/room-guests/invitation.ts', import.meta.url)) });
    const playerPage = await browser.newPage({ baseURL });
    const waitingPage = await browser.newPage({ baseURL });
    try {
        const player = await openEvent(playerPage, lobby, { invitationSecret: invitation });
        const waiting = await openEvent(waitingPage, lobby, { invitationSecret: invitation });
        await page.getByLabel('Event lobby').fill(lobby.groupId);
        await page.getByRole('button', { name: 'Watch event' }).click();
        const roster = page.getByRole('region', { name: 'Organizer roster' });
        await expect(roster).toContainText('north');
        await player.evaluate(async ({ event, rallar }) => {
            await event.act({ action: 'propose', partyId: 'runners', players: [rallar.session()!.clientId] });
            await event.enterCourt();
        });
        await expect(roster).toContainText('runners');
        await waiting.evaluate(({ event, rallar }) => event.act({ action: 'propose', partyId: 'waiting-player', players: [rallar.session()!.clientId] }));
        await expect(roster).toContainText('waiting-player');
        await connection.disconnect();
        await expect.poll(() => waiting.evaluate(({ event }) => event.getState().view?.offer), { timeout: 25_000 }).toBeNull();
        await connection.reconnect();
        await expect(roster).not.toContainText('waiting-player');
        await expect(roster).toContainText('runners');
        expect(await host.evaluate(({ rallar }) => rallar.rooms.selected()?.groupId)).toBe('north');
    } finally {
        await Promise.all([playerPage.close(), waitingPage.close()]);
    }
});

test('accepting handover on a second court recovers control after the original organizer disconnects', async ({ page, browser, baseURL }) => {
    test.skip(!config.enabled, config.skipReason);
    const lobby = { applicationId: 'club', workspaceId: crypto.randomUUID(), groupId: 'pickup' };
    const connection = await controlRoomConnection(page, config.apiBaseUrl);
    const original = await openEvent(page, lobby, 'create');
    const recipientPage = await browser.newPage({ baseURL });
    try {
        await original.evaluate(({ rallar }, { lobby, recipient }) => rallar.rooms.invite(lobby, recipient), { lobby, recipient: config.userB.clientId });
        const recipient = await openEvent(recipientPage, lobby, { username: config.userB.username, password: config.userB.password });
        await original.evaluate(({ event }) => event.act({ action: 'create', courts: [
            { groupId: 'north', capacity: 1 }, { groupId: 'south', capacity: 1 }
        ], closesAt: Date.now() + 180_000 }));
        for (const player of [original, recipient]) {
            await player.evaluate(async ({ event, rallar }) => {
                const id = rallar.session()!.clientId;
                await event.act({ action: 'propose', partyId: id, players: [id] });
                await event.enterCourt();
            });
        }
        const court = { ...lobby, groupId: 'north' };
        const clock = await original.evaluate(async ({ rallar }, court) => {
            const director = await rallar.director.appoint(court);
            await rallar.rooms.changeClock(court, { operation: 'start', expectedDirectorEpoch: director.appointment!.epoch,
                expectedRevision: 0, name: 'match', durationMs: 120_000 }, crypto.randomUUID());
            return rallar.rooms.readClock(court, 'match');
        }, court);
        expect(clock).toMatchObject({ revision: 1, status: 'running' });
        for (const client of [page, recipientPage]) {
            await client.getByLabel('Event lobby').fill(lobby.groupId);
            await client.getByRole('button', { name: 'Watch event' }).click();
        }
        const roster = page.getByRole('region', { name: 'Organizer roster' });
        await expect(roster).toContainText('south');
        await page.getByLabel('Next organizer').selectOption(config.userB.clientId);
        await page.getByRole('button', { name: 'Offer handover' }).click();
        const accept = recipientPage.getByRole('button', { name: 'Accept handover' });
        await expect(accept).toBeVisible();
        await connection.disconnect();
        await accept.click();
        const nextRoster = recipientPage.getByRole('region', { name: 'Organizer roster' });
        await expect(nextRoster).toContainText('north');
        await expect(nextRoster).toContainText('south');
        expect(await recipient.evaluate(({ rallar }) => rallar.rooms.selected()?.groupId)).toBe('south');
        await connection.reconnect();
        await expect(roster).not.toContainText('south');
        expect(await original.evaluate(({ rallar }, court) => rallar.rooms.readClock(court, 'match'), court)).toEqual(clock);
        await original.evaluate(({ event }) => event.act({ action: 'close' }));
        await expect.poll(() => original.evaluate(({ event }) => event.getState().error)).toBeTruthy();
        expect(await recipient.evaluate(async ({ event }) => {
            await event.refresh();
            return event.getState().view?.closed;
        })).toBe(false);
    } finally { await recipientPage.close(); }
});

test('staff on another court can recover only after the last organizer session leaves', async ({ page, browser, baseURL }) => {
    test.skip(!config.enabled, config.skipReason);
    test.setTimeout(120_000);
    const lobby = { applicationId: 'club', workspaceId: crypto.randomUUID(), groupId: 'pickup' };
    const organizer = await openEvent(page, lobby, 'create');
    const secondOrganizer = await browser.newPage({ baseURL });
    const staffPage = await browser.newPage({ baseURL });
    try {
        const reserveSession = await openEvent(secondOrganizer, lobby, 'return');
        await organizer.evaluate(({ rallar }, { lobby, staffId }) => rallar.rooms.invite(lobby, staffId), {
            lobby, staffId: config.userB.clientId
        });
        const staff = await openEvent(staffPage, lobby, config.userB);
        const creationError = await organizer.evaluate(async ({ event }, replacementId) => {
            await event.act({
                action: 'create', courts: [{ groupId: 'north', capacity: 1 }, { groupId: 'south', capacity: 1 }],
                closesAt: Date.now() + 180_000,
                organizerRecovery: { replacementId, deputyId: null, graceMs: 1_000, tierWindowMs: 1_000 }
            });
            return event.getState().error;
        }, config.userB.clientId);
        expect(creationError).toBeFalsy();
        for (const player of [organizer, staff]) {
            await player.evaluate(async ({ event, rallar }) => {
                const id = rallar.session()!.clientId;
                await event.act({ action: 'propose', partyId: id, players: [id] });
                await event.enterCourt();
            });
        }
        await staffPage.getByLabel('Event lobby').fill(lobby.groupId);
        await staffPage.getByRole('button', { name: 'Watch event' }).click();
        await expect.poll(() => staff.evaluate(({ rallar }) => rallar.rooms.selected()?.groupId)).toBe('south');
        await organizer.evaluate(({ rallar }) => rallar.disconnect());
        await page.close();
        // Wait until the first court really lost its organizer session, then cross the entire grace period.
        // The live organizer in the lobby alone must keep this staff member from acquiring control.
        await expect.poll(() => reserveSession.evaluate(async ({ rallar }, { lobby, apiBaseUrl }) => {
            const session = rallar.session()!;
            const response = await fetch(apiBaseUrl + '/api/state/apps/' + lobby.applicationId + '/workspaces/' + lobby.workspaceId + '/groups/north', {
                headers: { authorization: 'Bearer ' + session.accessToken, 'x-client-id': session.clientId }
            });
            if (!response.ok) throw new Error('Court snapshot failed: ' + response.status);
            const snapshot = await response.json();
            return snapshot.activeSessions.some((row: { principalId: string }) => row.principalId === session.clientId);
        }, { lobby, apiBaseUrl: config.apiBaseUrl }), { timeout: 75_000 }).toBe(false);
        await new Promise(resolve => setTimeout(resolve, 1_100));
        await staff.evaluate(({ event }) => event.refresh());
        const claim = staffPage.getByRole('button', { name: 'Take over event' });
        await expect(claim).toBeHidden();
        expect(await staff.evaluate(({ event }) => event.getState().view?.recoveryClaim)).toBeUndefined();
        await secondOrganizer.close();
        await expect(claim).toBeVisible({ timeout: 75_000 });
        await claim.click();
        await expect(staffPage.getByRole('region', { name: 'Organizer roster' })).toContainText('north');
        expect(await staff.evaluate(({ rallar }) => rallar.rooms.selected()?.groupId)).toBe('south');
    } finally {
        await Promise.all([secondOrganizer.close(), staffPage.close()]);
    }
});

for (const oldBrowser of ['open', 'closed', 'open with an idle recipient']) {
    test('a pickup guest moves a waiting place and recovers a lost offer redemption with the original browser ' + oldBrowser, async ({ page, browser, baseURL }) => {
        test.skip(!config.enabled, config.skipReason);
        const lobby = { applicationId: 'club', workspaceId: crypto.randomUUID(), groupId: 'pickup' };
        const operator = await openEvent(page, lobby, 'create');
        const invitationSecret = await operator.evaluate(async ({ event, rallar, createRoomGuestSecret }, { lobby, invitationModule, capacity }) => {
            const { hashRoomInvitationSecret }: typeof import('@shared/api/room-guests/invitation.ts') = await import(invitationModule);
            const secret = createRoomGuestSecret();
            await rallar.rooms.update({ roomRef: lobby, maxMembers: capacity });
            await rallar.rooms.update({ roomRef: lobby, guestInvitationVerifier: await hashRoomInvitationSecret(secret) });
            await event.act({ action: 'create', courts: [{ groupId: 'east', capacity: 1 }], claimWindowMs: 90_000, closesAt: Date.now() + 240_000 });
            await event.act({ action: 'propose', partyId: 'host', players: [rallar.session()!.clientId] });
            await event.enterCourt();
            return secret;
        }, { lobby, capacity: oldBrowser === 'open with an idle recipient' ? 3 : 2, invitationModule: '/@fs' + fileURLToPath(new URL('../../../packages/shared/api/room-guests/invitation.ts', import.meta.url)) });
        const source = await browser.newPage({ baseURL });
        const receiving = await browser.newPage({ baseURL });
        const exampleUrl = '/@fs' + fileURLToPath(new URL('../../../examples/pickup-event/index.html', import.meta.url));
        try {
            const settleNotice = oldBrowser === 'closed' ? undefined : await delayGuestEventNotice(
                oldBrowser === 'open' ? source : receiving, config.apiBaseUrl,
                oldBrowser === 'open' ? 'issue-transfer' : 'redeem-transfer');
            // Model an installed browser that can prompt. No real push provider is contacted by this fixture.
            await receiving.route('**/api/room-event-alerts/public-key', route => route.fulfill({ json: { publicKey: 'B' + 'A'.repeat(86) } }));
            await receiving.addInitScript(() => {
                Object.defineProperty(navigator.serviceWorker, 'register', { value: async () => ({
                    update: async () => {}, active: { state: 'activated' }
                }) });
                Object.defineProperty(Notification, 'requestPermission', { value: async () => {
                    document.documentElement.dataset.permissionRequests = String(Number(document.documentElement.dataset.permissionRequests ?? 0) + 1);
                    return 'denied';
                } });
            });
            for (const device of [source, receiving]) {
                await device.route('**/event.json', route => route.fulfill({ json: { lobby, invitationSecret, apiBaseUrl: config.apiBaseUrl } }));
                await device.goto(exampleUrl);
            }
            if (oldBrowser === 'open with an idle recipient') {
                await receiving.getByRole('button', { name: 'Join event' }).click();
                await receiving.getByRole('button', { name: 'Join queue' }).click();
                await expect(receiving.getByRole('status')).toHaveText('Waiting for a court.');
                await receiving.getByRole('button', { name: 'Leave queue' }).click();
                await expect(receiving.getByRole('status')).toHaveText('Ready to join the queue.');
            }
            await source.getByRole('button', { name: 'Join event' }).click();
            await source.getByRole('button', { name: 'Join queue' }).click();
            await expect(source.getByRole('status')).toHaveText('Waiting for a court.');
            await source.getByRole('button', { name: 'Get transfer code' }).click();
            await expect(source.getByLabel('Your transfer code')).toBeVisible();
            const code = await source.getByLabel('Your transfer code').inputValue();
            expect(code.length).toBe(12);
            if (oldBrowser === 'open') {
                await settleNotice!();
                await assertIdleViewReads(source, 'guest-event');
            }
            await operator.evaluate(({ event }) => event.act({ action: 'release', groupId: 'east', occurrence: 1, requeue: false }));
            await expect(source.getByRole('status')).toHaveText('Your court is ready: east');
            if (oldBrowser === 'closed') await source.goto('about:blank');
            if (oldBrowser === 'open with an idle recipient') {
                await expect(receiving.getByLabel('Enter transfer code')).toBeVisible();
                await receiving.getByLabel('Enter transfer code').fill(code);
                await receiving.getByRole('button', { name: 'Transfer my place' }).click();
                await expect(receiving.getByRole('status')).toHaveText('Your court is ready: east');
                await settleNotice!();
                await assertIdleViewReads(receiving, 'guest-event');
                let alertReads = 0;
                receiving.on('request', request => {
                    if (request.method() === 'GET' && new URL(request.url()).pathname.endsWith('/event')) alertReads++;
                });
                const previousOffer = { type: 'rallar-court-ready', lobby, offerRevision: 1, tag: 'a'.repeat(32) };
                await receiving.evaluate(alert => { location.hash = new URLSearchParams({ courtAlert: JSON.stringify(alert) }).toString(); }, previousOffer);
                await expect(receiving.getByRole('status')).toContainText('Your earlier offer has expired.');
                expect(alertReads).toBe(1);
                await receiving.getByRole('button', { name: 'Enter east' }).click();
                await expect(receiving.getByRole('status')).toHaveText('Court assigned: east');
                await expect(source.getByRole('status')).toContainText('Your place moved to another browser.');
                return;
            }
            const attempts: string[] = [];
            await receiving.route('**/event/guest/requests/*', async route => {
                attempts.push(new URL(route.request().url()).pathname);
                if (attempts.length > 1) return route.continue();
                expect((await route.fetch()).ok()).toBe(true);
                await route.abort('failed');
            });
            await receiving.getByLabel('Enter transfer code').fill(code);
            await receiving.getByRole('button', { name: 'Transfer my place' }).click();
            await expect.poll(() => attempts.length).toBe(1);
            await expect(receiving.getByRole('alert')).not.toBeEmpty();
            if (oldBrowser === 'open') await expect(source.getByRole('status')).toContainText('Your place moved to another browser.');
            await receiving.reload();
            await receiving.getByLabel('Enter transfer code').fill(code);
            await receiving.getByRole('button', { name: 'Transfer my place' }).click();
            await expect(receiving.getByRole('status')).toHaveText('Your court is ready: east');
            expect(attempts).toHaveLength(2);
            expect(attempts[1]).toBe(attempts[0]);
            const alert = { type:'rallar-court-ready', lobby, offerRevision: 2, tag:'a'.repeat(32) };
            await source.goto('about:blank');
            if (oldBrowser === 'closed') {
                await source.route('**/event/guest/status', route => route.abort('internetdisconnected'), { times: 1 });
            }
            await source.goto(exampleUrl + '#' + new URLSearchParams({ courtAlert: JSON.stringify(alert) }));
            if (oldBrowser === 'closed') {
                await expect(source.getByRole('button', { name: 'Retry event recovery' })).toBeVisible();
                await source.evaluate(() => window.dispatchEvent(new Event('online')));
            }
            await expect(source.getByRole('status')).toContainText('Your place moved to another browser.');
            await expect(source.getByRole('button', { name: 'Enter east' })).toBeHidden();
            await expect(receiving.getByRole('button', { name: 'Notify me when my court is ready' })).toBeVisible();
            expect(await receiving.locator('html').getAttribute('data-permission-requests')).toBeNull();
            await receiving.getByRole('button', { name: 'Notify me when my court is ready' }).click();
            await expect(receiving.locator('html')).toHaveAttribute('data-permission-requests', '1');
            await expect(receiving.getByText('Permission was declined. You can still join the queue.')).toBeVisible();
            if (oldBrowser === 'closed') {
                await receiving.getByRole('button', { name: 'Get transfer code' }).click();
                const nextCode = receiving.getByLabel('Your transfer code');
                await expect(nextCode).toBeVisible();
                const codeEntry = source.getByLabel('Enter transfer code');
                await expect(codeEntry).toBeVisible();
                await codeEntry.fill(await nextCode.inputValue());
                await source.getByRole('button', { name: 'Transfer my place' }).click();
                await expect(source.getByRole('status')).toContainText('Your court is ready: east');
                await expect(receiving.getByRole('status')).toContainText('Your place moved to another browser.');
            }
            const active = oldBrowser === 'closed' ? source : receiving;
            await active.getByRole('button', { name: 'Enter east' }).click();
            await expect(active.getByRole('status')).toHaveText('Court assigned: east');
        } finally { await Promise.all([source.close(), receiving.close()]); }
    });
}

test('a pickup guest who opens a court alert enters their court while the page refreshes the event after start', async ({ page, browser, baseURL }) => {
    test.skip(!config.enabled, config.skipReason);
    const lobby = { applicationId: 'club', workspaceId: crypto.randomUUID(), groupId: 'pickup' };
    const operator = await openEvent(page, lobby, 'create');
    const invitationSecret = await operator.evaluate(async ({ event, rallar, createRoomGuestSecret }, { lobby, invitationModule }) => {
        const { hashRoomInvitationSecret }: typeof import('@shared/api/room-guests/invitation.ts') = await import(invitationModule);
        const secret = createRoomGuestSecret();
        await rallar.rooms.update({ roomRef: lobby, maxMembers: 2 });
        await rallar.rooms.update({ roomRef: lobby, guestInvitationVerifier: await hashRoomInvitationSecret(secret) });
        await event.act({ action: 'create', courts: [{ groupId: 'east', capacity: 1 }], claimWindowMs: 90_000, closesAt: Date.now() + 240_000 });
        await event.act({ action: 'propose', partyId: 'host', players: [rallar.session()!.clientId] });
        await event.enterCourt();
        return secret;
    }, { lobby, invitationModule: '/@fs' + fileURLToPath(new URL('../../../packages/shared/api/room-guests/invitation.ts', import.meta.url)) });
    const guest = await browser.newPage({ baseURL });
    const exampleUrl = '/@fs' + fileURLToPath(new URL('../../../examples/pickup-event/index.html', import.meta.url));
    try {
        await guest.route('**/event.json', route => route.fulfill({ json: { lobby, invitationSecret, apiBaseUrl: config.apiBaseUrl } }));
        await guest.goto(exampleUrl);
        await guest.getByRole('button', { name: 'Join event' }).click();
        await guest.getByRole('button', { name: 'Join queue' }).click();
        await expect(guest.getByRole('status')).toHaveText('Waiting for a court.');
        await operator.evaluate(({ event }) => event.act({ action: 'release', groupId: 'east', occurrence: 1, requeue: false }));
        await expect(guest.getByRole('status')).toHaveText('Your court is ready: east');
        await guest.goto('about:blank');
        let eventReads = 0;
        const refreshHeld = Promise.withResolvers<void>();
        const releaseRefresh = Promise.withResolvers<void>();
        await guest.route('**/event', async route => {
            if (route.request().method() === 'GET' && ++eventReads === 2) {
                refreshHeld.resolve();
                await releaseRefresh.promise;
            }
            await route.continue();
        });
        const alert = { type: 'rallar-court-ready', lobby, offerRevision: 1, tag: 'a'.repeat(32) };
        await guest.goto(exampleUrl + '#' + new URLSearchParams({ courtAlert: JSON.stringify(alert) }));
        await refreshHeld.promise;
        await guest.getByRole('button', { name: 'Enter east' }).click();
        releaseRefresh.resolve();
        await expect(guest.getByRole('status')).toHaveText('Court assigned: east');
    } finally { await guest.close(); }
});

test('signed-out visitors create a pickup event and play on two independently released courts', async ({ page, browser, baseURL }) => {
    test.skip(!config.enabled, config.skipReason);
    const scope = { applicationId: 'pickup-event', workspaceId: crypto.randomUUID() };
    const visitor = await browser.newPage({ baseURL });
    const exampleUrl = '/@fs' + fileURLToPath(new URL('../../../examples/pickup-event/index.html', import.meta.url));
    try {
        for (const player of [page, visitor]) {
            await player.route('**/event.json', route => route.fulfill({ json: { scope, apiBaseUrl: config.apiBaseUrl } }));
        }
        await page.goto(exampleUrl);
        await page.getByLabel('Seats per court').fill('1');
        await page.getByRole('button', { name: 'Create pickup event' }).click();
        const share = page.getByLabel('Participant invitation');
        await expect(share).toBeVisible();
        const invitation = await share.inputValue();
        await visitor.goto(invitation);
        await visitor.getByRole('button', { name: 'Join event' }).click();
        await visitor.getByRole('button', { name: 'Join queue' }).click();
        await visitor.getByRole('button', { name: /^Enter / }).click();
        await expect(visitor.getByRole('status')).toContainText('Court assigned: ');
        const visitorCourt = (await visitor.getByRole('status').innerText()).split('Court assigned: ')[1];
        await page.getByRole('button', { name: 'Join queue' }).click();
        await page.getByRole('button', { name: /^Enter / }).click();
        await expect(page.getByRole('status')).toContainText('Court assigned: ');
        const hostCourt = (await page.getByRole('status').innerText()).split('Court assigned: ')[1];
        expect(hostCourt).not.toBe(visitorCourt);
        await page.getByRole('button', { name: /^Offer hosting to / }).click();
        await visitor.getByRole('button', { name: 'Accept hosting' }).click();
        await expect(page.getByRole('button', { name: /^Release / })).toHaveCount(0);
        await visitor.getByRole('button', { name: 'Release ' + hostCourt, exact: true }).click();
        await expect(visitor.getByRole('button', { name: 'Release ' + hostCourt, exact: true })).toHaveCount(0);
        await expect(page.getByRole('status')).toHaveText('Ready to join the queue.');
        await expect(visitor.getByRole('status')).toHaveText('Court assigned: ' + visitorCourt);
    } finally {
        await visitor.close();
    }
});
