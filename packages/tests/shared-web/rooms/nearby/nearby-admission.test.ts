import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';

import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { NearbyAdmission } from '@shared-web/browser/rooms/nearby/nearby-admission.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

afterEach(() => vi.unstubAllGlobals());

it('recovers a lost request, then recovers the granted seat after a competing cancel without reapplying', async () => {
    const scope = { applicationId: 'gather', workspaceId: crypto.randomUUID() };
    const roomRef = { ...scope, groupId: 'home' };
    const application = 'a'.repeat(64);
    const access = {
        clientId: 'visitor',
        sessionId: 'session',
        accessToken: 'test-access',
        issuedAtEpochMs: 100,
        expiresAtEpochMs: 100 + ROOM_GUEST_LIFETIME_MS
    };
    const submissions: { url: string; body: string; }[] = [];
    const proofs = new Set<string>();
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
        if (url.endsWith('/resolve')) {
            return Response.json({ roomRef, kind: 'room' });
        }
        const body = String(options.body);
        const fields = JSON.parse(body);
        proofs.add(fields.guestSecret);
        if (fields.action === 'request') {
            submissions.push({ url, body });
            if (submissions.length === 1) {
                throw new TypeError('Response lost');
            }
            return Response.json({ status: 'pending', application });
        }
        expect(fields.application).toBe(application);
        if (fields.action === 'cancel') {
            return Response.json({ status: 'unavailable' });
        }
        expect(url.endsWith('/status')).toBe(true);
        return Response.json({ status: 'admitted', access });
    });
    const { signal } = new AbortController();
    await expect(NearbyAdmission.request(scope, 'b'.repeat(64), 'Finn', signal)).rejects.toThrow('Response lost');
    const visit = await NearbyAdmission.resume(scope, signal);
    if (!visit) {
        throw new Error('Missing saved request');
    }
    expect(visit).toMatchObject({ roomRef, application, displayName: 'Finn', kind: 'room' });
    expect(await NearbyAdmission.resume(scope, signal)).toEqual(visit);
    expect(await NearbyAdmission.resume({ ...scope, workspaceId: 'another' }, signal)).toBeNull();
    expect(submissions).toHaveLength(2);
    expect(submissions[1]).toEqual(submissions[0]);
    const guest = new NearbyAdmission(visit);
    expect(await new GuestEventTransfer(roomRef).savedAccess()).toBeNull();
    expect(await guest.cancel(signal)).toEqual({ status: 'admitted', access });
    expect(proofs.size).toBe(1);
    await guest.clear();
    expect(await NearbyAdmission.resume(scope, signal)).toBeNull();
    expect(await new GuestEventTransfer(roomRef).savedAccess()).toEqual(access);
});

it('refuses selection outside the requested scope before creating guest proof', async () => {
    const scope = { applicationId: 'test', workspaceId: crypto.randomUUID() };
    const fetch = vi.fn(async () => Response.json({ roomRef: { ...scope, workspaceId: 'other', groupId: 'room' }, kind: 'event' }));
    vi.stubGlobal('fetch', fetch);
    const { signal } = new AbortController();
    await expect(NearbyAdmission.request(scope, 'e'.repeat(64), 'Mia', signal)).rejects.toThrow('another workspace');
    expect(await NearbyAdmission.resume(scope, signal)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
});
