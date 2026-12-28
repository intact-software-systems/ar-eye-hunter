import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';

import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { NearbyAdmission } from '@shared-web/browser/rooms/nearby/nearby-admission.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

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
    await expect(NearbyAdmission.request({ scope, handle: 'b'.repeat(64), displayName: 'Finn', signal })).rejects.toThrow('Response lost');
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
    await expect(NearbyAdmission.request({ scope, handle: 'e'.repeat(64), displayName: 'Mia', signal })).rejects.toThrow('another workspace');
    expect(await NearbyAdmission.resume(scope, signal)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
});

async function resumeExpiredVisit() {
    const scope = { applicationId: 'pickup', workspaceId: crypto.randomUUID() };
    const roomRef = { ...scope, groupId: 'court' };
    const { signal } = new AbortController();
    const status = vi.fn(async () =>
        Response.json({
            type: 'api-mutation-failure',
            version: 'canonical.v2',
            status: 403,
            code: 'guest-access-ended',
            message: 'Guest access to this room has ended.',
            issues: null,
            denial: null,
            retry: null
        }, { status: 403 })
    );
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
        if (url.endsWith('/resolve')) {
            return Response.json({ roomRef, kind: 'room' });
        }
        if (url.endsWith('/status')) {
            return status();
        }
        return JSON.parse(String(options.body)).action === 'request'
            ? Response.json({ status: 'pending', application: 'a'.repeat(64) })
            : Response.json({ status: 'unavailable' });
    });
    await NearbyAdmission.request({ scope, handle: 'b'.repeat(64), displayName: 'Finn', signal });
    const visit = await NearbyAdmission.resume(scope, signal);
    if (!visit) {
        throw new Error('Missing saved request');
    }
    return { admission: new NearbyAdmission(visit), status, signal, scope };
}

it('settles an expired approved visit after reload, including cancellation racing a prior approval', async () => {
    const { admission, signal, scope } = await resumeExpiredVisit();
    await expect(admission.status(signal)).resolves.toEqual({ status: 'unavailable' });
    await expect(admission.cancel(signal)).resolves.toEqual({ status: 'unavailable' });
    await admission.clear();
    expect(await NearbyAdmission.resume(scope, signal)).toBeNull();
});

it('does not infer an ended guest seat from a generic 403', async () => {
    const { admission, status, signal } = await resumeExpiredVisit();
    status.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(admission.status(signal)).rejects.toMatchObject({ status: 403 });
});

it('retries a temporary failure but stops watching when approved access has ended', async () => {
    const { admission, status, signal } = await resumeExpiredVisit();
    status.mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal('document', { visibilityState: 'visible' });
    vi.stubGlobal('navigator', { onLine: true });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const states: string[] = [];
    const stop = admission.watch((state, error) => {
        states.push(error ? 'error' : state!.status);
        (states.length === 1 ? first : second).resolve();
    }, signal);
    try {
        await first.promise;
        await vi.advanceTimersByTimeAsync(2000);
        await second.promise;
        expect(states).toEqual(['error', 'unavailable']);
        await vi.advanceTimersByTimeAsync(4000);
        expect(status).toHaveBeenCalledTimes(2);
    }
    finally {
        stop();
    }
});
