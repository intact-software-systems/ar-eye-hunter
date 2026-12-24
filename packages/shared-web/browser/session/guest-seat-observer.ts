import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { roomGuestAccessMode, roomGuestCredentialExpiresAt } from '@shared/api/room-guests/access.ts';
import { Command } from '@shared/cache/Command.ts';
import { toExponentialBackoffMs } from '@shared/resilience/ComputeAsyncTask.ts';
import { Either } from '@shared/resilience/Either.ts';
import { sleepWithAbortReason } from '@shared/resilience/timing/sleep-with-abort-reason.ts';

import { ApiHttpError, hasApiErrorStatus } from '../api/http-error.ts';
import { toAuthSessionKey } from '../auth/to-auth-session-key.ts';
import type { BrowserTransportRuntime } from '../connection/browser-transport-runtime.ts';
import type { RallarOperationOptions } from '../rallar-operation-options.ts';
import { browserStateCacheLifecycle } from '../state-cache/browser-state-cache-lifecycle.ts';
import { readStateGroupSnapshot, type StateGroupSnapshotRead } from '../state-read/point-read.ts';

const SOCKET_CALLBACK_ID = 'rallar:guest:access';
const WS_POLICY_CLOSE_CODE = 1008;
const ENDED_ACCESS_STATUSES: readonly number[] = [401, 403, 404];
const SEAT_READ_RETRY_MS = 2_000;
const SEAT_READ_MAX_RETRY_MS = 30_000;
const SEAT_READ_TIMEOUT_MS = 10_000;

export interface ReadGuestRoomInput {
    readonly session: AuthSession;
    readonly room: GroupRef;
    /** The newest revision the page has seen; an older answer decides nothing. */
    readonly floor: GroupSnapshot['causalRevision'] | undefined;
    readonly options: Pick<RallarOperationOptions, 'signal' | 'timeoutMs'>;
}

export namespace GuestSeatObserver {
    export interface Input {
        readonly session: AuthSession;
        readonly room: GroupRef;
        readonly connection: BrowserTransportRuntime.Connection;
        /** The deadline moved: the room granted a finishing window, or shortened it. */
        readonly changed: () => void;
        /** The server says that the seat has ended, whatever is left of the session's own time. */
        readonly ended: () => void;
    }
}

/**
 * Follows one guest's seat for the life of a connection. It asks the room whether the seat stands while the guest's
 * socket is closed, and at the session's own expiry how long the seat may finish its round. Both are one question, which
 * is asked with a growing wait until the server answers it. Later room observations can only shorten a finishing window.
 */
export class GuestSeatObserver {
    private latest: GroupSnapshot | undefined;
    private cutoff: number | undefined;
    private expiredAt: number | undefined;
    private socketIsClosed = false;
    private isAsking = false;
    private asked: Promise<void> = Promise.resolve();
    private wait = new AbortController();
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
            onOpen: () => {
                this.socketIsClosed = false;
                this.wait.abort();
            },
            onClose: ({ code }) => this.followClosedSocket(code === WS_POLICY_CLOSE_CODE),
            onUrlFailed: (error) => {
                if (hasApiErrorStatus(error, 403)) {
                    this.followClosedSocket(true);
                }
            }
        });
        this.signal.addEventListener('abort', () => {
            unsubscribe();
            socket.removeWebsocketCallbackById(SOCKET_CALLBACK_ID);
            this.wait.abort();
        }, { once: true });
    }

    /** The session's own expiry; from then on the room's word, and until it has answered none. */
    get deadline(): number {
        return this.expiredAt === undefined ? this.input.session.expiresAtEpochMs : this.cutoff ?? Infinity;
    }

    /** Whether this is still the seat of the session on the connection. */
    follows(session: AuthSession, connection: BrowserTransportRuntime.Connection | undefined): boolean {
        return !this.signal.aborted && this.input.connection === connection &&
            toAuthSessionKey(this.input.session) === toAuthSessionKey(session);
    }

    stop(): void {
        this.abort.abort();
    }

    /**
     * Asks, at the session's own expiry, how long the seat may finish its round. Settles with the first read, whatever
     * became of it.
     */
    askFinish(nowEpochMs: number): Promise<void> {
        if (this.expiredAt === undefined) {
            this.expiredAt = nowEpochMs;
            this.askNow();
        }
        return this.asked;
    }

    /** Where the server itself refused the seat it is asked at once; any other close first leaves the socket to reopen. */
    private followClosedSocket(isRefused: boolean): void {
        this.socketIsClosed = true;
        if (isRefused) {
            this.askNow();
        }
        else {
            void this.askUntilAnswered(1);
        }
    }

    private askNow(): void {
        this.wait.abort();
        void this.askUntilAnswered(0);
    }

    private hasQuestion(): boolean {
        const awaitsFinish = this.expiredAt !== undefined && this.cutoff === undefined;
        return !this.signal.aborted && (this.socketIsClosed || awaitsFinish);
    }

    private async askUntilAnswered(firstAttempt: number): Promise<void> {
        if (this.isAsking) {
            return;
        }
        this.isAsking = true;
        for (let attempt = firstAttempt; this.hasQuestion(); attempt += 1) {
            if (attempt > 0) {
                await this.waitForRetry(attempt);
            }
            if (this.hasQuestion()) {
                this.asked = this.askRoom();
                await this.asked;
            }
        }
        this.isAsking = false;
    }

    private async waitForRetry(attempt: number): Promise<void> {
        this.wait = new AbortController();
        const waitMs = toExponentialBackoffMs(attempt, SEAT_READ_MAX_RETRY_MS, SEAT_READ_RETRY_MS);
        await sleepWithAbortReason(waitMs, this.wait.signal, () => undefined).catch(() => {});
    }

    /** Only the server's own answer ends the seat; a read that fails says nothing about it. */
    private async askRoom(): Promise<void> {
        const { session, room } = this.input;
        const startedAfterExpiry = this.expiredAt !== undefined;
        const read = await readGuestRoom({
            session,
            room,
            floor: this.latest?.causalRevision,
            options: { signal: this.signal, timeoutMs: SEAT_READ_TIMEOUT_MS }
        }).catch(() => undefined);
        if (read === undefined || !this.hasQuestion()) {
            return;
        }
        if (read.right === undefined) {
            this.stop();
            this.input.ended();
            return;
        }
        this.observeRoom([read.right.snapshot]);
        if (startedAfterExpiry) {
            this.grantFinish(read.right.snapshot);
        }
    }

    private observeRoom(groups: readonly GroupSnapshot[]): void {
        const snapshot = groups.find((candidate) => isSameGroupRef(candidate.group, this.input.room));
        if (!snapshot || snapshot.causalRevision.groupRevision <= (this.latest?.causalRevision.groupRevision ?? -1)) {
            return;
        }
        this.latest = snapshot;
        if (this.cutoff !== undefined) {
            this.moveCutoff(Math.min(this.cutoff, this.computeDeadline(snapshot)));
        }
    }

    /** Only a durable read of the newest room the page knows, begun after the expiry, may grant the longer window. */
    private grantFinish(durable: GroupSnapshot): void {
        if (this.cutoff !== undefined) {
            return;
        }
        const granted = this.computeDeadline(durable);
        const observed = this.computeDeadline(this.latest ?? durable);
        const isNewest = durable.causalRevision.groupRevision === this.latest?.causalRevision.groupRevision;
        if (isNewest || observed <= granted) {
            this.moveCutoff(isNewest ? granted : observed);
        }
    }

    private moveCutoff(cutoff: number): void {
        if (cutoff !== this.cutoff) {
            this.cutoff = cutoff;
            this.input.changed();
        }
    }

    /** How long this room snapshot lets the guest stay: its credential cutoff, bounded by the room's own expiry. */
    private computeDeadline(snapshot: GroupSnapshot): number {
        const member = snapshot.members.find((row) => row.principalId === this.input.session.clientId);
        return member && roomGuestAccessMode(snapshot.group, member, this.expiredAt ?? 0) !== 'expired'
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
    const { session, room, floor, options } = input;
    let read: StateGroupSnapshotRead;
    try {
        read = await new Command(
            (signal) =>
                readStateGroupSnapshot(room.groupId, room, { authSession: session, signal, minCausalRevision: floor }),
            {
                signal: options.signal,
                timeoutMs: options.timeoutMs ?? SEAT_READ_TIMEOUT_MS
            }
        ).run();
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
