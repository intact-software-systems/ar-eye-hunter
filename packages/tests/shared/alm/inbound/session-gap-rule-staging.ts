import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import type { InboundTestStorage } from '../inbound-runtime-test-fixture.ts';
import { session, withoutRepair } from './session-copies.ts';

/** How one random case of a session's ordered conversation is staged. */
export interface SessionGapRuleCase {
    readonly seed: number;
    readonly storage: InboundTestStorage;
    /** `lanes`: a ws and an rtc lane of one page on one store, with different stretch; `pages`: two pages, one database. */
    readonly receivers: 'one' | 'lanes' | 'pages';
    readonly forOthers: number;
    readonly withoutRepair: number;
}

/** The product's track lifetime; a share of the cases draw a short one instead. */
export const TRACK_TTL_MS = 3_600_000;

export function createRandom(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state + 0x6D2B79F5) | 0;
        let value = Math.imul(state ^ (state >>> 15), 1 | state);
        value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
}

export interface Arrival {
    readonly atMs: number;
    readonly seq: number;
    /**
     * The highest sequence the copy may find missing: the prior its record names, every one below it without a record.
     */
    readonly foundThrough: number;
    readonly ttlMs: number;
    readonly replaceable: boolean;
    readonly copy: () => ALMessage;
}

/**
 * A long disturbance after the schedule, with a gap open from its start.
 * - `listener`: no one listens, past a short track's lifetime, while the sender sends one copy in order every 10 s,
 *   which keeps the track alive.
 * - `sender`: the page refuses the sender's copies as not yet in sync with the room, as when its session left presence
 *   while the roster did not move, for longer than the queue's retries last.
 * - `throttled`: the page runs once a minute, as a hidden tab's timers do.
 * - `failing`: every run fails on the page's store, twenty in a row, before the store recovers.
 */
export interface Away {
    readonly kind: 'listener' | 'sender' | 'throttled' | 'failing';
    readonly ms: number;
    /** When into the disturbance the first page reloads; absent, it does not. */
    readonly reloadAtMs: number | undefined;
}

/**
 * Every wake-up a page has scheduled for later is lost: its row removed, or expired, while every page is closed or
 * the page is asleep. Losing one may cost time, never the conversation.
 */
export interface WakeUpsLost {
    readonly atMs: number;
    readonly page: 'closed' | 'asleep';
    readonly rows: 'removed' | 'expired';
    readonly forMs: number;
}

export interface Staging {
    readonly arrivals: readonly Arrival[];
    readonly lastSeq: number;
    readonly ownLastSeq: number;
    /** The sequences the sender sent only to others. */
    readonly forOthers: ReadonlySet<number>;
    readonly quietFromMs: number | undefined;
    readonly quietMs: number;
    readonly reloadAtMs: number | undefined;
    readonly sleepAtMs: number | undefined;
    readonly wakeUpsLost: WakeUpsLost | undefined;
    readonly refusesCommits: boolean;
    readonly endMs: number;
    readonly trackTtlMs: number;
    readonly away: Away | undefined;
}

interface Burst {
    readonly from: number;
    readonly length: number;
}

/**
 * The sender's copies to this page: some lost, late, repeated, short-lived, latest-wins, without repair or record; and
 * the track's lifetime and the disturbances after them, drawn from sequences of their own so the copies stay as they
 * were.
 */
export function stageSessionGapRuleCase(input: SessionGapRuleCase, random: () => number): Staging {
    const burst = random() < 0.3 ? { from: 2 + Math.floor(random() * 10), length: 10 + Math.floor(random() * 51) } : undefined;
    // A short conversation of short-lived copies whose first copy comes late leaves a page at its track's start whose
    // held copies all expired, as a page sent only a few sequences is.
    const short = burst === undefined && random() < 0.25;
    const lastSeq = burst !== undefined ? burst.from + burst.length + 6 : short ? 3 + Math.floor(random() * 4) : 24;
    const { arrivals, forOthers, ownLastSeq } = stageCopies(input, random, { burst, short, lastSeq });
    const scheduleMs = lastSeq * 150 + 12_000;
    const quietFromMs = random() < 0.3 ? Math.floor(random() * scheduleMs) : undefined;
    const quietMs = 5_000 + Math.floor(random() * 55_000);
    const reloadAtMs = random() < 0.2 ? Math.floor(random() * scheduleMs) : undefined;
    const sleepAtMs = random() < 0.15 ? Math.floor(random() * scheduleMs) : undefined;
    const later = createRandom(input.seed + 7_919);
    const trackTtlMs = later() < 0.4 ? 20_000 + Math.floor(later() * 40_000) : TRACK_TTL_MS;
    const fullTrack = trackTtlMs === TRACK_TTL_MS;
    const disturbances = createRandom(input.seed + 104_729);
    return {
        arrivals: arrivals.sort((left, right) => left.atMs - right.atMs),
        lastSeq,
        ownLastSeq,
        forOthers,
        quietFromMs,
        quietMs,
        reloadAtMs,
        // A page away past a short track's lifetime ends the track, which copies made when they arrive would outlive.
        sleepAtMs: fullTrack ? sleepAtMs : undefined,
        wakeUpsLost: fullTrack ? stageWakeUpsLost(disturbances, scheduleMs) : undefined,
        refusesCommits: random() < 0.3,
        endMs: scheduleMs,
        trackTtlMs,
        away: stageAway(later, disturbances, trackTtlMs)
    };
}

interface Copies {
    readonly arrivals: Arrival[];
    readonly forOthers: Set<number>;
    readonly ownLastSeq: number;
}

function stageCopies(
    input: SessionGapRuleCase,
    random: () => number,
    shape: { readonly burst: Burst | undefined; readonly short: boolean; readonly lastSeq: number; }
): Copies {
    const { burst, short, lastSeq } = shape;
    const arrivals: Arrival[] = [];
    const forOthers = new Set<number>();
    let priorSeq = 0;
    for (let seq = 1; seq <= lastSeq; seq += 1) {
        const inBurst = burst !== undefined && seq >= burst.from && seq < burst.from + burst.length;
        if (seq > 1 && !inBurst && random() < input.forOthers) {
            forOthers.add(seq);
            continue;
        }
        const prior = priorSeq;
        priorSeq = seq;
        const ttlMs = short || random() < 0.35 ? 300 + Math.floor(random() * 2_700) : random() < 0.5 ? 30_000 : 60_000;
        const repairs = random() >= input.withoutRepair;
        const recorded = random() >= 0.2;
        const supersedenceKey = random() < 0.15 ? 'feed' : undefined;
        const foundThrough = recorded ? prior : seq - 1;
        const copy = (): ALMessage => {
            const message = session({ seq, priorSeq: prior, ttlMs, supersedenceKey });
            const sent = recorded ? message : { ...message, ordering: { orderingKey: 'chat', seq } } as ALMessage;
            return repairs ? sent : withoutRepair(sent);
        };
        const arrival = { seq, foundThrough, ttlMs, replaceable: supersedenceKey !== undefined, copy };
        const sentAtMs = seq * 150;
        if (inBurst) {
            if ((seq - burst.from) % 2 === 1) {
                arrivals.push({ ...arrival, atMs: sentAtMs + 500 });
            }
            continue;
        }
        const fate = random();
        if (fate < 0.15 && seq > 1) {
            continue;
        }
        const atMs = short && seq === 1
            ? sentAtMs + 4_000 + Math.floor(random() * 5_000)
            : fate < 0.35
            ? sentAtMs + Math.floor(random() * 9_000)
            : sentAtMs + Math.floor(random() * 200);
        arrivals.push({ ...arrival, atMs });
        if (random() < 0.1) {
            arrivals.push({ ...arrival, atMs: atMs + Math.floor(random() * 3_000) });
        }
    }
    return { arrivals, forOthers, ownLastSeq: priorSeq };
}

function stageWakeUpsLost(random: () => number, scheduleMs: number): WakeUpsLost | undefined {
    if (random() >= 0.3) {
        return undefined;
    }
    const page = random() < 0.5 ? 'closed' : 'asleep';
    return {
        atMs: Math.floor(random() * scheduleMs),
        page,
        rows: random() < 0.5 ? 'removed' : 'expired',
        forMs: page === 'closed' ? 5_000 + Math.floor(random() * 115_000) : 30_000 + Math.floor(random() * 570_000)
    };
}

/**
 * The disturbance after the schedule. A throttled or failing page stops making progress for minutes, which a short
 * track would not outlive, so those two stage only over the product's track lifetime.
 */
function stageAway(later: () => number, disturbances: () => number, trackTtlMs: number): Away | undefined {
    const awayDraw = later();
    const reloadDraw = disturbances();
    const reloadAt = (ms: number): number | undefined => reloadDraw < 0.3 ? Math.floor(disturbances() * ms) : undefined;
    if (awayDraw < 0.35 || (awayDraw < 0.7 && trackTtlMs < TRACK_TTL_MS)) {
        const ms = Math.min(1.5 * trackTtlMs, 30_000) + Math.floor(later() * 120_000);
        return { kind: 'listener', ms, reloadAtMs: reloadAt(ms) };
    }
    if (awayDraw < 0.7) {
        const ms = 320_000 + Math.floor(later() * 130_000);
        return { kind: 'sender', ms, reloadAtMs: reloadAt(ms) };
    }
    if (trackTtlMs < TRACK_TTL_MS) {
        return undefined;
    }
    const kindDraw = disturbances();
    if (kindDraw < 0.4) {
        const ms = 60_000 * (3 + Math.floor(disturbances() * 4));
        return { kind: 'throttled', ms, reloadAtMs: reloadAt(ms) };
    }
    return kindDraw < 0.8 ? { kind: 'failing', ms: 600_000, reloadAtMs: undefined } : undefined;
}
