import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AuthSession } from '@shared/api/api-config.ts';
import type { WebSocketClientCallbacks } from '@shared/websocket/json-web-socket-client.ts';

import { createAuthSessionApiHttpError, createAuthSessionGroupSnapshot } from '../auth-session-contract-fixtures.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { readAuthSessionContractMocks, resetAuthSessionContractMocks } from './browser-auth-session-contract-fixture.ts';

const mocks = readAuthSessionContractMocks();
installFakeBroadcastChannelPerTest();
beforeEach(resetAuthSessionContractMocks);

afterEach(() => vi.restoreAllMocks());

async function guestRound(now = 1_600) {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const pointReads = await import('@shared-web/browser/state-read/point-read.ts');
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const room = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'town' };
    const guest = { ...mocks.ctx.session, guestRoom: room, expiresAtEpochMs: 1_500 };
    let stored: typeof guest | undefined = guest;
    mocks.readSession.mockImplementation(() => stored);
    mocks.clearSession.mockImplementation(() => {
        stored = undefined;
    });
    const snapshot = createAuthSessionGroupSnapshot(room.groupId, [guest.clientId]);
    const member = { ...snapshot.members[0], guestLease: { admittedAtEpochMs: 500, expiresAtEpochMs: 1_500 } };
    const round = {
        name: 'guest-play',
        phase: 'playing',
        startedAtRevision: 1,
        status: 'running',
        revision: 1,
        endsAtEpochMs: 3_000,
        guestParticipants: [{ principalId: guest.clientId, leaseExpiresAtEpochMs: 1_500, endsAtEpochMs: 3_000 }]
    };
    const active = {
        ...snapshot,
        causalRevision: { groupRevision: 1, presenceRevision: 1 },
        members: [member],
        group: { ...snapshot.group, kind: 'room' as const, metadata: { rallarRoomClocks: [round] } }
    };
    const read = vi.spyOn(pointReads, 'readStateGroupSnapshot').mockResolvedValue({
        snapshot: active,
        source: 'durable',
        groupRevision: 1,
        presenceRevision: 1
    });
    const facade = createRallarFacade();
    expect(facade.auth.restore()).toEqual(guest);
    const closed = (groupRevision: number) => ({
        ...active,
        group: { ...active.group, metadata: {} },
        causalRevision: { ...active.causalRevision, groupRevision }
    });
    return { facade, guest, room, read, active, closed, stored: () => stored };
}

it('keeps a connected guest in the current occurrence from admission expiry until cutoff', async () => {
    const { facade, stored, guest } = await guestRound(1_000);
    await facade.connect();
    await vi.advanceTimersByTimeAsync(499);
    expect(facade.isConnected()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(stored()).toEqual(guest);
    await vi.advanceTimersByTimeAsync(1_499);
    expect(facade.isConnected()).toBe(true);
    expect(stored()).toEqual(guest);
    await vi.advanceTimersByTimeAsync(1);
    expect(stored()).toBeUndefined();
    expect(facade.isConnected()).toBe(false);
});

/** The round of the fixture runs on, so that a room read that comes late still finds it. */
function extendRound(round: Awaited<ReturnType<typeof guestRound>>, endsAtEpochMs: number): void {
    const [clock] = round.active.group.metadata.rallarRoomClocks;
    clock.endsAtEpochMs = endsAtEpochMs;
    clock.guestParticipants[0].endsAtEpochMs = endsAtEpochMs;
}

describe('a guest whose room cannot be read at the session\'s own expiry stays connected', () => {
    it.each(['open', 'closed'])('and it is asked again until the server answers, with its socket %s', async (socket) => {
        const fixture = await guestRound(1_000);
        const { facade, guest, read, stored } = fixture;
        extendRound(fixture, 20_000);
        read.mockRejectedValue(new TypeError('Temporary transport interruption'));
        await facade.connect();
        if (socket === 'closed') {
            closeSocket(1006);
        }
        await vi.advanceTimersByTimeAsync(10_000);
        expect(stored()).toEqual(guest);
        expect(facade.isConnected()).toBe(true);

        read.mockResolvedValue({ snapshot: fixture.active, source: 'durable', groupRevision: 1, presenceRevision: 1 });
        await vi.advanceTimersByTimeAsync(8_999);
        expect(facade.isConnected()).toBe(true);
        await vi.advanceTimersByTimeAsync(1);
        expect(stored()).toBeUndefined();
        expect(facade.isConnected()).toBe(false);
    });

    it('when the page connects only then, and is told once the server says that the seat has ended', async () => {
        const { facade, read, stored } = await guestRound();
        const heard: string[] = [];
        facade.auth.onChange(({ reason }) => void heard.push(reason), { emitCurrent: false });
        read.mockRejectedValueOnce(new TypeError('Temporary transport interruption'));

        await facade.connect();
        expect(facade.isConnected()).toBe(true);
        expect(heard).toEqual([]);

        read.mockRejectedValue(createAuthSessionApiHttpError(403, SEAT_DENIED));
        await vi.advanceTimersByTimeAsync(2_000);
        expect(heard).toEqual(['expired']);
        expect(stored()).toBeUndefined();
        expect(facade.isConnected()).toBe(false);
    });

    it('for no longer than one unanswered question holds up its connect', async () => {
        const { facade, read } = await guestRound();
        const askedAt = recordRoomReads({ read }, waitForAbort);
        const connecting = facade.connect();
        await vi.waitFor(() => expect(askedAt).toHaveLength(1));
        await vi.advanceTimersByTimeAsync(10_000);
        await connecting;
        expect(facade.isConnected()).toBe(true);
    });
});

/** The page's room reads from here on, each by the time it was made, and answered as `answer` says. */
function recordRoomReads(
    { read }: Pick<Awaited<ReturnType<typeof guestRound>>, 'read'>,
    answer: (signal: AbortSignal | undefined) => Promise<never>
): number[] {
    const startedAt = Date.now();
    const askedAt: number[] = [];
    read.mockImplementation((_groupId, _scope, options) => {
        askedAt.push(Date.now() - startedAt);
        return answer(options?.signal);
    });
    return askedAt;
}

async function denySeat(): Promise<never> {
    throw createAuthSessionApiHttpError(403, SEAT_DENIED);
}

/** A request the server never answers: it ends only as its caller's signal does. */
function waitForAbort(signal: AbortSignal | undefined): Promise<never> {
    const { promise, reject } = Promise.withResolvers<never>();
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    return promise;
}

it('a guest told that the seat has ended while the page asks about its finish sees no failure of either', async () => {
    const { facade, read, stored } = await guestRound();
    const reported: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((message) => void reported.push(message));
    const answers: PromiseWithResolvers<never>[] = [];
    read.mockImplementation((_groupId, _scope, options) => {
        const answer = Promise.withResolvers<never>();
        answers.push(answer);
        return Promise.race([answer.promise, waitForAbort(options?.signal)]);
    });
    const connecting = facade.connect().catch((error: Error) => error);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    closeSocket(1008);
    await vi.advanceTimersByTimeAsync(0);
    answers.at(-1)?.reject(createAuthSessionApiHttpError(403, SEAT_DENIED));

    expect(await connecting).toEqual(new Error('The room guest session ended before connection completed.'));
    expect(stored()).toBeUndefined();
    expect(reported).toEqual([]);
});

it('ends the finishing guest when its closed socket hid that the round closed early', async () => {
    const { facade, read, closed, stored } = await guestRound();
    await facade.connect();
    read.mockResolvedValue({ snapshot: closed(2), source: 'durable', groupRevision: 2, presenceRevision: 1 });
    closeSocket(1008);
    await vi.advanceTimersByTimeAsync(0);
    expect(stored()).toBeUndefined();
    expect(facade.isConnected()).toBe(false);
});

it.each([0, 2])('resolves room revision %i arriving during durable verification of revision 1', async (revision) => {
    const { facade, active, closed, read, stored } = await guestRound();
    const started = Promise.withResolvers<void>();
    const received = Promise.withResolvers<void>();
    read.mockImplementationOnce(async () => {
        started.resolve();
        await received.promise;
        return { snapshot: active, source: 'durable', groupRevision: 1, presenceRevision: 1 };
    });
    const connecting = facade.connect();
    await started.promise;
    for (const [notify] of mocks.onCacheChange.mock.calls) {
        await notify({ clients: [], groups: [closed(revision)] });
    }
    received.resolve();
    if (revision === 2) {
        await expect(connecting).rejects.toThrow();
    }
    else {
        await connecting;
        expect(facade.isConnected()).toBe(true);
        await vi.advanceTimersByTimeAsync(1_400);
    }
    expect(stored()).toBeUndefined();
});

it.each(['snapshot', 'policy-close'])('ends the finishing guest on early close delivered by %s', async (event) => {
    const { facade, read, closed, stored } = await guestRound();
    await facade.connect();
    if (event === 'policy-close') {
        read.mockRejectedValueOnce(createAuthSessionApiHttpError(403, 'Room access ended'));
        for (const [, listener] of mocks.webSocket.onWebsocketCallbacksDo.mock.calls) {
            listener.onClose?.(new CloseEvent('close', { code: 1008 }));
        }
    }
    else {
        for (const [notify] of mocks.onCacheChange.mock.calls) {
            await notify({ clients: [], groups: [closed(2)] });
        }
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(stored()).toBeUndefined();
    expect(facade.isConnected()).toBe(false);
});

it('ends the finishing guest at the granted end, when a room seen later names a later one', async () => {
    const round = await guestRound();
    await round.facade.connect();
    const later = structuredClone(round.active);
    later.causalRevision.groupRevision = 2;
    extendRound({ ...round, active: later }, 9_000);
    for (const [notify] of mocks.onCacheChange.mock.calls) {
        await notify({ clients: [], groups: [later] });
    }
    await vi.advanceTimersByTimeAsync(1_399);
    expect(round.stored()).toEqual(round.guest);
    await vi.advanceTimersByTimeAsync(1);
    expect(round.stored()).toBeUndefined();
});

it('verifies the seat again when a retired clock is replaced during a finishing occurrence', async () => {
    const { facade, read, stored } = await guestRound();
    const { createDefaultBrowserServerClockFixture } = await import('../connection/browser-server-clock-fixture.ts');
    const { createBrowserRtcCaptureReceiptFixture } = await import('../rtc/browser-rtc-capture-fixture.ts');
    const clock = createDefaultBrowserServerClockFixture();
    mocks.initialiseMiddleware.mockResolvedValueOnce({
        middleware: mocks.ctx.middleware,
        serverClock: clock,
        rtcCaptureReceipt: createBrowserRtcCaptureReceiptFixture(),
        checkpoints: []
    });
    await facade.connect();
    await clock.close();
    expect(facade.isConnected()).toBe(false);
    read.mockRejectedValueOnce(createAuthSessionApiHttpError(403, 'Room access ended'));
    await expect(facade.connect()).rejects.toThrow();
    expect(stored()).toBeUndefined();
});

/** The page's socket reports the event to every callback the page registered on it. */
function deliverToSocket(deliver: (callbacks: WebSocketClientCallbacks) => void): void {
    for (const [, callbacks] of mocks.webSocket.onWebsocketCallbacksDo.mock.calls) {
        deliver(callbacks);
    }
}

function closeSocket(code: number, reason = ''): void {
    deliverToSocket((callbacks) => callbacks.onClose?.(new CloseEvent('close', { code, reason })));
}

/** The page's reconnect got no URL, and so no socket, because the server refused its ticket. */
function refuseTicket(status: number): void {
    deliverToSocket((callbacks) => callbacks.onUrlFailed?.(createAuthSessionApiHttpError(status, SEAT_DENIED)));
}

const SEAT_DENIED = 'Guest access to this room has ended.';

/** A guest of a court or a room with most of the visit still ahead, and what its app hears about the session. */
async function seatedGuest(session: Partial<AuthSession> = {}) {
    const fixture = await guestRound(1_000);
    fixture.active.members[0].guestLease.expiresAtEpochMs = 10_000_000;
    const guest = { ...fixture.guest, expiresAtEpochMs: 10_000_000, ...session };
    mocks.readSession.mockReturnValue(guest);
    mocks.clearSession.mockImplementation(() => {
        mocks.readSession.mockReturnValue(undefined);
    });
    const heard: string[] = [];
    fixture.facade.auth.onChange(({ reason }) => void heard.push(reason), { emitCurrent: false });
    await fixture.facade.connect();
    return { ...fixture, heard };
}

describe('a guest is told that the seat has ended', () => {
    it.each([401, 403, 404])('when the server ends the seat before its own expiry and the room answers %i', async (status) => {
        const { facade, read, heard } = await seatedGuest();
        read.mockRejectedValue(createAuthSessionApiHttpError(status, SEAT_DENIED));

        closeSocket(1008, 'Guest membership ended');
        await vi.advanceTimersByTimeAsync(0);

        // No word of a removal: the server closes and answers the same way for every ended seat.
        expect(heard).toEqual(['expired']);
        expect(facade.auth.isLoggedIn()).toBe(false);
        expect(facade.isConnected()).toBe(false);
    });

    it('once: the connection and the room reads stop with the session', async () => {
        const { facade, read, heard } = await seatedGuest();
        const askedAt = recordRoomReads({ read }, denySeat);

        closeSocket(1008);
        closeSocket(1008);
        await vi.advanceTimersByTimeAsync(600_000);

        expect(heard).toEqual(['expired']);
        expect(askedAt).toEqual([0]);
        expect(facade.isConnected()).toBe(false);
    });

    it('when the seat ended while the page had no connection, so no policy close reached it', async () => {
        const { read, heard } = await seatedGuest();
        read.mockRejectedValue(new TypeError('No network'));

        closeSocket(1006);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(heard).toEqual([]);

        read.mockRejectedValue(createAuthSessionApiHttpError(403, SEAT_DENIED));
        await vi.advanceTimersByTimeAsync(30_000);
        expect(heard).toEqual(['expired']);
    });

    it('as soon as the server refuses its ticket after an offline spell, however long the next question waits', async () => {
        const { read, heard } = await seatedGuest();
        read.mockRejectedValue(new TypeError('No network'));
        closeSocket(1006);
        await vi.advanceTimersByTimeAsync(61_000);
        read.mockRejectedValue(createAuthSessionApiHttpError(403, SEAT_DENIED));
        refuseTicket(403);
        await vi.advanceTimersByTimeAsync(0);
        expect(heard).toEqual(['expired']);
    });

    it('when the socket closed while the page was still connecting, so that it heard no close', async () => {
        const connect = mocks.initialiseMiddleware.getMockImplementation();
        mocks.initialiseMiddleware.mockImplementationOnce(async (...input) => {
            if (!connect) {
                throw new Error('The page has no middleware to connect.');
            }
            const connection = await connect(...input);
            closeSocket(1008);
            return connection;
        });
        const { read, heard } = await seatedGuest();
        read.mockRejectedValue(createAuthSessionApiHttpError(403, SEAT_DENIED));
        await vi.advanceTimersByTimeAsync(0);
        expect(heard).toEqual([]);

        refuseTicket(403);
        await vi.advanceTimersByTimeAsync(0);
        expect(heard).toEqual(['expired']);
    });

    it('when the server refuses the seat its room presence and then closes the socket', async () => {
        const { facade, room, read, heard } = await seatedGuest();
        read.mockRejectedValue(createAuthSessionApiHttpError(403, SEAT_DENIED));
        mocks.joinStateGroup.mockRejectedValueOnce(createAuthSessionApiHttpError(403, SEAT_DENIED));
        await expect(facade.rooms.join(room, { presenceOnly: true })).rejects.toThrow(SEAT_DENIED);

        closeSocket(1008, 'Guest membership ended');
        await vi.advanceTimersByTimeAsync(0);
        expect(heard).toEqual(['expired']);
    });

    it('when the server refuses the connect of a seat that has ended', async () => {
        const { facade, read } = await guestRound(1_000);
        const heard: string[] = [];
        facade.auth.onChange(({ reason }) => void heard.push(reason), { emitCurrent: false });
        mocks.initialiseMiddleware.mockRejectedValue(createAuthSessionApiHttpError(403, SEAT_DENIED));
        read.mockRejectedValue(createAuthSessionApiHttpError(403, SEAT_DENIED));

        await expect(facade.connect()).rejects.toThrow(SEAT_DENIED);

        expect(heard).toEqual(['expired']);
    });
});

describe('a connect refused for a seat that has ended', () => {
    it('is answered within the time its caller gave it, when the room does not answer', async () => {
        const { facade, read } = await guestRound(1_000);
        mocks.initialiseMiddleware.mockRejectedValue(createAuthSessionApiHttpError(403, SEAT_DENIED));
        const askedAt = recordRoomReads({ read }, waitForAbort);
        let answered: Error | undefined;
        void facade.connect({ timeoutMs: 700 }).catch((error: Error) => {
            answered = error;
        });
        await vi.waitFor(() => expect(askedAt).toHaveLength(1));
        await vi.advanceTimersByTimeAsync(700);
        expect(answered?.message).toContain(SEAT_DENIED);
    });

    it('is reported as refused, also when the page fails to end the session', async () => {
        const { facade, read } = await guestRound(1_000);
        const reported = vi.spyOn(console, 'error').mockImplementation(() => {});
        mocks.initialiseMiddleware.mockRejectedValue(createAuthSessionApiHttpError(403, SEAT_DENIED));
        read.mockRejectedValue(createAuthSessionApiHttpError(403, SEAT_DENIED));
        mocks.clearSession.mockImplementation(() => {
            throw new Error('The storage is locked');
        });
        await expect(facade.connect()).rejects.toThrow(SEAT_DENIED);
        expect(reported).toHaveBeenCalledWith('Failed to end the Rallar guest session', new Error('The storage is locked'));
    });
});

describe('a guest whose seat stands is told nothing', () => {
    it('when the socket keeps closing: another close neither brings the next question forward nor puts it off', async () => {
        const { read, heard } = await seatedGuest();
        const askedAt = recordRoomReads({ read }, () => Promise.reject(new TypeError('No network')));
        for (let second = 0; second < 31; second += 1) {
            closeSocket(1006);
            await vi.advanceTimersByTimeAsync(1_000);
        }
        expect(askedAt).toEqual([2_000, 6_000, 14_000, 30_000]);
        expect(heard).toEqual([]);
    });

    it('when its ticket is refused for another reason than the seat', async () => {
        const { read, heard } = await seatedGuest();
        const askedAt = recordRoomReads({ read }, denySeat);
        refuseTicket(429);
        await vi.advanceTimersByTimeAsync(600_000);
        expect(askedAt).toEqual([]);
        expect(heard).toEqual([]);
    });

    it('when the room cannot be read: it is asked again with growing waits, and never more than 30 s apart', async () => {
        const { facade, read, heard } = await seatedGuest();
        const failures = [
            new TypeError('No network'),
            createAuthSessionApiHttpError(503, 'Restarting'),
            new DOMException('The read timed out', 'TimeoutError')
        ];
        const askedAt = recordRoomReads({ read }, () => Promise.reject(failures[askedAt.length % failures.length]));

        closeSocket(1008);
        await vi.advanceTimersByTimeAsync(120_000);

        expect(askedAt).toEqual([0, 2_000, 6_000, 14_000, 30_000, 60_000, 90_000, 120_000]);
        expect(heard).toEqual([]);
        expect(facade.auth.isLoggedIn()).toBe(true);
    });

    it('when the room still seats the guest after a policy close', async () => {
        const { facade, heard } = await seatedGuest();
        closeSocket(1008);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(heard).toEqual([]);
        expect(facade.isConnected()).toBe(true);
    });

    it('when the socket opens again: a denied read that was under way no longer counts, and none follows', async () => {
        const { read, heard } = await seatedGuest();
        const answer = Promise.withResolvers<never>();
        const askedAt = recordRoomReads({ read }, () => answer.promise);
        closeSocket(1008);
        await vi.advanceTimersByTimeAsync(0);

        deliverToSocket((callbacks) => callbacks.onOpen?.(new Event('open')));
        answer.reject(createAuthSessionApiHttpError(403, SEAT_DENIED));
        await vi.advanceTimersByTimeAsync(600_000);

        expect(heard).toEqual([]);
        expect(askedAt).toEqual([0]);
    });

    it('when a second tab of the visit takes the connection', async () => {
        const { facade, read, heard } = await seatedGuest();
        read.mockRejectedValue(createAuthSessionApiHttpError(403, SEAT_DENIED));
        closeSocket(1000, 'connection-replaced');
        await vi.advanceTimersByTimeAsync(600_000);
        expect(heard).toEqual([]);
        expect(facade.auth.isLoggedIn()).toBe(true);
    });

    it('when the server refuses the connect for another reason than the seat', async () => {
        const { facade } = await guestRound(1_000);
        const heard: string[] = [];
        facade.auth.onChange(({ reason }) => void heard.push(reason), { emitCurrent: false });
        mocks.initialiseMiddleware.mockRejectedValue(createAuthSessionApiHttpError(403, 'Not allowed'));
        await expect(facade.connect()).rejects.toThrow('Not allowed');
        expect(heard).toEqual([]);
    });
});

describe('the guest of an event court whose court seat ends', () => {
    const eventLobby = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'lounge' };

    it('stays signed in while the session\'s own time lasts, and the court connection stops', async () => {
        const { facade, read, heard } = await seatedGuest({ eventLobby, expiresAtEpochMs: 700_000 });
        read.mockRejectedValue(createAuthSessionApiHttpError(403, SEAT_DENIED));
        closeSocket(1008);
        await vi.advanceTimersByTimeAsync(600_000);
        expect(heard).toEqual([]);
        expect(facade.auth.isLoggedIn()).toBe(true);
        expect(facade.isConnected()).toBe(false);
    });

    it('keeps the session past its own expiry when the seat ended earlier: without a connection no clock ends it', async () => {
        const { facade, read, heard } = await seatedGuest({ eventLobby, expiresAtEpochMs: 5_000 });
        read.mockRejectedValue(createAuthSessionApiHttpError(403, SEAT_DENIED));
        closeSocket(1008);
        await vi.advanceTimersByTimeAsync(600_000);
        expect(heard).toEqual([]);
        expect(facade.auth.isLoggedIn()).toBe(true);
    });

    it.each(['the policy close', 'the timer'])('is told so when it ends at the session\'s own expiry and %s says so first', async (first) => {
        const { facade, read, heard } = await seatedGuest({ eventLobby, expiresAtEpochMs: 5_000 });
        read.mockRejectedValue(createAuthSessionApiHttpError(403, SEAT_DENIED));
        if (first === 'the policy close') {
            vi.setSystemTime(5_000);
            closeSocket(1008);
        }
        await vi.advanceTimersByTimeAsync(4_000);
        expect(heard).toEqual(['expired']);
        expect(facade.isConnected()).toBe(false);
    });
});

it('never asks a room about a registered player whose socket closes', async () => {
    const { facade, read, heard } = await seatedGuest({ guestRoom: undefined });
    const askedAt = recordRoomReads({ read }, denySeat);
    for (const code of [1008, 1006]) {
        closeSocket(code);
        await vi.advanceTimersByTimeAsync(600_000);
    }
    expect(askedAt).toEqual([]);
    expect(heard).toEqual([]);
    expect(facade.isConnected()).toBe(true);
});

it('plays the round that began while a read from before the seat\'s own expiry was still under way', async () => {
    const seated = await guestRound(1_000);
    const { facade, read, active, closed, stored, guest } = seated;
    const early = Promise.withResolvers<Awaited<ReturnType<typeof read>>>();
    read.mockImplementationOnce(() => early.promise);
    await facade.connect();
    closeSocket(1008);
    await vi.advanceTimersByTimeAsync(0);
    deliverToSocket((callbacks) => callbacks.onOpen?.(new Event('open')));
    await vi.advanceTimersByTimeAsync(500);
    const round = { ...active, causalRevision: { groupRevision: 2, presenceRevision: 1 } };
    extendRound(seated, 9_000);
    read.mockResolvedValue({ snapshot: round, source: 'durable', groupRevision: 2, presenceRevision: 1 });
    early.resolve({ snapshot: closed(1), source: 'durable', groupRevision: 1, presenceRevision: 1 });
    await vi.advanceTimersByTimeAsync(7_499);
    expect(stored()).toEqual(guest);
    expect(facade.isConnected()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(stored()).toBeUndefined();
});

it('asks the room again at the seat\'s own expiry, so a round that began after a policy close is played to its end', async () => {
    const { facade, read, active, closed, stored, guest } = await guestRound(1_000);
    read.mockResolvedValueOnce({ snapshot: closed(1), source: 'durable', groupRevision: 1, presenceRevision: 1 });
    await facade.connect();
    closeSocket(1008);
    await vi.advanceTimersByTimeAsync(0);
    deliverToSocket((callbacks) => callbacks.onOpen?.(new Event('open')));
    read.mockResolvedValue({
        snapshot: { ...active, causalRevision: { groupRevision: 2, presenceRevision: 1 } },
        source: 'durable',
        groupRevision: 2,
        presenceRevision: 1
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(stored()).toEqual(guest);
    expect(facade.isConnected()).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(stored()).toBeUndefined();
});
