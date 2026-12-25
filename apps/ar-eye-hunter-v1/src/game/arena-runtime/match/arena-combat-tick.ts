import type { Timers } from '@shared/resilience/timers.ts';

import { GAME_PROTOCOL, type PlayerHitAccepted, type ShotAccepted } from '@ar-eye-hunter/arena-contracts.ts';
import type { ArenaCombatTickMessage } from '../../arena-contracts.ts';

/**
 * Eight messages a second. The director's other sends over RTC, its pose frames above all, are about 10.4 a second, so it
 * stays below the 20 a second the carrier hands on; one past them goes over WS and can arrive too late (D1358).
 */
export const ARENA_COMBAT_TICK_MS = 125;
/** An accepted hit takes about 2 KB, so a full tick stays below the 64 KiB a message may hold. */
export const ARENA_COMBAT_TICK_MAX_ENTRIES = 24;

export namespace ArenaCombatTick {
    export interface Input {
        readonly timers: Timers;
        /** Sends one tick to the room's other pages, and owns its failure. */
        readonly publish: (message: ArenaCombatTickMessage) => void;
    }

    export interface Open {
        readonly dueAtMs: number;
        readonly cancelTimer: () => void;
        readonly shots: ShotAccepted[];
        /** In the order they were judged: two hits of one millisecond are told apart by it alone. */
        readonly hits: PlayerHitAccepted[];
    }
}

/**
 * The shots and judged hits of a room's director, collected for one message a tick. Nothing collected is dropped: a full
 * tick is sent at once, and one whose timer is late, as in a hidden page, is sent with the next entry.
 */
export class ArenaCombatTick {
    private readonly input: ArenaCombatTick.Input;
    private open: ArenaCombatTick.Open | undefined;
    private readonly suspensions = new Set<() => void>();

    constructor(input: ArenaCombatTick.Input) {
        this.input = input;
    }

    addShot(accepted: ShotAccepted): void {
        this.readOpen().shots.push(accepted);
        this.publishIfDue();
    }

    addHit(accepted: PlayerHitAccepted): void {
        this.readOpen().hits.push(accepted);
        this.publishIfDue();
    }

    publishOpen(): void {
        const open = this.open;
        if (!open) {
            return;
        }
        this.open = undefined;
        open.cancelTimer();
        this.input.publish({
            protocol: GAME_PROTOCOL,
            kind: 'director-combat-tick',
            shots: open.shots,
            hits: open.hits
        });
    }

    /** Sends the open tick and then each entry at once, for a page about to stop directing, until the answer is run. */
    suspend(): () => void {
        const resume = () => {
            this.suspensions.delete(resume);
        };
        this.suspensions.add(resume);
        this.publishOpen();
        return resume;
    }

    private readOpen(): ArenaCombatTick.Open {
        this.open ??= {
            dueAtMs: this.input.timers.nowMs() + ARENA_COMBAT_TICK_MS,
            cancelTimer: this.input.timers.schedule(() => this.publishOpen(), ARENA_COMBAT_TICK_MS),
            shots: [],
            hits: []
        };
        return this.open;
    }

    private publishIfDue(): void {
        const open = this.open;
        if (
            open && (this.suspensions.size > 0 || this.input.timers.nowMs() >= open.dueAtMs ||
                open.shots.length + open.hits.length >= ARENA_COMBAT_TICK_MAX_ENTRIES)
        ) {
            this.publishOpen();
        }
    }
}
