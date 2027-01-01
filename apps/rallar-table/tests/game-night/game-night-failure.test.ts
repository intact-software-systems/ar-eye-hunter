// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import {
    afterEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { saveEventGuestAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

import { hostGameNight } from '../../src/game-night/event.ts';
import { scope } from '../../src/table-participants.ts';

afterEach(() => {
    configureApiClient({});
    vi.unstubAllGlobals();
});

it('recovers the same private Table and Hearts pairing after a lost creation response', async () => {
    configureApiClient({ apiBaseUrl: 'https://table.example' });
    vi.stubGlobal('fetch', async () => {
        throw new Error('Response lost');
    });
    const signal = new AbortController().signal;
    const choices = {
        game: 'stigespill-tactical',
        secondGame: 'hearts',
        layout: 'hearts',
        displayName: 'Alex · TV',
        timed: false
    } as const;
    const pending = await hostGameNight(choices, signal);
    if (pending.kind === 'pending' || pending.kind === 'invalid') {
        onTestFinished(pending.discard);
    }
    if (pending.kind !== 'pending') {
        throw new Error('Expected a recoverable hosting request, received ' + pending.kind);
    }
    expect(pending.choices).toEqual(choices);
    expect(await hostGameNight(choices, signal, pending.requestId)).toMatchObject({
        kind: 'pending',
        requestId: pending.requestId,
        choices
    });
});

it('sends a refused match back to party search even on retry while private hosting reports the disabled server', async () => {
    configureApiClient({ apiBaseUrl: 'https://table.example' });
    const source = { ...scope, groupId: 'party' };
    const signal = new AbortController().signal;
    const match = { source, searchId: 'first', expiresAtEpochMs: Date.now() + 60000 };
    const choices = { displayName: 'Alex', game: 'checkers', layout: 'double', timed: false } as const;
    const issuedAtEpochMs = Date.now();
    await saveEventGuestAccess(guestRoomProofKey(source), {
        clientId: 'manager',
        sessionId: 'session',
        accessToken: 'fixture',
        issuedAtEpochMs,
        expiresAtEpochMs: issuedAtEpochMs + ROOM_GUEST_LIFETIME_MS
    });
    const refused = async () => new Response(null, { status: 403 });
    vi.stubGlobal('fetch', refused);
    const unavailable = { kind: 'unavailable', message: 'This match is no longer available. Return to your party and search again.' };
    expect(await hostGameNight({ ...choices, match }, signal)).toEqual(unavailable);
    expect(await hostGameNight(choices, signal)).toEqual({
        kind: 'unavailable',
        message: 'Game Night hosting is disabled on this server.'
    });

    vi.stubGlobal('fetch', async () => {
        throw new Error('Response lost');
    });
    const pending = await hostGameNight({ ...choices, match }, signal);
    if (pending.kind !== 'pending') {
        throw new Error('Expected a recoverable hosting request');
    }
    vi.stubGlobal('fetch', refused);
    expect(await hostGameNight(pending.choices, signal, pending.requestId)).toEqual(unavailable);
});
