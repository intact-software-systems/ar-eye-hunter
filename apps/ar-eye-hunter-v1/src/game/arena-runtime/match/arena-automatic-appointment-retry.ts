import { rallar } from '@shared-web/browser/rallar.ts';
import { compareGroupCausalRevision } from '@shared/api/group-client-views.ts';
import type { GroupSnapshot, GroupStateCausalRevision } from '@shared/api/group-types.ts';
import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import type { ArenaAppointResult } from './arena-director-succession-seat.ts';

interface Refusal {
    /** The room as the page held it when it asked, so a change while the server answered counts as one. */
    readonly causalRevision: GroupStateCausalRevision;
    readonly askAgainAtMs: number;
}

/** The page's automatic attempts after one that did not appoint wait one second, doubling up to eight. */
const AUTOMATIC_RETRY = { baseMs: 1_000, maxMs: 8_000 } as const;
/** How long the page waits before it asks an unchanged room again after the server refused it. */
const REFUSED_RETRY_MS = 15_000;

/**
 * When the page may ask for the director's seat by itself again. The server refuses by the room's members and by the
 * presence leases that have not ended as it answers. A change the page's room shows lets the page ask at once. A lease
 * can end, or an owner come and go, with no new revision of the room, so the page also asks an unchanged room again,
 * slowly.
 */
export class ArenaAutomaticAppointmentRetry {
    private readonly timers: Timers;
    private readonly backoff = new FailureBackoff(AUTOMATIC_RETRY);
    private generation: number | undefined;
    private refusal: Refusal | undefined;

    constructor(timers: Timers) {
        this.timers = timers;
    }

    /** A new connection of the page, or its next room, waits for no earlier one's attempts. */
    startGeneration(generation: number): void {
        if (this.generation !== generation) {
            this.generation = generation;
            this.reset();
        }
    }

    reset(): void {
        this.backoff.recordSuccess();
        this.refusal = undefined;
    }

    isDue(): boolean {
        const nowMs = this.timers.nowMs();
        return this.refusal
            ? nowMs >= this.refusal.askAgainAtMs || isRoomChanged(this.refusal)
            : this.backoff.getRetryAtMs(nowMs) === undefined;
    }

    /** `room` is the one the page held as it asked. */
    recordResult(status: ArenaAppointResult['status'], room: GroupSnapshot | undefined): void {
        if (status === 'appointed') {
            this.reset();
            return;
        }
        const nowMs = this.timers.nowMs();
        if (status === 'refused' && room) {
            this.refusal = { causalRevision: room.causalRevision, askAgainAtMs: nowMs + REFUSED_RETRY_MS };
            return;
        }
        this.refusal = undefined;
        this.backoff.recordFailure(nowMs);
    }
}

function isRoomChanged(refusal: Refusal): boolean {
    const { currentRoom } = rallar.rooms.state();
    return currentRoom !== undefined &&
        compareGroupCausalRevision(currentRoom.causalRevision, refusal.causalRevision) !== 'equal';
}
