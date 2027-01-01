import {
    isRallarGroupDirectorSessionActive,
    readRallarGroupDirectorFromSnapshot
} from '@shared/api/group-director.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { readRoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import type { RemoteClockDeadlineComparison } from '@shared/resilience/remote-clock.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { RoomDirectorSuccessionRuntime } from '../../../../game/director/room-director-succession-runtime.ts';
import type { RoomDirectorOperations } from '../../../director/room-director-operations.ts';
import type { GroupSnapshot } from '../../room-group-state-translation.ts';

const FIRST_RECHECK_MS = 1_000;
const LONGEST_RECHECK_MS = 30_000;

export namespace RoomMoveListDirector {
    export interface Seat {
        readonly principalId: string;
        readonly sessionId: string;
    }

    export interface Dependencies {
        readonly room: GroupRef;
        readonly timers: Timers;
        readonly self: () => Seat | undefined;
        readonly isConnected: () => boolean;
        readonly readSnapshot: () => GroupSnapshot | undefined;
        /** Reads the room from the server into the snapshot. */
        readonly refreshSnapshot: (signal: AbortSignal) => Promise<void>;
        /** Server time at the latest it can be; undefined while the page does not know it. */
        readonly nowEpochMs: () => number | undefined;
        readonly compareDeadline: (deadlineEpochMs: number) => RemoteClockDeadlineComparison;
        readonly createSuccession: (seat: Seat) => Pick<RoomDirectorSuccessionRuntime, 'refresh' | 'appoint'>;
        readonly changed: () => void;
    }

    /** The appointed host as this browser knows it. */
    export interface Host extends Seat {
        readonly epoch: number;
        /** Until when a host that lost its connection may return; null while its connection holds. */
        readonly returnsByEpochMs: number | null;
    }
}

/**
 * Follows who hosts the room, by the room's director appointment, and claims the seat when its host stays away. The
 * appointment's epoch fences a host: a browser hosts only under the newest one it knows, and only while the server can
 * reach it, because a host without the server cannot know that it was replaced.
 */
export class RoomMoveListDirector {
    private readonly dependencies: RoomMoveListDirector.Dependencies;
    private readonly checks = new SingleFlight<'check', void>();
    private readonly controller = new AbortController();
    private isConfirmed = false;
    /** Counts up with each distrust, so that a check knows whether it began after the last one. */
    private trust = 0;
    private recheckMs = FIRST_RECHECK_MS;
    private failure: string | null = null;
    private cancelRecheck: (() => void) | null = null;

    constructor(dependencies: RoomMoveListDirector.Dependencies) {
        this.dependencies = dependencies;
    }

    /** Why the room could not be read just now. */
    get error(): string | null {
        return this.failure;
    }

    read(): RoomMoveListDirector.Host | null {
        const snapshot = this.dependencies.readSnapshot();
        const appointment = snapshot && readRallarGroupDirectorFromSnapshot(snapshot);
        if (!appointment) {
            return null;
        }
        const loss = readRoomDirectorSuccession(snapshot.group.metadata)?.loss;
        return {
            epoch: appointment.epoch,
            principalId: appointment.principalId,
            sessionId: appointment.sessionId,
            returnsByEpochMs: loss?.directorEpoch === appointment.epoch ? loss.reconnectUntilEpochMs : null
        };
    }

    isHostedHere(): boolean {
        const { readSnapshot, isConnected, nowEpochMs, self } = this.dependencies;
        const snapshot = readSnapshot();
        const appointment = snapshot && readRallarGroupDirectorFromSnapshot(snapshot);
        const now = nowEpochMs();
        return this.isConfirmed && isConnected() && now !== undefined &&
            appointment?.sessionId === self()?.sessionId &&
            isRallarGroupDirectorSessionActive(snapshot, appointment, now);
    }

    /** This browser's part in the list; none while the server cannot reach it, or while nobody hosts. */
    resolvePart(): 'host' | 'peer' | null {
        if (this.isHostedHere()) {
            return 'host';
        }
        const host = this.read();
        return host && host.sessionId !== this.dependencies.self()?.sessionId && this.dependencies.isConnected()
            ? 'peer'
            : null;
    }

    /** What this browser knows of its appointment may be out of date, and so may a check that runs now. */
    distrust(): void {
        this.isConfirmed = false;
        this.trust += 1;
        this.checks.clear();
        this.dependencies.changed();
    }

    /** Reads the room from the server and claims the host's seat when it is free. A call joins one that runs, unless that is outdated. */
    check(): Promise<void> {
        return this.checks.run('check', () => this.readAndClaim());
    }

    /** Checks again at the moment the lost host's time to return is over. */
    observe(): void {
        const returnsBy = this.read()?.returnsByEpochMs ?? null;
        if (returnsBy === null) {
            this.recheckMs = FIRST_RECHECK_MS;
            return;
        }
        this.recheckAfter(Math.max(returnsBy - (this.dependencies.nowEpochMs() ?? returnsBy), 0));
    }

    /**
     * Whether the room has this host afterwards. A lost answer is settled by reading the room again. Once the appointment
     * is asked for, `signal` stops nothing: the room may take it, so this browser must know how it ended.
     */
    async appoint(seat: RoomMoveListDirector.Seat, signal: AbortSignal | undefined): Promise<boolean> {
        const { self, createSuccession } = this.dependencies;
        const closed = this.controller.signal;
        try {
            await createSuccession(self()!).appoint(seat, signal ? AbortSignal.any([closed, signal]) : closed, closed);
        }
        catch {
            // The appointment may have been made: the check below reads it.
        }
        this.distrust();
        await this.check();
        return this.read()?.sessionId === seat.sessionId;
    }

    stop(): void {
        this.controller.abort();
        this.cancelRecheck?.();
    }

    private async readAndClaim(): Promise<void> {
        const { self, refreshSnapshot, createSuccession, changed } = this.dependencies;
        const { signal } = this.controller;
        const { trust } = this;
        const seat = self();
        if (!seat || signal.aborted) {
            return;
        }
        try {
            await refreshSnapshot(signal);
            if (this.isSeatFree()) {
                await createSuccession(seat).refresh(signal);
                await refreshSnapshot(signal);
            }
            if (trust === this.trust) {
                this.isConfirmed = true;
                this.failure = null;
            }
        }
        catch (error) {
            if (trust === this.trust) {
                this.failure = toError(error).message;
                this.recheckAfter(0);
            }
        }
        if (!signal.aborted) {
            changed();
        }
    }

    private isSeatFree(): boolean {
        const host = this.read();
        const succession = readRoomDirectorSuccession(this.dependencies.readSnapshot()?.group.metadata);
        const leaseEnd = succession?.directorLeaseExpiresAtEpochMs ?? null;
        const deadline = host?.returnsByEpochMs ??
            (leaseEnd === null ? null : leaseEnd + succession!.reconnectWindowMs);
        return host === null || (deadline !== null && this.dependencies.compareDeadline(deadline) === 'at-or-after');
    }

    /** Each further check without a present host waits longer: a room of spectators has no one who may claim it. */
    private recheckAfter(delayMs: number): void {
        this.cancelRecheck?.();
        this.cancelRecheck = this.dependencies.timers.schedule(() => {
            this.recheckMs = Math.min(this.recheckMs * 2, LONGEST_RECHECK_MS);
            void this.check();
        }, delayMs + this.recheckMs);
    }
}
