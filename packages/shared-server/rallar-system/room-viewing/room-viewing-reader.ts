import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { computeRoomViewing, type RoomViewingRecord } from '@shared/api/room-viewing/room-viewing.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { toGroupStateSnapshotRepositoryKey } from '@shared/repository/group-state-snapshots-repository.ts';
import { BoundedConcurrencyAdmission } from '@shared/resilience/bounded-concurrency-admission.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { readRoomWithSessions, type RoomWithSessionsReader } from '../room-players/read-room-with-sessions.ts';
import type { RoomViewingRepository } from './room-viewing-repository.ts';

/**
 * How long one read of a room answers for the views sent in it, counted from the moment the read starts. It is also the
 * longest that a view still passes after a player took the agreement back.
 */
const ROOM_VIEWING_MEMORY_MS = 1_000;

/** The rooms remembered at most. Past it the room remembered first costs its next view a read. */
const REMEMBERED_ROOMS = 1_024;

/** How many of this reader's reads run at once. Viewers without an account cause reads, so the others keep connections. */
const CONCURRENT_READS = 4;

/** Under what the outage of the lookups is remembered. No room has this key. */
const LOOKUPS = 'lookups';

export namespace RoomViewingReader {
    export interface Dependencies extends RoomWithSessionsReader {
        readonly viewings: Pick<RoomViewingRepository, 'find' | 'findViewedRoom'>;
        /** Dates the reads. Its clock counts elapsed time: one that can be set back would remember a room for longer. */
        readonly timers: Pick<Timers, 'nowMs'>;
    }

    /** A room as one read showed it. */
    export interface Room {
        readonly snapshot: GroupSnapshot;
        readonly viewing: RoomViewingRecord.Viewing | null;
    }
}

interface Reading {
    /** Null when the room is gone or has ended. */
    readonly room: RoomViewingReader.Room | null;
    readonly startedAtMs: number;
}

/**
 * Reads what decides whether outsiders may view a room: for the views its players send, and for the viewers of it. The
 * reads of rooms go before the lookups of viewing ids. A room has at most one read for its views at a time and one for
 * each viewing of it that is watched. A read that fails is reported here, and its caller only goes on without it.
 */
export class RoomViewingReader {
    private readonly dependencies: RoomViewingReader.Dependencies;
    private readonly remembered = new LatestRepository<string, Reading>({ maxEntries: REMEMBERED_ROOMS });
    /** What could not be read the last time: a room by its key, or the lookups. */
    private readonly outages = new LatestRepository<string, true>({ maxEntries: REMEMBERED_ROOMS });
    private readonly flights = new SingleFlight<string, RoomViewingReader.Room | null>();
    private readonly admission = new BoundedConcurrencyAdmission({ maxConcurrent: CONCURRENT_READS });

    constructor(dependencies: RoomViewingReader.Dependencies) {
        this.dependencies = dependencies;
    }

    /** The room as it was at most a second ago. Null when it is gone, or when the read took longer than that. */
    async readRecent(roomRef: GroupRef): Promise<RoomViewingReader.Room | null> {
        const key = toGroupStateSnapshotRepositoryKey(roomRef);
        if (this.getRemembered(key) === undefined) {
            await this.flights.run(key, () => this.readNow(roomRef));
        }
        return this.getRemembered(key)?.room ?? null;
    }

    /** The room as a read that starts after this call shows it. */
    async readNow(roomRef: GroupRef): Promise<RoomViewingReader.Room | null> {
        const key = toGroupStateSnapshotRepositoryKey(roomRef);
        return await this.admission.admit(() =>
            this.readReportingOutage(key, async () => {
                const startedAtMs = this.dependencies.timers.nowMs();
                const [room, record] = await Promise.all([
                    readRoomWithSessions(this.dependencies, roomRef),
                    this.dependencies.viewings.find(roomRef)
                ]);
                const read = room && { snapshot: room.group.snapshot, viewing: record?.value.viewing ?? null };
                this.remember(key, { room: read, startedAtMs });
                return read;
            }), 'preferred');
    }

    /**
     * The room that the viewing id names; null for an id that never was or that has ended. When its turn comes and nobody
     * waits for it any more, nothing is read and the answer is null too.
     */
    async findRoom(viewingId: string, isAwaited: () => boolean): Promise<GroupRef | null> {
        return await this.admission.admit(async () =>
            isAwaited()
                ? await this.readReportingOutage(
                    LOOKUPS,
                    async () => (await this.dependencies.viewings.findViewedRoom(viewingId))?.value ?? null
                )
                : null
        );
    }

    isOpen({ snapshot, viewing }: RoomViewingReader.Room): boolean {
        return computeRoomViewing({ snapshot, viewing, nowEpochMs: this.dependencies.nowEpochMs() }).open;
    }

    /** One line for each time that a room, or the lookups, cannot be read, until a read succeeds again. */
    private async readReportingOutage<Read>(key: string, read: () => Promise<Read>): Promise<Read> {
        try {
            const result = await read();
            this.outages.delete(key);
            return result;
        }
        catch (error) {
            if (!this.outages.has(key)) {
                this.outages.set(key, true);
                // Database errors may carry complete queries and their bound parameters.
                console.error('Whether a room may be viewed cannot be read; it is read again:', {
                    name: toError(error).name
                });
            }
            throw error;
        }
    }

    private getRemembered(key: string): Reading | undefined {
        return this.remembered.readAt(key, this.dependencies.timers.nowMs());
    }

    private remember(key: string, reading: Reading): void {
        if ((this.getRemembered(key)?.startedAtMs ?? -Infinity) > reading.startedAtMs) {
            return;
        }
        this.remembered.acceptAt({
            key,
            value: reading,
            nowEpochMs: this.dependencies.timers.nowMs(),
            expireAtEpochMs: reading.startedAtMs + ROOM_VIEWING_MEMORY_MS
        });
    }
}
