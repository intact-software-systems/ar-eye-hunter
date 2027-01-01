// @vitest-environment happy-dom
import '../setup-browser-indexeddb.ts';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { saveEventGuestAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

import { StageVisit } from '../../../apps/rallar-stage/src/follow/stage-visit.ts';
import { STAGE_SCOPE } from '../../../apps/rallar-stage/src/show/show-topic.ts';
import { FakeStageRallar } from './stage-fakes.ts';

const SEATED_AT = Date.UTC(2026, 0, 2, 18);
const NEEDS_A_NEW_SCAN = { phase: 'asks-name', refusal: 'invitation-ended', isJoining: false };
const FAILED = { phase: 'failed' };

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'], now: SEATED_AT });
    await saveEventGuestAccess(guestRoomProofKey({ ...STAGE_SCOPE, groupId: 'show-room' }), {
        clientId: 'guest',
        sessionId: 'guest-session',
        accessToken: 'token',
        issuedAtEpochMs: SEATED_AT,
        expiresAtEpochMs: SEATED_AT + ROOM_GUEST_LIFETIME_MS
    });
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

/** A visit with the address of the first scan, whose invitation ended long before the seat does. */
function openVisit(page: 'join' | 'screen') {
    const rallar = new FakeStageRallar();
    const link = { roomId: 'show-room', invitationSecret: 'c'.repeat(64) };
    return { rallar, visit: new StageVisit({ rallar: rallar.facade, page, link }) };
}

it.each(['join', 'screen'] as const)('asks the %s page for a new scan when its seat has lasted its time', async (page) => {
    const { rallar, visit } = openVisit(page);
    await visit.start();
    await vi.waitFor(() => expect(visit.getState()).toMatchObject({ view: { connection: { kind: 'here' } } }));

    vi.setSystemTime(SEATED_AT + ROOM_GUEST_LIFETIME_MS);
    rallar.endSeat();

    await vi.waitFor(() => expect(visit.getState()).toEqual(NEEDS_A_NEW_SCAN));
});

it('goes by the clock of the server when the one of the phone is slow', async () => {
    const { rallar, visit } = openVisit('join');
    rallar.serverLeadMs = 10 * 60_000;
    await visit.start();
    await vi.waitFor(() => expect(visit.getState()).toMatchObject({ view: { connection: { kind: 'here' } } }));

    vi.setSystemTime(SEATED_AT + ROOM_GUEST_LIFETIME_MS - rallar.serverLeadMs);
    rallar.endSeat();

    await vi.waitFor(() => expect(visit.getState()).toEqual(NEEDS_A_NEW_SCAN));
});

it('says that the show is over when the seat ends before its time', async () => {
    const { rallar, visit } = openVisit('join');
    await visit.start();
    vi.setSystemTime(SEATED_AT + ROOM_GUEST_LIFETIME_MS / 2);
    rallar.endSeat();
    await vi.waitFor(() => expect(visit.getState()).toEqual({ phase: 'over' }));
});

it('tells that it failed when the browser cannot read its seat', async () => {
    const { visit } = openVisit('join');
    vi.spyOn(browserCredentialStore, 'read').mockRejectedValue(new Error('The store is closed.'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await visit.start();
    expect(visit.getState()).toEqual(FAILED);
});

it('tells that it failed when the browser cannot take the seat', async () => {
    const { rallar, visit } = openVisit('join');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    rallar.activateGuest = async () => {
        throw new Error('The session cannot be stored.');
    };
    await visit.join('Ada');
    expect(visit.getState()).toEqual(FAILED);
});
