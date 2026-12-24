import { rallar } from '@shared-web/browser/rallar.ts';
import { compareGroupCausalRevision } from '@shared/api/group-client-views.ts';
import type { GroupSnapshot, GroupStateCausalRevision } from '@shared/api/group-types.ts';
import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import type { ArenaRallarGameMatchHandle } from '../../rallar-game-match-adapter.ts';
import type { ArenaAppointResult } from './arena-director-succession-seat.ts';

/** The room as the page's match held it when the server refused the page its director's seat. */
interface RefusedRoom {
    readonly match: ArenaRallarGameMatchHandle;
    readonly causalRevision: GroupStateCausalRevision;
}

/** The page's automatic attempts after one that did not appoint wait one second, doubling up to eight. */
const AUTOMATIC_RETRY = { baseMs: 1_000, maxMs: 8_000 } as const;

/**
 * When the page may ask for the director's seat by itself again. After an attempt the server refused, that is only once
 * the room has changed: the refusal judged the room's members and who of them is present, and the page's room says when
 * either changes.
 */
export class ArenaAutomaticAppointmentRetry {
    private readonly timers: Timers;
    private readonly backoff = new FailureBackoff(AUTOMATIC_RETRY);
    private generation: number | undefined;
    private refused: RefusedRoom | undefined;

    constructor(timers: Timers) {
        this.timers = timers;
    }

    /** A new connection of the page waits for no earlier one's attempts. */
    startGeneration(generation: number): void {
        if (this.generation !== generation) {
            this.generation = generation;
            this.backoff.recordSuccess();
        }
    }

    reset(): void {
        this.backoff.recordSuccess();
    }

    isDue(match: ArenaRallarGameMatchHandle): boolean {
        return !this.isRefusedRoom(match) && this.backoff.getRetryAtMs(this.timers.nowMs()) === undefined;
    }

    recordResult(status: ArenaAppointResult['status']): void {
        if (status === 'appointed') {
            this.backoff.recordSuccess();
            return;
        }
        this.backoff.recordFailure(this.timers.nowMs());
    }

    /** `room` is the one the page held as it asked, so a change while the server answered counts as one. */
    recordRefusal(match: ArenaRallarGameMatchHandle, room: GroupSnapshot): void {
        this.refused = { match, causalRevision: room.causalRevision };
    }

    private isRefusedRoom(match: ArenaRallarGameMatchHandle): boolean {
        const { currentRoom } = rallar.rooms.state();
        return this.refused?.match === match && currentRoom !== undefined &&
            compareGroupCausalRevision(currentRoom.causalRevision, this.refused.causalRevision) === 'equal';
    }
}
