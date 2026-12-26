import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import {
    GAME_PROTOCOL,
    type EyeAttackAccepted,
    type PlayerHitAccepted,
    type ShotAccepted
} from '@ar-eye-hunter/arena-contracts.ts';
import type { ArenaCombatTickMessage } from '../../arena-contracts.ts';

/**
 * Eight messages a second. The director's pose frames, arena snapshots and pickups are at most about 11.5 a second, so it
 * stays below the 20 a second its RTC connection hands on; one past them goes over WS and can arrive too late (D1358).
 * That leaves no room for another steady message: what the director sends often goes into this tick.
 */
export const ARENA_COMBAT_TICK_MS = 125;
/** Of the entries' own JSON: with what the message adds around them, a tick stays below the 64 KiB one may hold. */
export const ARENA_COMBAT_TICK_MAX_BYTES = 48 * 1024;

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
        readonly eyeHits: EyeAttackAccepted[];
        entryBytes: number;
    }
}

/**
 * The shots, judged hits and enemies' hits of a room's director, collected for one message a tick. Nothing collected
 * is dropped: a tick that would be too large is divided, and one whose timer is late, as in a hidden page, is sent with
 * the next entry.
 */
export class ArenaCombatTick {
    private readonly input: ArenaCombatTick.Input;
    private open: ArenaCombatTick.Open | undefined;
    private readonly suspensions = new Set<() => void>();

    constructor(input: ArenaCombatTick.Input) {
        this.input = input;
    }

    addShot(accepted: ShotAccepted): void {
        this.openFor(accepted).shots.push(accepted);
        this.publishIfDue();
    }

    addHit(accepted: PlayerHitAccepted): void {
        this.openFor(accepted).hits.push(accepted);
        this.publishIfDue();
    }

    addEyeHit(accepted: EyeAttackAccepted): void {
        this.openFor(accepted).eyeHits.push(accepted);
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
            hits: open.hits,
            ...(open.eyeHits.length > 0 ? { eyeHits: open.eyeHits } : {})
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

    private openFor(entry: ShotAccepted | PlayerHitAccepted | EyeAttackAccepted): ArenaCombatTick.Open {
        const bytes = computeUtf8ByteLength(JSON.stringify(entry));
        if (this.open && this.open.entryBytes + bytes > ARENA_COMBAT_TICK_MAX_BYTES) {
            this.publishOpen();
        }
        this.open ??= {
            dueAtMs: this.input.timers.nowMs() + ARENA_COMBAT_TICK_MS,
            cancelTimer: this.input.timers.schedule(() => this.publishOpen(), ARENA_COMBAT_TICK_MS),
            shots: [],
            hits: [],
            eyeHits: [],
            entryBytes: 0
        };
        this.open.entryBytes += bytes;
        return this.open;
    }

    private publishIfDue(): void {
        const open = this.open;
        if (open && (this.suspensions.size > 0 || this.input.timers.nowMs() >= open.dueAtMs)) {
            this.publishOpen();
        }
    }
}
