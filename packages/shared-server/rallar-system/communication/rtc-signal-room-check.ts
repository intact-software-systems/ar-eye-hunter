import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { toGroupStateSnapshotRepositoryKey } from '@shared/repository/group-state-snapshots-repository.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { runWithClaimableDeadline } from '@shared/resilience/timing/run-with-claimable-deadline.ts';
import { waitForNextTask } from '@shared/resilience/timing/wait-for-next-task.ts';

import { isRtcSignalBetweenRoomMembers, type RtcSignalRoomMembership } from './is-rtc-signal-between-room-members.ts';

/** How long a signal's room read may hold the lane, which relays the signals of every room one after another. */
const RTC_SIGNALING_ROOM_READ_DEADLINE_MS = 1_000;

/**
 * How long a room read answers for the signals after it, from the moment the read started (D1278). It is also the
 * longest that a member who left or was removed still passes, so it is not longer than the read's own deadline.
 */
const RTC_SIGNALING_ROOM_MEMORY_MS = 1_000;

/** The rooms remembered at most. Past it the room remembered first is forgotten, which costs its next signal a read. */
const RTC_SIGNALING_REMEMBERED_ROOMS = 256;

export namespace RtcSignalRoomCheck {
    export interface Dependencies {
        /** The time of day, by which a presence, a guest's access and a room end. */
        readonly nowEpochMs: () => number;
        /**
         * Ends the wait for a room read, and dates it. Its clock counts elapsed time: one that can be set back would
         * remember a room for longer.
         */
        readonly timers: Timers;
    }
}

/**
 * Whether a signal travels between two current members of the room it names (D1256), from one room read a second at
 * most while the read shows both (D1278). What is remembered is the room as a read showed it, for one second from the
 * start of that read. Only a yes is ever given from memory: a pair the remembered room does not show is always read,
 * so a refusal is never remembered and a member who just joined does not wait. A newer read replaces the older one.
 */
export class RtcSignalRoomCheck {
    readonly #dependencies: RtcSignalRoomCheck.Dependencies;
    /** A read that found no room is held as no value, which reads as a room not remembered. */
    readonly #rememberedRooms = new LatestRepository<string, GroupSnapshot | undefined>({
        maxEntries: RTC_SIGNALING_REMEMBERED_ROOMS
    });
    /** The room reads past their deadline that have not ended, by room. */
    readonly #overdueReads = new SingleFlight<string, GroupSnapshot | undefined>();

    constructor(dependencies: RtcSignalRoomCheck.Dependencies) {
        this.#dependencies = dependencies;
    }

    /**
     * Calls `readRoom` once at most, and not at all when the remembered room answers. Rejects when that read fails or
     * is late: the signal may not be passed on then.
     */
    async isBetweenMembers(
        signal: Omit<RtcSignalRoomMembership, 'snapshot' | 'nowEpochMs'>,
        readRoom: () => Promise<GroupSnapshot | undefined>
    ): Promise<boolean> {
        const { nowEpochMs, timers } = this.#dependencies;
        const roomKey = toGroupStateSnapshotRepositoryKey(signal.room);
        const remembered = this.#rememberedRooms.readAt(roomKey, timers.nowMs());
        if (isRtcSignalBetweenRoomMembers({ ...signal, snapshot: remembered, nowEpochMs: nowEpochMs() })) {
            return true;
        }
        const snapshot = await this.#readWithinDeadline(roomKey, readRoom);
        return isRtcSignalBetweenRoomMembers({ ...signal, snapshot, nowEpochMs: nowEpochMs() });
    }

    /**
     * Fails when the read has not answered at its deadline. Until that read ends, each signal of its room fails at
     * once, without a read and without holding the lane.
     */
    async #readWithinDeadline(
        roomKey: string,
        readRoom: () => Promise<GroupSnapshot | undefined>
    ): Promise<GroupSnapshot | undefined> {
        const { timers } = this.#dependencies;
        if (this.#overdueReads.isInFlight(roomKey)) {
            // The signals that wait for the read fail one after another; its answer comes in only between two tasks.
            await waitForNextTask();
            throw new Error('The read of the room an RTC signal names is past its deadline and has not ended.');
        }
        const startedAtMs = timers.nowMs();
        const read = readRoom();
        const outcome = await runWithClaimableDeadline(timers, RTC_SIGNALING_ROOM_READ_DEADLINE_MS, () => read);
        const answeredAtMs = timers.nowMs();
        // A busy process can take the answer in before it runs the timer that is due: the clock decides then.
        if (outcome.kind === 'settled' && answeredAtMs - startedAtMs < RTC_SIGNALING_ROOM_READ_DEADLINE_MS) {
            this.#rememberedRooms.acceptAt({
                key: roomKey,
                value: outcome.value,
                nowEpochMs: answeredAtMs,
                expireAtEpochMs: startedAtMs + RTC_SIGNALING_ROOM_MEMORY_MS
            });
            return outcome.value;
        }
        // The signal has failed already: a late answer or failure of the read only ends the wait of its room.
        this.#overdueReads.run(roomKey, () => read).catch(() => undefined);
        throw new Error(
            `The read of the room an RTC signal names did not answer within ${RTC_SIGNALING_ROOM_READ_DEADLINE_MS} ms.`
        );
    }
}
