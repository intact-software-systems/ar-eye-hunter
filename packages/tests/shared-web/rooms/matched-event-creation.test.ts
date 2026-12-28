import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { TemporaryRoomCreation } from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import { readGuestEventAccess, saveEventGuestAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';

const source = { applicationId: 'game', workspaceId: 'default', groupId: 'house' };
const access = { clientId: 'manager', sessionId: 'session', accessToken: 'source-bearer', issuedAtEpochMs: 1, expiresAtEpochMs: 14_400_001 };
const event = { courtCapacities: [2, 2], capacity: 6 };
const match = { source, searchId: 'first', expiresAtEpochMs: 100_000 };

afterEach(() => {
    configureApiClient({});
    vi.unstubAllGlobals();
});

it('recovers the exact host request with the source credential on its original endpoint after a lost response', async () => {
    const apiBaseUrl = 'https://game.example';
    const room = { ...source, groupId: 'matched' };
    const organizer = { ...access, clientId: 'organizer', accessToken: 'event-bearer' };
    configureApiClient({ apiBaseUrl });
    await saveEventGuestAccess(guestRoomProofKey(source), access);
    const creation = new TemporaryRoomCreation(source);
    const reload = new TemporaryRoomCreation(source);
    configureApiClient({ apiBaseUrl: 'https://other.example' });
    const post = vi.fn(async (url: string, init: RequestInit) => {
        expect(url.startsWith(apiBaseUrl + '/')).toBe(true);
        const headers = new Headers(init.headers);
        expect(headers.get('x-client-id')).toBe(access.clientId);
        expect(headers.get('authorization') === 'Bearer ' + access.accessToken).toBe(true);
        expect(JSON.parse(String(init.body)).match).toEqual(match);
        expect(String(init.body).includes(access.accessToken)).toBe(false);
        if (post.mock.calls.length === 1) {
            throw new Error('Response lost');
        }
        return Response.json({ room, access: organizer });
    });
    vi.stubGlobal('fetch', post);
    await expect(creation.startEvent({ ...event, match })).rejects.toThrow('Response lost');
    await expect(reload.startEvent(event)).rejects.toThrow(/pending/i);
    await expect(reload.startEvent({ ...event, match: { ...match, searchId: 'later' } })).rejects.toThrow(/pending/i);
    await expect(reload.startEvent({ ...event, match: { ...match, expiresAtEpochMs: 101_000 } })).rejects.toThrow(/pending/i);
    const admission = await reload.startEvent({ ...event, match });
    expect(admission.room).toEqual(room);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[0][0]).toBe(post.mock.calls[1][0]);
    expect(post.mock.calls[0][1].body === post.mock.calls[1][1].body).toBe(true);
    expect(await readGuestEventAccess(guestRoomProofKey(room, apiBaseUrl))).toEqual(organizer);
    expect(await readGuestEventAccess(guestRoomProofKey(room))).toBeNull();
    await reload.clear();
});

it('lets a reloaded host abandon only the pending match they observed before hosting privately', async () => {
    configureApiClient({ apiBaseUrl: 'https://abandon.example' });
    await saveEventGuestAccess(guestRoomProofKey(source), access);
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        expect(JSON.parse(String(init.body)).match).toEqual(requests.length ? undefined : match);
        requests.push(url);
        throw new Error('Response lost');
    });
    await expect(new TemporaryRoomCreation(source).startEvent({ ...event, match })).rejects.toThrow('Response lost');
    const reload = new TemporaryRoomCreation(source);
    const otherTab = new TemporaryRoomCreation(source);
    await expect(reload.startEvent(event)).rejects.toThrow(/pending/i);
    await expect(otherTab.startEvent(event)).rejects.toThrow(/pending/i);
    expect(requests).toHaveLength(1);

    await reload.clear();
    await expect(reload.startEvent(event)).rejects.toThrow('Response lost');
    await otherTab.clear();
    await expect(reload.startEvent(event)).rejects.toThrow('Response lost');
    expect(requests[1]).not.toBe(requests[0]);
    expect(requests[2]).toBe(requests[1]);
    await reload.clear();
});

it('cannot silently resume an ordinary creation as a matched event', async () => {
    configureApiClient({ apiBaseUrl: 'https://ordinary.example' });
    await saveEventGuestAccess(guestRoomProofKey(source), access);
    const creation = new TemporaryRoomCreation(source);
    const post = vi.fn(async () => {
        throw new Error('Response lost');
    });
    vi.stubGlobal('fetch', post);
    await expect(creation.startEvent(event)).rejects.toThrow('Response lost');
    await expect(creation.startEvent({ ...event, match })).rejects.toThrow(/pending/i);
    expect(post).toHaveBeenCalledTimes(1);
    await creation.clear();
});

it('sends nothing when the gathering credential is missing or the specified source is outside the scope', async () => {
    configureApiClient({ apiBaseUrl: 'https://missing.example' });
    const post = vi.fn();
    vi.stubGlobal('fetch', post);
    const other = { ...source, workspaceId: 'other' };
    await saveEventGuestAccess(guestRoomProofKey(other), access);
    const creation = new TemporaryRoomCreation(source);
    await expect(creation.startEvent({ ...event, match: { ...match, source: other } })).rejects.toThrow();
    await expect(creation.startEvent({ ...event, match })).rejects.toThrow(/return to your room/i);
    expect(post).not.toHaveBeenCalled();
    await creation.clear();
});

it('stores the created lobby identity under the API endpoint used by the request', async () => {
    const apiBaseUrl = 'https://original.example';
    const room = { ...source, groupId: 'guest-event' };
    configureApiClient({ apiBaseUrl });
    const creation = new TemporaryRoomCreation(source);
    configureApiClient({ apiBaseUrl: 'https://second.example' });
    vi.stubGlobal('fetch', async () => Response.json({ room, access }));
    await creation.startEvent(event);
    expect(await readGuestEventAccess(guestRoomProofKey(room, apiBaseUrl))).toEqual(access);
    expect(await readGuestEventAccess(guestRoomProofKey(room))).toBeNull();
    await creation.clear();
});
