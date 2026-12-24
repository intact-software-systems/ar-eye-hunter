import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { roomGuestAccessMode, roomGuestCredentialExpiresAt } from '@shared/api/room-guests/access.ts';
import { toExponentialBackoffMs } from '@shared/resilience/ComputeAsyncTask.ts';
import { Either } from '@shared/resilience/Either.ts';
import { sleepWithAbortReason } from '@shared/resilience/timing/sleep-with-abort-reason.ts';

import { ApiHttpError } from '../api/http-error.ts';
import { toAuthSessionKey } from '../auth/to-auth-session-key.ts';
import type { BrowserTransportRuntime } from '../connection/browser-transport-runtime.ts';
import { browserStateCacheLifecycle } from '../state-cache/browser-state-cache-lifecycle.ts';
import { readStateGroupSnapshot, type StateGroupSnapshotRead } from '../state-read/point-read.ts';

const SOCKET_CALLBACK_ID = 'rallar:guest:access';
const WS_POLICY_CLOSE_CODE = 1008;
const ENDED_ACCESS_STATUSES: readonly number[] = [401, 403, 404];
const SEAT_CHECK_RETRY_MS = 2_000;
const SEAT_CHECK_MAX_RETRY_MS = 30_000;
const SEAT_READ_TIMEOUT_MS = 10_000;

export interface ReadGuestRoomInput {
    readonly session: AuthSession;
    readonly room: GroupRef;
    /** The newest revision the page has seen; an older answer decides nothing. */
    readonly floor: GroupSnapshot['causalRevision'] | undefined;
    readonly signal: AbortSignal;
}

export namespace GuestSeatObserver {
    export interface Input {
        readonly session: AuthSession;
        readonly room: GroupRef;
        readonly connection: BrowserTransportRuntime.Connection;
        /** The room observed during the finishing window shortened it. */
        readonly changed: () => void;
        /** The server says that the seat has ended, whatever is left of the session's own time. */
        readonly ended: () => void;
    }
}

/**
 * Follows one guest's seat for the life of a connection. While the guest's socket is closed it asks the room whether
 * the seat still stands. At the session's own expiry a durable read may grant a finishing window, which later room
 * observations can only shorten.
 */
export class GuestSeatObserver {
    private latest: GroupSnapshot | undefined;
    private revision = -1;
    private cutoff: number | undefined;
    private expiredAt = 0;
    private finish: Promise<void> | undefined;
    private seatCheck: AbortController | undefined;
    private readonly input: GuestSeatObserver.Input;
    private readonly abort = new AbortController();
    private readonly signal: AbortSignal;

    constructor(input: GuestSeatObserver.Input) {
        this.input = input;
        this.signal = AbortSignal.any([this.abort.signal, input.connection.serverClock.signal]);
        const socket = input.connection.middleware.middleware.webSocketQueueBox.socket;
        const unsubscribe = browserStateCacheLifecycle.onChange(({ groups }) => this.observeRoom(groups));
        socket.onWebsocketCallbacksDo(SOCKET_CALLBACK_ID, {
            // The server opens a guest's socket only for a seat that stands.
            onOpen: () => this.seatCheck?.abort(),
            onClose: (event) => this.startSeatCheck(event.code)
        });
        this.signal.addEventListener('abort', () => {
            unsubscribe();
            socket.removeWebsocketCallbackById(SOCKET_CALLBACK_ID);
        }, { once: true });
    }

    /** The session's own expiry stands until the durable read at that expiry has answered. */
    get deadline(): number {
        return this.cutoff ?? this.input.session.expiresAtEpochMs;
    }

    /** Whether this is still the seat of the session on the connection. */
    follows(session: AuthSession, connection: BrowserTransportRuntime.Connection | undefined): boolean {
        return !this.signal.aborted && this.input.connection === connection &&
            toAuthSessionKey(this.input.session) === toAuthSessionKey(session);
    }

    stop(): void {
        this.abort.abort();
    }

    /** Asks once, at the session's own expiry, how long the seat may finish its round. */
    verifyFinish(nowEpochMs: number): Promise<void> {
        if (this.finish === undefined) {
            this.expiredAt = nowEpochMs;
            this.finish = this.readFinish();
        }
        return this.finish;
    }

    private observeRoom(groups: readonly GroupSnapshot[]): void {
        const snapshot = groups.find((candidate) => isSameGroupRef(candidate.group, this.input.room));
        if (!snapshot || snapshot.causalRevision.groupRevision <= this.revision) {
            return;
        }
        this.latest = snapshot;
        this.revision = snapshot.causalRevision.groupRevision;
        const observed = this.computeDeadline(snapshot);
        if (this.cutoff !== undefined && observed < this.cutoff) {
            this.cutoff = observed;
            this.input.changed();
        }
    }

    private async readFinish(): Promise<void> {
        for (;;) {
            const read = (await this.readRoom(this.signal)).right;
            if (read === undefined) {
                this.cutoff = 0;
                return;
            }
            const durable = this.computeDeadline(read.snapshot);
            if (!this.latest || this.revision <= read.groupRevision) {
                this.cutoff = durable;
                this.revision = read.groupRevision;
                return;
            }
            const observed = this.computeDeadline(this.latest);
            if (observed <= durable) {
                this.cutoff = observed;
                return;
            }
            // Only a new durable read at the observed revision may grant the longer window.
        }
    }

    /** A policy close is asked about at once. Any other close leaves the socket its first chance to open again. */
    private startSeatCheck(closeCode: number): void {
        const isPolicyClose = closeCode === WS_POLICY_CLOSE_CODE;
        if (!isPolicyClose && this.seatCheck?.signal.aborted === false) {
            return;
        }
        this.seatCheck?.abort();
        this.seatCheck = new AbortController();
        void this.checkSeat(AbortSignal.any([this.signal, this.seatCheck.signal]), isPolicyClose ? 0 : 1);
    }

    /** Only the server's own answer ends the seat; a read that fails says nothing about it and is tried again. */
    private async checkSeat(signal: AbortSignal, firstAttempt: number): Promise<void> {
        for (let attempt = firstAttempt; !signal.aborted; attempt += 1) {
            const waitMs = attempt === 0
                ? 0
                : toExponentialBackoffMs(attempt, SEAT_CHECK_MAX_RETRY_MS, SEAT_CHECK_RETRY_MS);
            await sleepWithAbortReason(waitMs, signal, () => undefined).catch(() => {});
            const read = signal.aborted ? undefined : await this.readRoom(signal).catch(() => undefined);
            if (read === undefined || signal.aborted) {
                continue;
            }
            if (read.right === undefined) {
                this.stop();
                this.input.ended();
                return;
            }
            this.observeRoom([read.right.snapshot]);
        }
    }

    private readRoom(signal: AbortSignal): Promise<Either<'seat-ended', StateGroupSnapshotRead>> {
        const { session, room } = this.input;
        return readGuestRoom({ session, room, floor: this.latest?.causalRevision, signal });
    }

    /** How long this room snapshot lets the guest stay: its credential cutoff, bounded by the room's own expiry. */
    private computeDeadline(snapshot: GroupSnapshot): number {
        const member = snapshot.members.find((row) => row.principalId === this.input.session.clientId);
        return member && roomGuestAccessMode(snapshot.group, member, this.expiredAt) !== 'expired'
            ? Math.min(
                roomGuestCredentialExpiresAt(snapshot.group, member),
                snapshot.group.expiresAtEpochMs ?? Infinity
            )
            : 0;
    }
}

/**
 * Asks the room, with the guest's own credential, whether the seat stands. The server answers every ended seat alike,
 * so `seat-ended` names no cause. A read the server did not answer rejects.
 */
export async function readGuestRoom(input: ReadGuestRoomInput): Promise<Either<'seat-ended', StateGroupSnapshotRead>> {
    const { session, room, floor, signal } = input;
    let read: StateGroupSnapshotRead;
    try {
        read = await readStateGroupSnapshot(room.groupId, room, {
            authSession: session,
            signal: AbortSignal.any([signal, AbortSignal.timeout(SEAT_READ_TIMEOUT_MS)]),
            minCausalRevision: floor
        });
    }
    catch (error) {
        if (error instanceof ApiHttpError && ENDED_ACCESS_STATUSES.includes(error.status)) {
            return Either.ofLeft('seat-ended');
        }
        throw error;
    }
    if (read.source !== 'durable' || read.groupRevision < (floor?.groupRevision ?? 0)) {
        throw new Error('Guest access requires a current durable room.');
    }
    return Either.ofRight(read);
}
