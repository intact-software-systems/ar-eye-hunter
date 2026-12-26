import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { EventMatchmaking } from '@shared-web/browser/matchmaking/event-matchmaking.ts';
import { GuestRoomRequests } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { EventInvitations } from '@shared-web/browser/rooms/events/event-invitations.ts';
import { saveEventGuestAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import { newALBroadcastMessage, newALRoute } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { EventMatchSnapshot } from '@shared/api/matchmaking/event-match.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

import { ViewPushBrowser } from '../api/view-push-browser.ts';
import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';

const owners = new Set<EventMatchmaking>();
const rosterRevision = 'c'.repeat(64);
const activity = 'game-night';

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

async function gathering(inLobby = false) {
    const scope = { applicationId: 'pickup', workspaceId: crypto.randomUUID() };
    const source = { ...scope, groupId: 'gathering' };
    const access = {
        clientId: 'manager',
        sessionId: 'home',
        accessToken: 'fixture',
        issuedAtEpochMs: 100,
        expiresAtEpochMs: 100 + ROOM_GUEST_LIFETIME_MS
    };
    await saveEventGuestAccess(new GuestRoomRequests(source, 'room').key, access);
    const browser = Object.assign(
        new ViewPushBrowser(() => ({
            ...access,
            username: 'Ada',
            clientId: inLobby ? 'organizer' : access.clientId,
            guestRoom: inLobby ? { ...scope, groupId: 'lobby' } : source
        })),
        { auth: { onChange: () => () => undefined } }
    );
    const owner = new EventMatchmaking(browser, source);
    owners.add(owner);
    const idle: EventMatchSnapshot = {
        source,
        rosterRevision,
        size: 3,
        status: 'idle',
        searchId: null,
        activity: null,
        opponentSize: null,
        host: false,
        observedAtEpochMs: 1_000_000,
        expiresAtEpochMs: null
    };
    return { owner, browser, scope, idle };
}

it('sends the reviewed source revision from a lobby, retries the same search and cancels its exact proposal', async () => {
    const { owner, scope, idle } = await gathering(true);
    const posts: { path: string; body: string; }[] = [];
    const actors = new Set<string | null>();
    let current = idle;
    let lost = true;
    vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
        actors.add(new Headers(options.headers).get('x-client-id'));
        if (options.method === 'GET') {
            return Response.json(current);
        }
        const body = String(options.body);
        posts.push({ path, body });
        const { action, searchId } = JSON.parse(body);
        current = action === 'cancel' ? idle : {
            ...idle,
            activity,
            searchId,
            status: 'proposed',
            host: true,
            opponentSize: 2,
            expiresAtEpochMs: 1_060_000
        };
        if (lost) {
            throw new Error('Lost reply');
        }
        return Response.json({
            scope,
            principalId: 'manager',
            requestId: path.split('/').at(-1),
            searchId,
            status: 'applied',
            code: null
        });
    });
    await owner.start();
    expect(owner.getState().view).toEqual(idle);
    await owner.find(activity);
    expect(owner.getState().retryPending).toBe(true);
    lost = false;
    await owner.retry();
    expect(owner.getState().view).toEqual(current);
    const { searchId } = current;
    expect(searchId).toBeTruthy();
    const first = posts[0]!;
    expect(first.path).toContain('/api/matchmaking/apps/pickup/workspaces/' + scope.workspaceId + '/gatherings/gathering/requests/');
    expect(JSON.parse(first.body)).toEqual({ action: 'start-event', activity, searchId, rosterRevision });
    expect(posts.every((post) => post.body === first.body && post.path === first.path)).toBe(true);
    await owner.cancel();
    expect(JSON.parse(posts.at(-1)!.body)).toEqual({ action: 'cancel', searchId });
    expect(owner.getState().view).toEqual(idle);
    expect(actors).toEqual(new Set(['manager']));
});

it('refreshes the reviewed roster when a guest joins by link without a room-access notice', async () => {
    const { owner, browser, idle, scope } = await gathering();
    const room = createGroupSnapshotFixture({ ...idle.source, sessionIds: ['manager'] });
    browser.showRoom(room);
    let current = { ...idle, size: 1 };
    const revisions: string[] = [];
    let reads = 0;
    vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
        if (options.method === 'GET') {
            reads++;
            return Response.json(current);
        }
        const request = JSON.parse(String(options.body));
        revisions.push(request.rosterRevision);
        return Response.json({
            scope,
            principalId: 'manager',
            requestId: path.split('/').at(-1),
            searchId: request.searchId,
            status: 'applied',
            code: null
        });
    });
    await owner.start();
    expect(owner.getState().view?.size).toBe(1);
    browser.showRoom({ ...room, group: { ...room.group, presenceVersion: 2 } });
    browser.showRoom({ ...room, group: { ...room.group, workspaceId: 'other', rosterVersion: 2 } });
    const joined = createGroupSnapshotFixture({ ...idle.source, sessionIds: ['manager', 'guest'] });
    current = { ...idle, size: 2, rosterRevision: 'b'.repeat(64) };
    browser.showRoom({ ...joined, group: { ...joined.group, rosterVersion: 2 } });
    await vi.waitFor(() => expect(owner.getState().view).toEqual(current));
    expect(reads).toBe(2);
    await owner.find(activity);
    expect(revisions).toEqual([current.rosterRevision]);
});

it('rereads on room access and reconnect, then expires by server time without client clock assumptions', async () => {
    const { owner, scope, idle, browser } = await gathering();
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
    const searching: EventMatchSnapshot = { ...idle, status: 'searching', searchId: 'request', activity, expiresAtEpochMs: 1_060_000 };
    let current = searching;
    vi.stubGlobal('fetch', async () => Response.json(current));
    await owner.start();
    expect(owner.getState().view).toEqual(searching);
    current = { ...searching, status: 'proposed', opponentSize: 2, expiresAtEpochMs: 1_005_000 };
    const principalId = browser.session()!.clientId;
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'api',
        route: newALRoute(AppTopics.viewInvalidated, 'change', 'all'),
        scope: 'all',
        typeId: AppTopics.viewInvalidated,
        resource: { resource: 'room-access', groupId: idle.source.groupId, version: 1, scope, principalId, changeId: 'notice' }
    });
    browser.deliver({ ...message, targets: { mode: 'broadcast', scope: 'principal', principalRef: { ...scope, principalId } } });
    await vi.waitFor(() => expect(owner.getState().view).toEqual(current));
    current = idle;
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(owner.getState().view).toEqual(idle));
    current = searching;
    browser.reopen();
    await vi.waitFor(() => expect(owner.getState().view).toEqual(searching));
    owner.stop();
    expect(owner.getState().view).toBeNull();
});

it('discards proposals from another room and forgets lost authority', async () => {
    const { owner, idle } = await gathering();
    let response = () => Response.json({ ...idle, source: { ...idle.source, groupId: 'other' } });
    vi.stubGlobal('fetch', async () => response());
    await owner.start();
    expect(owner.getState().view).toBeNull();
    expect(owner.getState().error).toContain('room');
    response = () => Response.json(idle);
    await owner.refresh();
    expect(owner.getState().view).toEqual(idle);
    response = () => new Response('', { status: 403 });
    await owner.refresh();
    expect(owner.getState().view).toBeNull();
});

it('keeps an unrelated reply pending and explains a definitive activity refusal to a guest', async () => {
    const { owner, scope, idle } = await gathering();
    let unrelated = true;
    vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
        if (options.method === 'GET') {
            return Response.json(idle);
        }
        return Response.json({
            scope,
            principalId: 'manager',
            requestId: unrelated ? 'unrelated' : path.split('/').at(-1),
            searchId: JSON.parse(String(options.body)).searchId,
            status: 'refused',
            code: 'opponents-unavailable'
        });
    });
    await owner.start();
    await owner.find(activity);
    expect(owner.getState()).toMatchObject({ retryPending: true, error: expect.stringContaining('another request') });
    unrelated = false;
    await owner.retry();
    expect(owner.getState()).toMatchObject({ retryPending: false, error: expect.stringContaining('activity') });
});

it('keeps the source credential on its original API when another workspace reconfigures the browser', async () => {
    configureApiClient({ apiBaseUrl: 'https://original.test' });
    try {
        const { owner, idle, browser } = await gathering();
        const invitations = new EventInvitations(browser, idle.source);
        const origins = new Set<string>();
        let sentClaim = false;
        vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
            const actor = new Headers(options.headers).get('x-client-id');
            origins.add(new URL(url).origin + '/' + actor);
            if (url.endsWith('/view')) {
                return Response.json(null);
            }
            if (options.method === 'POST') {
                sentClaim = true;
            }
            return Response.json(idle);
        });
        await owner.start();
        await invitations.start();
        try {
            configureApiClient({ apiBaseUrl: 'https://other.test' });
            await saveEventGuestAccess(new GuestRoomRequests(idle.source, 'room').key, {
                clientId: 'other-manager',
                sessionId: 'other',
                accessToken: 'fixture',
                issuedAtEpochMs: 100,
                expiresAtEpochMs: 100 + ROOM_GUEST_LIFETIME_MS
            });
            await owner.refresh();
            await invitations.refresh();
            await invitations.act({ action: 'claim', lobby: { ...idle.source, groupId: 'lobby' }, displayName: 'Ada', invitationId: 'b'.repeat(64) });
            expect.soft(sentClaim).toBe(false);
            expect(origins).toEqual(new Set(['https://original.test/manager']));
        }
        finally {
            invitations.stop();
        }
    }
    finally {
        configureApiClient({});
    }
});
