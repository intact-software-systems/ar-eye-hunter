import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GuestRoomRequests } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { EventInvitations } from '@shared-web/browser/rooms/events/event-invitations.ts';
import { saveEventGuestAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { newALBroadcastMessage, newALRoute } from '@shared/al-contracts/al-contract.ts';
import { AppTopics, type AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { PartyRef } from '@shared/api/parties/party.ts';
import type { EventInvitationView } from '@shared/api/room-events/event-invitation.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import { ViewPushBrowser } from '../../api/view-push-browser.ts';

const owners = new Set<EventInvitations>();
const invitationId = 'c'.repeat(64);

beforeEach(() => {
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
});

afterEach(() => {
    for (const owner of owners) {
        owner.stop();
    }
    owners.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

function access(clientId: string) {
    return {
        clientId,
        sessionId: clientId + '-session',
        accessToken: clientId + '-access',
        issuedAtEpochMs: 100,
        expiresAtEpochMs: 100 + ROOM_GUEST_LIFETIME_MS
    };
}

function fixture() {
    const scope = { applicationId: 'table', workspaceId: crypto.randomUUID() };
    const source = { ...scope, groupId: 'home' };
    const party = { ...scope, partyId: 'friends' };
    const lobby = { ...scope, groupId: 'destination' };
    const view: EventInvitationView = {
        lobby,
        invitationId,
        status: 'accepted',
        side: 'recipient',
        leader: true,
        counterpart: 'Team',
        matchingCode: null,
        title: 'Friday',
        available: 2,
        placesNeeded: 3,
        observedAtEpochMs: 1_000_000,
        expiresAtEpochMs: 1_060_000,
        admitted: false
    };
    return { scope, source, party, lobby, view };
}

function resource(source: GroupRef | PartyRef, session: AuthSession = { ...access('account'), username: 'player' }) {
    const browser = Object.assign(new ViewPushBrowser(() => session), { auth: { onChange: () => () => {} } });
    const owner = new EventInvitations(browser, source);
    owners.add(owner);
    return { browser, owner };
}

function wake(browser: ViewPushBrowser, source: GroupRef | PartyRef) {
    const { applicationId, workspaceId } = source;
    const scope = { applicationId, workspaceId };
    const principalId = browser.session()!.clientId;
    const resource = 'partyId' in source ? { resource: 'party' } : { resource: 'room-access', groupId: source.groupId };
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'api',
        route: newALRoute(AppTopics.viewInvalidated, 'change', 'all'),
        scope: 'all',
        typeId: AppTopics.viewInvalidated,
        resource: { ...resource, version: 1, scope, principalId, changeId: 'notice' }
    });
    browser.deliver({ ...message, targets: { mode: 'broadcast', scope: 'principal', principalRef: { ...scope, principalId } } });
}

async function pairingId(secret: string) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

it('rechecks a pending invitation at its deadline and cancels the next deadline on stop', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
    const { party, view } = fixture();
    const { owner } = resource(party);
    const pending = { ...view, status: 'pending', expiresAtEpochMs: view.observedAtEpochMs + 150 };
    let current: typeof pending | null = pending;
    const fetch = vi.fn(async () => Response.json(current));
    vi.stubGlobal('fetch', fetch);
    await owner.start();
    expect(owner.getState().view).toEqual(pending);
    current = null;
    await vi.advanceTimersByTimeAsync(149);
    expect(owner.getState().view).toEqual(pending);
    await vi.advanceTimersByTimeAsync(1);
    expect(owner.getState().view).toBeNull();
    current = { ...pending, expiresAtEpochMs: view.observedAtEpochMs + 500 };
    await owner.refresh();
    owner.stop();
    fetch.mockClear();
    await vi.advanceTimersByTimeAsync(500);
    expect(fetch).not.toHaveBeenCalled();
});

it('withdraws the sharing secret when the server no longer offers the pairing', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
    const { source, lobby, view } = fixture();
    await saveEventGuestAccess(new GuestRoomRequests(source, 'room').key, access('host'));
    await saveEventGuestAccess(new GuestRoomRequests(lobby, 'room').key, access('organizer'));
    const { owner } = resource(source);
    let current: EventInvitationView | null = null;
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
        if (url.endsWith('/view')) {
            return Response.json(current);
        }
        const { request } = JSON.parse(String(options.body));
        const id = await pairingId(request.pairingSecret);
        current = { ...view, invitationId: id, status: 'pairing', side: 'sender', expiresAtEpochMs: view.observedAtEpochMs + 150 };
        return Response.json({ status: 'pairing', invitationId: id });
    });
    await owner.start();
    expect(await owner.open(lobby)).toMatch(/^[0-9a-f]{64}$/);
    current = null;
    await vi.advanceTimersByTimeAsync(150);
    await vi.waitFor(() => expect(owner.pairingSecret).toBeNull());
    expect(owner.getState().view).toBeNull();
});

it('pairs as the source host while connected to the destination and confirms only the reviewed match', async () => {
    const { source, lobby, view } = fixture();
    await saveEventGuestAccess(new GuestRoomRequests(source, 'room').key, access('host'));
    await saveEventGuestAccess(new GuestRoomRequests(lobby, 'room').key, access('organizer'));
    const session = { ...access('organizer'), username: 'Ada', guestRoom: lobby };
    const { browser, owner } = resource(source, session);
    const posts: { url: string; body: string; actor: string | null; }[] = [];
    let current: EventInvitationView | null = null;
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
        const body = String(options.body);
        const { request } = JSON.parse(body);
        posts.push({ url, body, actor: new Headers(options.headers).get('x-client-id') });
        if (!request) {
            return Response.json(current);
        }
        if (request.action === 'open') {
            current = {
                ...view,
                invitationId: await pairingId(request.pairingSecret),
                status: 'pairing',
                side: 'sender'
            };
            if (posts.length === 2) {
                throw new TypeError('Response lost');
            }
        }
        else if (request.action === 'confirm') {
            current = { ...view, invitationId: request.invitationId, status: 'pending', side: 'sender' };
        }
        return Response.json({ status: current?.status, invitationId: current?.invitationId });
    });
    await owner.start();
    expect(await owner.open(lobby)).toBeNull();
    expect(owner.getState().retryPending).toBe(true);
    await owner.retry();
    expect(posts[2]).toEqual(posts[1]);
    const secret = owner.pairingSecret;
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(posts[1].body)).toEqual({ source, request: { action: 'open', pairingSecret: secret, lobby, organizerToken: 'organizer-access' } });
    expect(posts[1].url).toMatch(/\/event-invitations\/requests\/[a-f0-9-]{36}$/);
    expect(posts.every((post) => post.actor === 'host')).toBe(true);
    const offered = { ...owner.getState().view!, status: 'offered' as const, matchingCode: 'BB44AA11' };
    current = offered;
    wake(browser, lobby);
    await vi.waitFor(() => expect(owner.getState().view).toEqual(offered));
    expect(owner.pairingSecret).toBeNull();
    await owner.act({ action: 'confirm', invitationId: offered.invitationId, matchingCode: 'BB44AA11' });
    expect(JSON.parse(posts.at(-2)!.body).request).toEqual({ action: 'confirm', invitationId: offered.invitationId, matchingCode: 'BB44AA11' });
    expect(owner.getState().view?.status).toBe('pending');
    current = { ...offered, status: 'accepted' };
    browser.reopen();
    await vi.waitFor(() => expect(owner.getState().view?.status).toBe('accepted'));
});

it.each([
    { scenario: 'reload', currentId: invitationId },
    { scenario: 're-invitation', currentId: 'b'.repeat(64) }
])('recovers a consumed guest claim after $scenario with its original request and destination proof', async ({ currentId }) => {
    const { source, lobby, view } = fixture();
    await saveEventGuestAccess(new GuestRoomRequests(source, 'room').key, access('visitor'));
    const { owner } = resource(source);
    const claims: { url: string; body: string; actor: string | null; }[] = [];
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
        if (url.endsWith('/view')) {
            return Response.json(claims.length ? { ...view, invitationId: currentId, admitted: true } : view);
        }
        claims.push({ url, body: String(options.body), actor: new Headers(options.headers).get('x-client-id') });
        if (claims.length === 1) {
            throw new TypeError('Response lost');
        }
        return Response.json({ status: 'admitted', invitationId, access: access('player') });
    });
    await owner.start();
    await owner.act({ action: 'claim', invitationId, lobby, displayName: 'Ada' });
    expect(owner.getState().retryPending).toBe(true);
    owner.stop();
    const other = { ...source, groupId: 'another-home' };
    await saveEventGuestAccess(new GuestRoomRequests(other, 'room').key, access('visitor'));
    const unrelated = resource(other).owner;
    await unrelated.start();
    await unrelated.act({ action: 'claim', invitationId: currentId, lobby, displayName: null });
    expect(claims).toHaveLength(1);
    unrelated.stop();
    const next = resource(source).owner;
    await next.start();
    expect(next.getState().view).toMatchObject({ invitationId: currentId, admitted: true });
    await next.act({ action: 'claim', invitationId: currentId, lobby, displayName: null });
    expect(next.getState().error).toBeNull();
    expect(claims).toHaveLength(2);
    expect(claims[1]).toEqual(claims[0]);
    expect(claims[1].actor).toBe('visitor');
    const proof = await new GuestRoomRequests(lobby, 'room').proof();
    expect(JSON.parse(claims[1].body)).toEqual({ source, request: { action: 'claim', invitationId, lobby, displayName: 'Ada', guestSecret: proof } });
    expect(await new GuestEventTransfer(lobby).savedAccess()).toEqual(access('player'));
    expect(await new GuestEventTransfer(source).savedAccess()).toEqual(access('visitor'));
});

it('refreshes an account party after acceptance and retries a full lobby without guest admission', async () => {
    const { party, lobby, view } = fixture();
    const { owner, browser } = resource(party);
    let current: EventInvitationView = { ...view, status: 'pending' };
    const posts: { url: string; body: string; actor: string | null; }[] = [];
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
        if (url.endsWith('/view')) {
            return Response.json(current);
        }
        posts.push({ url, body: String(options.body), actor: new Headers(options.headers).get('x-client-id') });
        if (JSON.parse(String(options.body)).request.action === 'accept') {
            current = view;
            return Response.json({ status: 'accepted', invitationId });
        }
        return Response.json({ status: posts.length === 2 ? 'full' : 'admitted', invitationId });
    });
    await owner.start();
    await owner.act({ action: 'accept', invitationId });
    expect(owner.getState().view).toEqual(view);
    const claim = { action: 'claim' as const, invitationId, lobby, displayName: null };
    await owner.act(claim);
    expect(owner.getState()).toMatchObject({ retryPending: false, error: expect.stringContaining('No places') });
    await owner.act(claim);
    expect(posts[2].url).not.toBe(posts[1].url);
    expect(JSON.parse(posts[2].body)).toEqual({ source: party, request: { ...claim, guestSecret: null } });
    expect(posts[2].actor).toBe('account');
    expect(await new GuestEventTransfer(lobby).savedAccess()).toBeNull();
    current = { ...view, admitted: true };
    wake(browser, party);
    await vi.waitFor(() => expect(owner.getState().view?.admitted).toBe(true));
});

it('recovers a missing sender view on an access notice to the active organizer', async () => {
    const { source, lobby, view } = fixture();
    await saveEventGuestAccess(new GuestRoomRequests(source, 'room').key, access('host'));
    const { browser, owner } = resource(source, { ...access('organizer'), username: 'Ada', guestRoom: lobby });
    let current: EventInvitationView | null = null;
    vi.stubGlobal('fetch', async () => Response.json(current));
    await owner.start();
    expect(owner.getState().view).toBeNull();
    current = { ...view, status: 'offered', side: 'sender', matchingCode: 'BB44AA11' };
    wake(browser, lobby);
    await vi.waitFor(() => expect(owner.getState().view).toEqual(current));
});

it('rejects a different workspace and refuses to save a claim for another invitation', async () => {
    const { source, lobby, view } = fixture();
    await saveEventGuestAccess(new GuestRoomRequests(source, 'room').key, access('visitor'));
    const { owner } = resource(source);
    const claims: string[] = [];
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
        if (url.endsWith('/view')) {
            return Response.json(view);
        }
        claims.push(String(options.body));
        return Response.json({ status: 'admitted', invitationId: 'a'.repeat(64), access: access('another') });
    });
    await owner.start();
    const request = { action: 'claim' as const, invitationId, displayName: 'Ada' };
    await owner.act({ ...request, lobby: { ...lobby, workspaceId: 'other' } });
    expect(claims).toEqual([]);
    expect(owner.getState().error).toContain('workspace');
    await owner.act({ ...request, lobby });
    expect(owner.getState().retryPending).toBe(true);
    expect(await new GuestEventTransfer(lobby).savedAccess()).toBeNull();
});
