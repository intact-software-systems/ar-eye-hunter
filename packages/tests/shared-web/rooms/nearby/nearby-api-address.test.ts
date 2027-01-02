import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { NearbyAdmission } from '@shared-web/browser/rooms/nearby/nearby-admission.ts';
import { configureNearbyApi, readNearbyApiBaseUrl } from '@shared-web/browser/rooms/nearby/nearby-api-address.ts';
import { NearbyApplicants } from '@shared-web/browser/rooms/nearby/nearby-applicants.ts';
import { changeNearbyRoom, readNearbyRooms } from '@shared-web/browser/rooms/nearby/nearby-room-api.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import { ViewPushBrowser } from '../../api/view-push-browser.ts';

const page = 'https://page.test';
const api = 'https://api.test';
const application = 'a'.repeat(64);
const handle = 'b'.repeat(64);
const answers = {
    request: { status: 'pending', application },
    cancel: { status: 'unavailable' },
    approve: { status: 'approved' },
    stop: { status: 'stopped' }
};
const session = {
    clientId: 'host',
    username: 'host',
    sessionId: 'host-session',
    accessToken: 'host-test-only',
    expiresAtEpochMs: Number.MAX_SAFE_INTEGER
};
const access = {
    clientId: 'visitor',
    sessionId: 'session',
    accessToken: 'test-access',
    issuedAtEpochMs: 100,
    expiresAtEpochMs: 100 + ROOM_GUEST_LIFETIME_MS
};

beforeEach(() => {
    configureApiClient({ apiBaseUrl: page });
});

afterEach(() => {
    configureNearbyApi('');
    configureApiClient({});
    vi.unstubAllGlobals();
});

function newRoom() {
    const scope = { applicationId: 'table', workspaceId: crypto.randomUUID() };
    return { scope, roomRef: { ...scope, groupId: 'home' }, signal: new AbortController().signal };
}

function answerNearby(roomRef: GroupRef): string[] {
    const origins: string[] = [];
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
        const { origin, pathname } = new URL(url);
        origins.push(origin);
        if (pathname.endsWith('/resolve')) {
            return Response.json({ roomRef, kind: 'room' });
        }
        if (pathname.endsWith('/status')) {
            return Response.json({ status: 'admitted', access });
        }
        if (pathname.endsWith('/applicants')) {
            return Response.json([{ application, displayName: 'Finn' }]);
        }
        if (options.method === 'GET') {
            return Response.json({ observedAtEpochMs: 1, rooms: [] });
        }
        const { action } = JSON.parse(String(options.body)) as { action: keyof typeof answers; };
        return Response.json(answers[action]);
    });
    return origins;
}

it('uses the address of the other API requests until it has one of its own', () => {
    expect(readNearbyApiBaseUrl()).toBe(page);
    configureNearbyApi(api + '/');
    expect(readNearbyApiBaseUrl()).toBe(api);
});

it('sends the search, the advertisement and every admission request to the nearby address', async () => {
    const { scope, roomRef, signal } = newRoom();
    const origins = answerNearby(roomRef);
    configureNearbyApi(api);

    await readNearbyRooms(scope, signal);
    await changeNearbyRoom({ roomRef, session, requestId: crypto.randomUUID(), request: { action: 'stop', handle }, signal });
    const visit = await NearbyAdmission.request({ scope, handle, displayName: 'Finn', signal });
    await new NearbyAdmission(visit).cancel(signal);

    // Search, stop, resolve, request, cancel, and the status that follows a cancel the host overtook.
    expect(origins).toEqual(Array(6).fill(api));
});

it('reads and decides the applications at the nearby address', async () => {
    const { roomRef } = newRoom();
    const origins = answerNearby(roomRef);
    configureNearbyApi(api);
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    const browser = Object.assign(new ViewPushBrowser(() => session), { auth: { onChange: () => () => {} } });
    const applicants = new NearbyApplicants(browser, roomRef);
    try {
        await applicants.start();
        expect(applicants.getState()).toMatchObject({ view: [{ application, displayName: 'Finn' }], error: null });
        await applicants.act({ action: 'approve', application });
        expect(applicants.getState()).toMatchObject({ error: null });
    }
    finally {
        applicants.stop();
    }

    // The first read, the decision and the read after it.
    expect(origins).toEqual(Array(3).fill(api));
});

it('keeps an admitted seat where the rest of the page looks for it', async () => {
    const { scope, roomRef, signal } = newRoom();
    answerNearby(roomRef);
    configureNearbyApi(api);
    const visit = await NearbyAdmission.request({ scope, handle, displayName: 'Finn', signal });
    await new NearbyAdmission(visit).status(signal);

    expect(await new GuestEventTransfer(roomRef).savedAccess()).toEqual(access);
    configureNearbyApi('');
    expect(await NearbyAdmission.resume(scope, signal)).toEqual(visit);
});
