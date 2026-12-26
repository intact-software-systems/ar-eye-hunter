import 'fake-indexeddb/auto';
import { afterAll, expect, it, vi } from 'vitest';

import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { saveEventGuestAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

import { scope } from '../../src/table-participants.ts';

const replaceState = vi.fn();
vi.stubGlobal('window', { history: { replaceState }, location: { pathname: '/' } });
afterAll(() => vi.unstubAllGlobals());

const { readAdmission, readAdmissionAccess, saveApprovedVisit, startAdmission } = await import('../../src/game-night/game-night-admission.ts');
const signal = new AbortController().signal;
const issuedAtEpochMs = Date.now();
const access = {
    clientId: 'guest',
    sessionId: 'session',
    accessToken: 'fixture',
    issuedAtEpochMs,
    expiresAtEpochMs: issuedAtEpochMs + ROOM_GUEST_LIFETIME_MS
};

it('resumes an approved visit with only the SDK grant and no invitation or pending join', async () => {
    const lobby = { ...scope, groupId: 'approved' };
    const key = guestRoomProofKey(lobby);
    await saveEventGuestAccess(key, access);
    await saveApprovedVisit(lobby, 'Ada', signal);
    expect(replaceState).toHaveBeenLastCalledWith({ gameNight: lobby.groupId }, '', '/');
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
    replaceState.mockClear();
    await expect(saveApprovedVisit(lobby, 'Ada', signal)).rejects.toThrow(/access/i);
    expect(await readAdmission(lobby)).toBeUndefined();
    expect(replaceState).not.toHaveBeenCalled();
});

it('leaves the grant available without activating a visit after leaving nearby search', async () => {
    const lobby = { ...scope, groupId: 'cancelled' };
    await saveEventGuestAccess(guestRoomProofKey(lobby), access);
    replaceState.mockClear();
    await expect(saveApprovedVisit(lobby, 'Ada', AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(await readAdmission(lobby)).toBeUndefined();
    expect(replaceState).not.toHaveBeenCalled();
    await saveApprovedVisit(lobby, 'Ada', signal);
    expect(replaceState).toHaveBeenCalledOnce();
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
