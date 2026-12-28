import { expect, it } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { NearbyAdvertisement } from '@shared-web/browser/rooms/nearby/nearby-advertisement.ts';
import type { NearbyRoomChange } from '@shared-web/browser/rooms/nearby/nearby-room-api.ts';
import type { RallarAuthChangeListener } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { NearbyRoomResult } from '@shared/api/nearby/nearby-room.ts';
import { waitForNextTask } from '@shared/resilience/timing/wait-for-next-task.ts';

import { createManualTimers } from '../../../shared/resilience/manual-timers.ts';

const roomRef = { applicationId: 'table', workspaceId: 'home', groupId: 'private' };
const session = { guestRoom: roomRef, clientId: 'host', sessionId: 'one', accessToken: 'fixture', username: 'Guest', expiresAtEpochMs: 100_000 };
const active = { status: 'active', handle: '1'.repeat(64), expiresAtEpochMs: 60_000 } as const;
const stopped = { status: 'stopped' } as const;

class Host {
    readonly timers = createManualTimers(0);
    readonly roomRef = roomRef;
    readonly session = session;
    readonly label = 'Friday';
    readonly requests: NearbyRoomChange[] = [];
    readonly states: NearbyAdvertisement.State[] = [];
    readonly authListeners = new Set<RallarAuthChangeListener>();
    readonly activityListeners = new Set<() => void>();
    visible = true;
    next = Promise.withResolvers<NearbyAdvertisement.State>();
    readonly auth = {
        onChange: (listener: RallarAuthChangeListener) => {
            this.authListeners.add(listener);
            void listener({ reason: 'current', session, authenticated: true });
            return () => this.authListeners.delete(listener);
        }
    };
    readonly activity = {
        isActive: () => this.visible,
        onChange: (listener: () => void) => {
            this.activityListeners.add(listener);
            return () => this.activityListeners.delete(listener);
        }
    };
    readonly requestId = () => crypto.randomUUID();
    readonly onChange = (state: NearbyAdvertisement.State) => {
        this.states.push(state);
        this.next.resolve(state);
        this.next = Promise.withResolvers<NearbyAdvertisement.State>();
    };
    respond = async (change: NearbyRoomChange): Promise<NearbyRoomResult> => change.request.action === 'stop' ? stopped : active;
    readonly change = async (change: NearbyRoomChange) => {
        this.requests.push(change);
        return this.respond(change);
    };
    setVisible(value: boolean) {
        this.visible = value;
        for (const listener of this.activityListeners) {
            listener();
        }
    }
    replaceSession() {
        for (const listener of this.authListeners) {
            void listener({ reason: 'login', session: { ...session, sessionId: 'another' }, authenticated: true });
        }
    }
}

it('starts only while active, renews the lease and withdraws before advertising again', async () => {
    const host = new Host();
    host.visible = false;
    const stop = NearbyAdvertisement.start(host, host);
    expect(await host.next.promise).toEqual({ status: 'paused' });
    expect(host.requests).toHaveLength(0);
    host.setVisible(true);
    expect(await host.next.promise).toEqual(active);
    await waitForNextTask();
    await host.timers.advance(20_000);
    host.setVisible(false);
    expect(await host.next.promise).toEqual({ status: 'paused' });
    await host.timers.advance(90_000);
    expect(host.timers.pendingCount()).toBe(0);
    host.setVisible(true);
    expect(await host.next.promise).toEqual(active);
    await expect(stop()).resolves.toEqual(stopped);
    expect(host.requests.map((change) => change.request)).toEqual([
        { action: 'advertise', label: 'Friday' },
        { action: 'renew', handle: active.handle },
        { action: 'stop', handle: active.handle },
        { action: 'advertise', label: 'Friday' },
        { action: 'stop', handle: active.handle }
    ]);
    expect(new Set(host.requests.map((change) => change.requestId)).size).toBe(5);
    expect(host.timers.pendingCount() + host.authListeners.size + host.activityListeners.size).toBe(0);
});

it('withdraws a late start with the original credential after login changes', async () => {
    const host = new Host();
    const pending = Promise.withResolvers<NearbyRoomResult>();
    const started = Promise.withResolvers<void>();
    host.respond = async (change) => {
        if (change.request.action === 'stop') {
            return stopped;
        }
        started.resolve();
        return pending.promise;
    };
    const stop = NearbyAdvertisement.start(host, host);
    await started.promise;
    host.replaceSession();
    expect(host.states).toEqual([{ status: 'uncertain', error: undefined }]);
    pending.resolve(active);
    await expect(stop()).resolves.toEqual(stopped);
    expect(host.requests[1]).toMatchObject({ session, roomRef, request: { action: 'stop', handle: active.handle } });
    expect(host.states.map((state) => state.status)).toEqual(['uncertain', 'stopped']);
    expect(host.authListeners.size + host.activityListeners.size + host.timers.pendingCount()).toBe(0);
});

it('retries an ambiguous reply with its original identity and reports unconfirmed withdrawal', async () => {
    const host = new Host();
    const interrupted = new Error('response lost');
    host.respond = async () => {
        if (host.requests.length === 2) {
            return active;
        }
        throw interrupted;
    };
    const stop = NearbyAdvertisement.start(host, host);
    expect(await host.next.promise).toEqual(active);
    expect(await stop()).toEqual({ status: 'uncertain', error: interrupted });
    const ids = host.requests.map((change) => change.requestId);
    expect(ids).toEqual([ids[0], ids[0], ids[2], ids[2]]);
    expect(ids[0]).not.toBe(ids[2]);
    expect(host.timers.pendingCount()).toBe(0);
});

it.each(['unavailable', 'denied'])('keeps a lost publication uncertain when the retry is %s before admission', async (retry) => {
    const host = new Host();
    const interrupted = new Error('response lost');
    host.respond = async () => {
        if (host.requests.length === 1) {
            throw interrupted;
        }
        if (retry === 'denied') {
            throw new ApiHttpError('POST', '/nearby', 403, 'denied');
        }
        return { status: 'unavailable' };
    };
    const stop = NearbyAdvertisement.start(host, host);
    const state = await host.next.promise;
    expect(state).toEqual({ status: 'uncertain', error: interrupted });
    expect(await stop()).toEqual(state);
    expect(host.requests).toHaveLength(2);
    expect(host.requests[1].requestId).toBe(host.requests[0].requestId);
    expect(host.timers.pendingCount() + host.authListeners.size + host.activityListeners.size).toBe(0);
});

it('leaves a cancelled start uncertain after a lost reply, without readvertising', async () => {
    const host = new Host();
    const pending = Promise.withResolvers<NearbyRoomResult>();
    const started = Promise.withResolvers<void>();
    host.respond = async () => {
        started.resolve();
        return pending.promise;
    };
    const stop = NearbyAdvertisement.start(host, host);
    await started.promise;
    const completion = stop();
    const error = new Error('reply lost');
    pending.reject(error);
    expect(await completion).toEqual({ status: 'uncertain', error });
    expect(host.requests).toHaveLength(1);
    await expect(stop()).resolves.toEqual({ status: 'uncertain', error });
});

it('does not retry a definitive authorization failure', async () => {
    const host = new Host();
    const error = new ApiHttpError('POST', '/nearby', 403, 'denied');
    host.respond = async () => {
        throw error;
    };
    const stop = NearbyAdvertisement.start(host, host);
    expect(await host.next.promise).toEqual({ status: 'error', error });
    expect(await stop()).toEqual({ status: 'error', error });
    expect(host.requests).toHaveLength(1);
    expect(host.timers.pendingCount()).toBe(0);
});

it('does not retry an earlier publication after a pause and resume during a lost reply', async () => {
    const host = new Host();
    const pending = Promise.withResolvers<NearbyRoomResult>();
    const started = Promise.withResolvers<void>();
    host.respond = async () => {
        started.resolve();
        return pending.promise;
    };
    const stop = NearbyAdvertisement.start(host, host);
    await started.promise;
    host.setVisible(false);
    host.setVisible(true);
    pending.reject(new Error('offline'));
    expect(await host.next.promise).toMatchObject({ status: 'uncertain' });
    expect(host.requests).toHaveLength(1);
    await stop();
});
