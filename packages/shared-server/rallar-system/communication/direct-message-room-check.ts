import type { GroupPreActivationAppData } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { toGroupStateSnapshotRepositoryKey } from '@shared/repository/group-state-snapshots-repository.ts';
import { BoundedConcurrencyAdmission } from '@shared/resilience/bounded-concurrency-admission.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { DirectMessageRoomLine } from './direct-message-room-line.ts';

/**
 * How long a room read answers for messages, from the moment the read is current at (D1278). It is also the longest that
 * a member who left or was removed still passes: a read that takes this long to answer lets no message pass.
 */
const DIRECT_MESSAGE_ROOM_MEMORY_MS = 1_000;

/** The rooms remembered at most. Past it the room remembered first is forgotten, which costs its next message a read. */
const DIRECT_MESSAGE_REMEMBERED_ROOMS = 256;

/** How long a room is not read again after a read of it failed, as each does at once while the database refuses them. */
const DIRECT_MESSAGE_FAILED_ROOM_READ_PAUSE_MS = 250;

/** The outage of a room's read is over once a read of it succeeded, or once none failed for so long. */
const DIRECT_MESSAGE_ROOM_READ_OUTAGE_MS = 60_000;

/** The rooms whose outage is remembered at most. Past it an outage can be reported more than once. */
const DIRECT_MESSAGE_ROOM_READ_OUTAGES = 4_096;

export namespace DirectMessageRoomCheck {
    export interface Dependencies {
        /**
         * Reads the current snapshot of a room. A read must end at some time: until it does, no other is made for its
         * room.
         */
        readonly readRoom: (room: GroupRef) => Promise<RoomRead>;
        /** The time of day, by which a message, a presence, a guest's access and a room end. */
        readonly nowEpochMs: () => number;
        /** Dates the room reads. Its clock counts elapsed time: one that can be set back would remember a room for longer. */
        readonly timers: Timers;
        /**
         * How many database connections the reads share with the rest of the process. One less than these is how many
         * rooms are read at once, and at least one: with as many reads as connections every other statement waits for a
         * read to end, the renewal of the process's leases among them (D1279).
         */
        readonly databaseConnections: number;
    }

    /** A room as one read showed it. */
    export interface Room {
        /** Undefined when the store holds no such room. */
        readonly snapshot: GroupSnapshot | undefined;
        /** What the room's policy says of application data before it is active; undefined when its stage does not ask. */
        readonly preActivationAppData: GroupPreActivationAppData | undefined;
    }

    export interface RoomRead extends Room {
        /** A moment, by the clock of `timers`, whose room this is: every change stored before it is in the snapshot. */
        readonly currentAtMs: number;
    }

    /** What one message asks of the room it names. */
    export interface Question<Answer> {
        readonly room: GroupRef;
        /**
         * The answer when the room, as a read showed it, lets the message pass, and `undefined` when it does not. It is
         * asked again of a newer read, so it reads nothing itself.
         */
        readonly judge: (
            room: Room,
            nowEpochMs: number
        ) => Answer | undefined | Promise<Answer | undefined>;
        /** `getStartedReadCount` when the message arrived. */
        readonly readsStartedBefore: number;
        /** When the message stops waiting, by `nowEpochMs`. */
        readonly expiresAtEpochMs: number;
        /** Whether a read it waits for is made before the reads that only messages without this wait for. */
        readonly isReadFirst: boolean;
    }

    /** `expired`: its deadline passed, or the check was stopped, before a read that may answer for it did. */
    export type Refusal = 'not-members' | 'expired';
}

interface RememberedRoom {
    readonly room: DirectMessageRoomCheck.Room;
    /** The read that showed it, counted from 1 over all rooms. */
    readonly readNumber: number;
}

/** One read of one room, from the moment it is asked for until another of the room may start. */
interface RoomReading {
    readonly line: DirectMessageRoomLine;
    /** Moves the read, while it waits for its turn, before those that are not read first. */
    readonly prefer: () => void;
}

/**
 * Whether the room a message names lets it pass, from one room read a second at most while the read lets it (D1278).
 * What is remembered is the room as its newest read showed it, for one second from the moment that read is current at,
 * whichever kind of message asked for it. How long the read waited before the store took it up does not count.
 *
 * A message the remembered room does not let pass waits for the next read of the room, together with every other message
 * of that room, and is judged again by what that read shows. It is refused only by a read that started after it
 * arrived, so a member who just joined is never refused by an older one. A read that fails or answers after the second
 * lets no message pass; the messages go on waiting, and the room is read again, until they expire, each at its own
 * deadline. Those that wait for one read go on in the order they arrived.
 *
 * A room has one read at a time, so no read can answer after a newer one, and the process has a few at a time, one less
 * than its database connections. Signals are read first; a read nobody waits for is skipped. That holds a read for fast
 * messages alone up only while as many rooms as are read at once have a signal waiting: all signals of a room share one
 * read at a time, which answers for a second when it lets them pass.
 */
export class DirectMessageRoomCheck {
    readonly #dependencies: DirectMessageRoomCheck.Dependencies;
    readonly #rememberedRooms = new LatestRepository<string, RememberedRoom>({
        maxEntries: DIRECT_MESSAGE_REMEMBERED_ROOMS
    });
    /** The rooms whose newest read failed. */
    readonly #outages = new LatestRepository<string, true>({ maxEntries: DIRECT_MESSAGE_ROOM_READ_OUTAGES });
    readonly #readings = new Map<string, RoomReading>();
    readonly #admission: BoundedConcurrencyAdmission;
    #startedReadCount = 0;
    #lateReadCount = 0;
    #isStopped = false;

    constructor(dependencies: DirectMessageRoomCheck.Dependencies) {
        this.#dependencies = dependencies;
        this.#admission = new BoundedConcurrencyAdmission({
            maxConcurrent: Math.max(1, dependencies.databaseConnections - 1)
        });
    }

    /** How many room reads have started: a message that arrives now may be refused only by one that starts later. */
    getStartedReadCount(): number {
        return this.#startedReadCount;
    }

    /** How many reads answered too late to let a message pass: a second or more after the moment they are current at. */
    getLateReadCount(): number {
        return this.#lateReadCount;
    }

    /**
     * For a process that stops, before its database closes: no room is read any more, and how a read ends that is still
     * under way is not reported. The messages that wait are not delivered: each leaves at its own deadline, or when the
     * read it waits for ends.
     */
    stop(): void {
        this.#isStopped = true;
    }

    async check<Answer>(
        question: DirectMessageRoomCheck.Question<Answer>
    ): Promise<Either<DirectMessageRoomCheck.Refusal, Answer>> {
        const { nowEpochMs, timers } = this.#dependencies;
        const roomKey = toGroupStateSnapshotRepositoryKey(question.room);
        // Fixed once, by the clock that only goes forward: a time of day set back meanwhile must not lengthen the wait.
        const leavesAtMs = timers.nowMs() + question.expiresAtEpochMs - nowEpochMs();
        while (!this.#isStopped && timers.nowMs() < leavesAtMs) {
            const remembered = this.#rememberedRooms.readAt(roomKey, timers.nowMs());
            if (remembered !== undefined) {
                const answer = await question.judge(remembered.room, nowEpochMs());
                if (answer !== undefined) {
                    return Either.ofRight(answer);
                }
                if (remembered.readNumber > question.readsStartedBefore) {
                    return Either.ofLeft('not-members');
                }
            }
            const reading = this.#readings.get(roomKey) ?? this.#startReading(question.room, roomKey);
            if (question.isReadFirst) {
                reading.prefer();
            }
            if (await reading.line.wait(leavesAtMs) === 'expired') {
                break;
            }
        }
        return Either.ofLeft('expired');
    }

    /**
     * Starts the read as soon as its turn comes, and skips it if nobody waits for it then. So a room whose messages have
     * all left keeps its place in the line until a read is free.
     */
    #startReading(room: GroupRef, roomKey: string): RoomReading {
        const line = new DirectMessageRoomLine(this.#dependencies.timers);
        const { result, prefer } = this.#admission.admitPromotable(async () => {
            if (!this.#isStopped && !line.isEmpty()) {
                await this.#readRoom(room, roomKey);
            }
        }, 'in-turn');
        const reading = { line, prefer };
        this.#readings.set(roomKey, reading);
        void result.catch((error) => this.#pauseAfterFailure(roomKey, toError(error))).then(() => {
            this.#readings.delete(roomKey);
            line.endRead();
        });
        return reading;
    }

    async #readRoom(room: GroupRef, roomKey: string): Promise<void> {
        const { readRoom, timers } = this.#dependencies;
        this.#startedReadCount += 1;
        const readNumber = this.#startedReadCount;
        const { currentAtMs, ...read } = await readRoom(room);
        this.#outages.take(roomKey);
        const answeredAtMs = timers.nowMs();
        const endsAtMs = currentAtMs + DIRECT_MESSAGE_ROOM_MEMORY_MS;
        this.#lateReadCount += endsAtMs <= answeredAtMs ? 1 : 0;
        this.#rememberedRooms.acceptAt({
            key: roomKey,
            value: { room: read, readNumber },
            nowEpochMs: answeredAtMs,
            expireAtEpochMs: endsAtMs
        });
    }

    async #pauseAfterFailure(roomKey: string, error: Error): Promise<void> {
        if (this.#isStopped) {
            return;
        }
        this.#reportOutage(roomKey, error);
        await new Promise<void>((resolve) => {
            this.#dependencies.timers.schedule(resolve, DIRECT_MESSAGE_FAILED_ROOM_READ_PAUSE_MS);
        });
    }

    /** One line for each outage of a room's read, which can fail four times a second for as long as messages wait. */
    #reportOutage(roomKey: string, error: Error): void {
        const nowMs = this.#dependencies.timers.nowMs();
        if (this.#outages.readAt(roomKey, nowMs) === undefined) {
            // Database errors may carry complete queries and their bound parameters.
            console.error(
                'The room a direct message names cannot be read; its messages wait, and the read is made again:',
                { name: error.name, code: 'code' in error && typeof error.code === 'string' ? error.code : undefined }
            );
        }
        this.#outages.acceptAt({
            key: roomKey,
            value: true,
            nowEpochMs: nowMs,
            expireAtEpochMs: nowMs + DIRECT_MESSAGE_ROOM_READ_OUTAGE_MS
        });
    }
}
