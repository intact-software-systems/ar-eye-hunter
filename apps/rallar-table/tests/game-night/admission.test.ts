import 'fake-indexeddb/auto';
import { afterAll, expect, it, vi } from 'vitest';

import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { saveEventGuestAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

import { scope } from '../../src/table-participants.ts';

let activeVisit: ApiJsonValue = null;
function replaceState(state: ApiJsonValue) {
    activeVisit = state;
}
vi.stubGlobal('window', { history: { replaceState }, location: { pathname: '/', reload: vi.fn() } });
afterAll(() => vi.unstubAllGlobals());

const { readAdmission, readAdmissionAccess, saveAdmission, saveApprovedVisit, startAdmission } = await import('../../src/game-night/game-night-admission.ts');
const { gameNightNavigation } = await import('../../src/game-night/game-night-navigation.ts');
const { readCreationAttempt } = await import('../../src/game-night/pending-creation.ts');
const signal = new AbortController().signal;
const issuedAtEpochMs = Date.now();
const access = {
    clientId: 'guest',
    sessionId: 'session',
    accessToken: 'fixture',
    issuedAtEpochMs,
    expiresAtEpochMs: issuedAtEpochMs + ROOM_GUEST_LIFETIME_MS
};

it('resumes the current friend series until the player explicitly leaves', () => {
    const query = new URLSearchParams();
    const first = { groupId: 'table', principalId: 'alex', series: '' };
    gameNightNavigation.rememberFriendTable(first);
    expect(gameNightNavigation.shortcut(query, false, false)).toEqual({ mode: 'friend', link: '' });
    expect(activeVisit).toEqual({ friendTable: first });

    const switched = { ...first, series: 'second' };
    gameNightNavigation.rememberFriendTable(switched);
    expect(activeVisit).toEqual({ friendTable: switched });
    gameNightNavigation.rememberFriendTable(undefined);
    expect(gameNightNavigation.shortcut(query, false, false)).toBeUndefined();
    expect(activeVisit).toEqual({});
});

it('keeps friend play and leaving available when the browser refuses history writes', () => {
    const denied = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {
        throw new DOMException('History unavailable', 'SecurityError');
    });
    try {
        gameNightNavigation.rememberFriendTable({ groupId: 'table', principalId: 'alex', series: '' });
        gameNightNavigation.rememberFriendTable(undefined);
        expect(gameNightNavigation.friendTable).toBeUndefined();
    }
    finally {
        denied.mockRestore();
    }
});

it('resumes the host’s party only from the original Game Night visit after returning to the library', async () => {
    const lobby = { ...scope, groupId: 'hosted' };
    gameNightNavigation.hostFromParty('blue-house');
    const visit = { lobby, displayName: 'Alex', invitationSecret: 'b'.repeat(64), sourceParty: gameNightNavigation.sourceParty };
    await saveAdmission({ visit }, signal);
    gameNightNavigation.activate('unrelated');
    expect(gameNightNavigation.sourceParty).toBeUndefined();
    gameNightNavigation.activate(lobby.groupId);
    gameNightNavigation.returnToLibrary(true);
    gameNightNavigation.activate(lobby.groupId);
    expect(await readAdmission(lobby)).toEqual({ visit });
    expect(await readAdmission({ ...lobby, workspaceId: 'elsewhere' })).toBeUndefined();
    expect(await readAdmission({ ...scope, groupId: 'unrelated' })).toBeUndefined();
    gameNightNavigation.returnToLibrary(true);
});

it('restores the active lobby before enabled library shortcuts', () => {
    const query = new URLSearchParams('find&party=blue-house');
    expect(gameNightNavigation.shortcut(query, false, false)).toBeUndefined();
    expect(gameNightNavigation.shortcut(query, false, true)).toEqual({ mode: 'gathering', action: 'resume', value: 'blue-house' });
    expect(gameNightNavigation.shortcut(query, true, true)).toEqual({ mode: 'gathering', action: 'find', value: '' });
    gameNightNavigation.activate('resuming');
    expect(gameNightNavigation.shortcut(query, true, true)).toEqual({ mode: 'night', link: '' });
    gameNightNavigation.returnToLibrary(true);
});

it('keeps the party that requested a pending host visit when another party retries it', async () => {
    const key = 'test-pending-visit';
    const requestId = crypto.randomUUID();
    const candidate = JSON.stringify({
        requestId,
        displayName: 'Checkers · Alex',
        capacity: 6,
        courtCapacities: [2],
        guestSecret: 'a'.repeat(64),
        invitationSecret: 'b'.repeat(64)
    });
    gameNightNavigation.hostFromParty('blue-house');
    await readCreationAttempt(key, candidate, undefined);
    gameNightNavigation.hostFromParty('red-house');
    const retried = await readCreationAttempt(key, candidate, requestId);
    expect(retried).toMatchObject({ kind: 'saved', entry: { requestId, sourceParty: 'blue-house' } });
    gameNightNavigation.returnToLibrary(false);
});

it('resumes an approved visit with only the SDK grant and no invitation or pending join', async () => {
    const lobby = { ...scope, groupId: 'approved' };
    const key = guestRoomProofKey(lobby);
    await saveEventGuestAccess(key, access);
    await saveApprovedVisit(lobby, 'Ada', signal);
    expect(activeVisit).toEqual({ gameNight: lobby.groupId });
    const saved = await readAdmission(lobby);
    expect(saved).toEqual({ visit: { lobby, displayName: 'Ada', invitationSecret: null } });
    if (!saved) {
        throw new Error('Expected an approved visit');
    }
    expect(await readAdmissionAccess(saved, signal)).toEqual(access);
    expect(await browserCredentialStore.read(key + '.table-visit')).toBe(
        JSON.stringify({ displayName: 'Ada', invitationSecret: null })
    );
    await browserCredentialStore.remove(key + '.event-access');
    expect(await readAdmissionAccess(saved, signal)).toBeNull();
});

it('cannot activate a visit with another lobby’s access', async () => {
    const lobby = { ...scope, groupId: 'another' };
    await saveEventGuestAccess(guestRoomProofKey({ ...lobby, workspaceId: 'elsewhere' }), access);
    activeVisit = null;
    await expect(saveApprovedVisit(lobby, 'Ada', signal)).rejects.toThrow(/access/i);
    expect(await readAdmission(lobby)).toBeUndefined();
    expect(activeVisit).toBeNull();
});

it('leaves the grant available without activating a visit after leaving nearby search', async () => {
    const lobby = { ...scope, groupId: 'cancelled' };
    await saveEventGuestAccess(guestRoomProofKey(lobby), access);
    activeVisit = null;
    await expect(saveApprovedVisit(lobby, 'Ada', AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(await readAdmission(lobby)).toBeUndefined();
    expect(activeVisit).toBeNull();
    await saveApprovedVisit(lobby, 'Ada', signal);
    expect(activeVisit).toEqual({ gameNight: lobby.groupId });
});

it('retains the private invitation and pending request when resuming a manual join', async () => {
    const lobby = { ...scope, groupId: 'invited' };
    const visit = { lobby, displayName: 'Finn', invitationSecret: 'ab'.repeat(32) };
    const pending = await startAdmission(visit, signal);
    expect(pending.pendingRequestId).toBeTruthy();
    expect(await readAdmission(lobby)).toEqual(pending);
    await saveEventGuestAccess(guestRoomProofKey(lobby), access);
    expect(await readAdmissionAccess(pending, signal)).toEqual(access);
    expect(await readAdmission(lobby)).toEqual({ visit });
});

it('a return from Cards selects a local visit without adding access or following a supplied redirect', async () => {
    window.location.hash = '#returnCourt=unknown&next=https://other.example';
    expect(gameNightNavigation.takeCourtReturn()).toBe(false);
    window.location.hash = '#returnCourt=unknown';
    expect(gameNightNavigation.takeCourtReturn()).toBe(true);
    expect(gameNightNavigation.active).toBe('unknown');
    expect(await readAdmission({ ...scope, groupId: 'unknown' })).toBeUndefined();
    window.location.hash = '';
    gameNightNavigation.returnToLibrary(false);
});

it('an installed Table window can resume its saved visit on a later Cards return', async () => {
    const lobby = { ...scope, groupId: 'returning' };
    await saveEventGuestAccess(guestRoomProofKey(lobby), access);
    await saveApprovedVisit(lobby, 'Ada', signal);
    gameNightNavigation.returnToLibrary(false);
    for (const fragment of ['#returnCourt=', '#returnCourt=../outside', '#returnCourt=returning&returnCourt=other']) {
        window.location.hash = fragment;
        expect(gameNightNavigation.takeCourtReturn()).toBe(false);
        expect(gameNightNavigation.active).toBeUndefined();
    }
    window.location.hash = '#returnCourt=returning';
    expect(gameNightNavigation.takeCourtReturn()).toBe(true);
    expect(gameNightNavigation.shortcut(new URLSearchParams(), false, false)).toEqual({ mode: 'night', link: '' });
    expect(activeVisit).toEqual({ gameNight: lobby.groupId });
    const saved = await readAdmission(lobby);
    if (!saved) {
        throw new Error('Missing previous visit.');
    }
    expect(await readAdmissionAccess(saved, signal)).toEqual(access);
    window.location.hash = '';
    gameNightNavigation.returnToLibrary(false);
});

it('the library opens on a fresh page even when the browser refuses to write its history', () => {
    let page = 'old';
    vi.mocked(window.location.reload).mockImplementationOnce(() => {
        page = 'fresh';
    });
    const refused = vi.spyOn(window.history, 'replaceState').mockImplementationOnce(() => {
        throw new DOMException('Too many calls', 'SecurityError');
    });
    expect(() => gameNightNavigation.returnToLibrary(false)).toThrow('Too many calls');
    expect(page).toBe('fresh');
    refused.mockRestore();
});
