import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import type { InboundTestStorage } from '../inbound-runtime-test-fixture.ts';
import { session, withoutRepair, type SessionCopy } from './session-copies.ts';

/**
 * What a case stages besides the sender's copies, each at a drawn time.
 * - `quiet`: the app does not listen for 5 to 60 s.
 * - `refuses-commits`: three in ten commits are refused as a conflict, as a write another page's commit raced would be.
 * - `sleep`: the page sleeps for ten minutes while a gap is open.
 * - `reload-kept`, `reload-fresh`: the first page reloads with its stores kept (`local-inbox`), or with fresh ones (a
 *   volatile page, memory only).
 * - `wake-ups-*`: while a gap is open, every work row waiting for a later time is removed or expired while every page
 *   is closed (5 to 120 s) or the page sleeps (30 to 600 s). Losing one may cost time, never the conversation.
 * - `replaced`: a gap opens below two latest-wins copies of one key, the lower of them replaced while held.
 * - `retention-ends`: the page keeps a delivery for a second; after the schedule, two copies that name no lifetime
 *   arrive in order while the app does not listen until that second passed, and nothing arrives once it listens.
 * - `away-*`: the disturbance after the schedule, with a gap open from its start; `reload-during-away` reloads the
 *   first page, stores kept, at a drawn point of it.
 *   - `listener`: no one listens, past the short track lifetime this stage draws, while the sender sends one copy in
 *     order every 10 s, which keeps the track alive.
 *   - `sender`: the page refuses the sender's copies as not yet in sync with the room, as when its session left
 *     presence while the roster did not move, for longer than the queue's retries last.
 *   - `throttled`: the page runs once a minute, as a hidden tab's timers do.
 *   - `failing`: every call to the page's store fails, until twenty have, before the store recovers.
 * - `refused-at-delivery`: a conversation of its own, whose first copy the page refuses for good at its delivery, as a
 *   plan fences a sender's membership (`membership-fenced`).
 * - `delivery-ends`: a conversation of its own, three copies in order, whose second the app's handler takes and then
 *   refuses for good: the page cannot finish its delivery.
 * - `held-past-lifetime`: a conversation of its own, three copies in order, whose second, with a lifetime of 2 s, the
 *   app's handler holds for 5 s, past that lifetime and inside the claim's lease, before it returns.
 * - `two-conversations`: a second key, its copies lost, late and repeated by draws of their own.
 * - `late-join`: the page joins at 5; the sender sent 1 to 4 before it, so the record of 5 names 0 as its prior.
 * - `closed-while-telling`: every copy is `local-inbox`, and the page closes while it tells its app of its first skip,
 *   then opens again on its stores (IndexedDB only).
 */
export type Stage =
    | 'quiet'
    | 'refuses-commits'
    | 'sleep'
    | 'reload-kept'
    | 'reload-fresh'
    | 'wake-ups-removed-while-closed'
    | 'wake-ups-expired-while-closed'
    | 'wake-ups-removed-while-asleep'
    | 'wake-ups-expired-while-asleep'
    | 'replaced'
    | 'retention-ends'
    | 'away-listener'
    | 'away-sender'
    | 'away-throttled'
    | 'away-failing'
    | 'reload-during-away'
    | 'refused-at-delivery'
    | 'delivery-ends'
    | 'held-past-lifetime'
    | 'two-conversations'
    | 'late-join'
    | 'closed-while-telling';

/** How one case of a session's ordered conversation is staged. */
export interface SessionGapRuleCase {
    readonly seed: number;
    readonly storage: InboundTestStorage;
    /** `lanes`: a ws and an rtc lane of one page on one store, with different stretch; `pages`: two pages, one database. */
    readonly receivers: 'one' | 'lanes' | 'pages';
    readonly forOthers: number;
    readonly withoutRepair: number;
    readonly stages: readonly Stage[];
}

const LATE_JOIN_SEQ = 5;

/** The product's track lifetime; `away-listener` draws a short one instead. */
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
    readonly repairs: boolean;
    readonly copy: () => ALMessage;
}

export interface Away {
    readonly kind: 'listener' | 'sender' | 'throttled' | 'failing';
    readonly ms: number;
    /** When into the disturbance the first page reloads; absent, it does not. */
    readonly reloadAtMs: number | undefined;
}

export interface WakeUpsLost {
    readonly atMs: number;
    readonly page: 'closed' | 'asleep';
    readonly rows: 'removed' | 'expired';
    readonly forMs: number;
}

/** One conversation's copies to this page, and the sequences the sender sent only to others. */
export interface StagedConversation {
    readonly orderingKey: string;
    readonly arrivals: readonly Arrival[];
    readonly forOthers: ReadonlySet<number>;
    readonly ownLastSeq: number;
}

export interface Staging {
    readonly stages: ReadonlySet<Stage>;
    /** What every copy of the case declares. */
    readonly durability: SessionCopy['durability'];
    readonly conversations: readonly StagedConversation[];
    readonly lastSeq: number;
    readonly quietFromMs: number | undefined;
    readonly quietMs: number;
    readonly reloadAtMs: number | undefined;
    /** When the page sleeps, at its first look from then with a gap open. */
    readonly sleepAtMs: number | undefined;
    readonly wakeUpsLost: WakeUpsLost | undefined;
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
 * the times of the case's stages, drawn from a sequence of their own so the copies stay as they were.
 */
export function stageSessionGapRuleCase(input: SessionGapRuleCase): Staging {
    const stages = new Set(input.stages);
    assertStagesFit(input, stages);
    const random = createRandom(input.seed);
    const burst = random() < 0.3 ? { from: 2 + Math.floor(random() * 10), length: 10 + Math.floor(random() * 51) } : undefined;
    // A short conversation of short-lived copies whose first copy comes late leaves a page at its track's start whose
    // held copies all expired, as a page sent only a few sequences is.
    const short = burst === undefined && random() < 0.25;
    const joinSeq = stages.has('late-join') ? LATE_JOIN_SEQ : 1;
    const lastSeq = burst !== undefined ? burst.from + burst.length + 6 : short ? joinSeq + 2 + Math.floor(random() * 4) : 24;
    const durability = stages.has('closed-while-telling') ? 'local-inbox' : undefined;
    const keys = stages.has('two-conversations') ? ['chat', 'chat-2'] : ['chat'];
    const conversations = keys.map((orderingKey, index) =>
        stageCopies(input, index === 0 ? random : createRandom(input.seed + 1_013), { orderingKey, burst, short, lastSeq, durability, joinSeq })
    );
    const { arrivals, forOthers } = conversations[0]!;
    const endMs = lastSeq * 150 + 12_000;
    const times = createRandom(input.seed + 104_729);
    const at = (stage: boolean): number | undefined => stage ? Math.floor(times() * endMs) : undefined;
    const lossShown = toLossShownAtMs(arrivals, forOthers);
    const atLossShown = (stage: boolean): number | undefined => stage ? lossShown[Math.floor(times() * lossShown.length)] : undefined;
    const trackTtlMs = stages.has('away-listener') ? 20_000 + Math.floor(times() * 40_000) : TRACK_TTL_MS;
    return {
        stages,
        durability,
        conversations,
        lastSeq,
        quietFromMs: at(stages.has('quiet')),
        quietMs: 5_000 + Math.floor(times() * 55_000),
        reloadAtMs: at(stages.has('reload-kept') || stages.has('reload-fresh')),
        sleepAtMs: atLossShown(stages.has('sleep')),
        wakeUpsLost: stageWakeUpsLost(stages, times, atLossShown([...stages].some((stage) => stage.startsWith('wake-ups-')))),
        endMs,
        trackTtlMs,
        away: stageAway(stages, times, trackTtlMs)
    };
}

/** A short track ends while a page is away for minutes, which copies made when they arrive would outlive. */
function assertStagesFit(input: SessionGapRuleCase, stages: ReadonlySet<Stage>): void {
    const away = [...stages].filter((stage) => stage.startsWith('away-'));
    const minutesAway = [...stages].some((stage) => stage === 'sleep' || stage.startsWith('wake-ups-')) ||
        stages.has('away-throttled') || stages.has('away-failing');
    if (
        away.length > 1 || (stages.has('away-listener') && minutesAway) ||
        (stages.has('reload-during-away') && away.length === 0) ||
        (stages.has('reload-fresh') && (input.storage !== 'memory' || stages.has('reload-kept'))) ||
        (stages.has('closed-while-telling') && input.storage !== 'indexeddb') ||
        [...stages].filter((stage) => stage.startsWith('wake-ups-')).length > 1
    ) {
        throw new Error(`Stages that do not fit together: ${[...stages].join(', ')}`);
    }
}

function stageCopies(
    input: SessionGapRuleCase,
    random: () => number,
    shape: {
        readonly orderingKey: string;
        readonly burst: Burst | undefined;
        readonly short: boolean;
        readonly lastSeq: number;
        readonly durability: SessionCopy['durability'];
        readonly joinSeq: number;
    }
): StagedConversation {
    const { orderingKey, burst, short, lastSeq, durability, joinSeq } = shape;
    const arrivals: Arrival[] = [];
    const forOthers = new Set<number>();
    let priorSeq = 0;
    for (let seq = 1; seq <= lastSeq; seq += 1) {
        if (seq < joinSeq) {
            forOthers.add(seq);
            continue;
        }
        const inBurst = burst !== undefined && seq >= burst.from && seq < burst.from + burst.length;
        if (seq > joinSeq && !inBurst && random() < input.forOthers) {
            forOthers.add(seq);
            continue;
        }
        const prior = priorSeq;
        priorSeq = seq;
        const ttlMs = short || random() < 0.35 ? 300 + Math.floor(random() * 2_700) : random() < 0.5 ? 30_000 : 60_000;
        const repairs = random() >= input.withoutRepair;
        const recorded = random() >= 0.2 || seq === joinSeq;
        const supersedenceKey = random() < 0.15 ? 'feed' : undefined;
        const foundThrough = recorded ? prior : seq - 1;
        const copy = (): ALMessage => {
            const message = session({ orderingKey, seq, priorSeq: prior, ttlMs, supersedenceKey, durability });
            const sent = recorded ? message : { ...message, ordering: { orderingKey, seq } } as ALMessage;
            return repairs ? sent : withoutRepair(sent);
        };
        const arrival = { seq, foundThrough, ttlMs, replaceable: supersedenceKey !== undefined, repairs, copy };
        const sentAtMs = seq * 150;
        if (inBurst) {
            if ((seq - burst.from) % 2 === 1) {
                arrivals.push({ ...arrival, atMs: sentAtMs + 500 });
            }
            continue;
        }
        const fate = random();
        if (fate < 0.15 && seq > joinSeq) {
            continue;
        }
        const atMs = short && seq === joinSeq
            ? sentAtMs + 4_000 + Math.floor(random() * 5_000)
            : fate < 0.35
            ? sentAtMs + Math.floor(random() * 9_000)
            : sentAtMs + Math.floor(random() * 200);
        arrivals.push({ ...arrival, atMs });
        if (random() < 0.1) {
            arrivals.push({ ...arrival, atMs: atMs + Math.floor(random() * 3_000) });
        }
    }
    arrivals.sort((left, right) => left.atMs - right.atMs);
    return { orderingKey, arrivals, forOthers, ownLastSeq: priorSeq };
}

/**
 * When a copy arrives above one of the page's own sequences that has not arrived by the next look: whatever the page
 * does, a gap is open there until that copy comes or the give-up floor passes, so a disturbance staged then meets it.
 */
function toLossShownAtMs(arrivals: readonly Arrival[], forOthers: ReadonlySet<number>): readonly number[] {
    const firstAtMs = new Map<number, number>();
    for (const arrival of arrivals) {
        firstAtMs.set(arrival.seq, Math.min(firstAtMs.get(arrival.seq) ?? Infinity, arrival.atMs));
    }
    return arrivals.filter((arrival) =>
        Array.from({ length: arrival.seq - 1 }, (_, offset) => offset + 1).some((seq) =>
            !forOthers.has(seq) && (firstAtMs.get(seq) ?? Infinity) > arrival.atMs + 500
        )
    ).map((arrival) => arrival.atMs);
}

function stageWakeUpsLost(stages: ReadonlySet<Stage>, random: () => number, atMs: number | undefined): WakeUpsLost | undefined {
    const stage = [...stages].find((each) => each.startsWith('wake-ups-'));
    if (stage === undefined || atMs === undefined) {
        return undefined;
    }
    const page = stage.endsWith('closed') ? 'closed' : 'asleep';
    return {
        atMs,
        page,
        rows: stage.includes('removed') ? 'removed' : 'expired',
        forMs: page === 'closed' ? 5_000 + Math.floor(random() * 115_000) : 30_000 + Math.floor(random() * 570_000)
    };
}

function stageAway(stages: ReadonlySet<Stage>, random: () => number, trackTtlMs: number): Away | undefined {
    const kind = (['listener', 'sender', 'throttled', 'failing'] as const).find((each) => stages.has(`away-${each}`));
    const ms = kind === 'listener'
        ? Math.min(1.5 * trackTtlMs, 30_000) + Math.floor(random() * 120_000)
        : kind === 'sender'
        ? 320_000 + Math.floor(random() * 130_000)
        : kind === 'throttled'
        ? 60_000 * (3 + Math.floor(random() * 4))
        : 600_000;
    const reloadAtMs = stages.has('reload-during-away') ? Math.floor(random() * ms) : undefined;
    return kind === undefined ? undefined : { kind, ms, reloadAtMs };
}

/** The stages of a swept seed: each drawn with the share it had before the cases chose their own. */
export function drawStages(seed: number, storage: InboundTestStorage): readonly Stage[] {
    const random = createRandom(seed + 7_919);
    const draw = (share: number, stage: Stage): readonly Stage[] => random() < share ? [stage] : [];
    const awayDraw = random();
    const away: Stage | undefined = awayDraw < 0.35
        ? 'away-listener'
        : awayDraw < 0.6
        ? 'away-sender'
        : awayDraw < 0.75
        ? 'away-throttled'
        : awayDraw < 0.9
        ? 'away-failing'
        : undefined;
    const wakeUps: readonly Stage[] = [
        'wake-ups-removed-while-closed',
        'wake-ups-expired-while-closed',
        'wake-ups-removed-while-asleep',
        'wake-ups-expired-while-asleep'
    ];
    const minutes = away === 'away-listener' ? [] : [...draw(0.15, 'sleep'), ...draw(0.3, wakeUps[Math.floor(random() * 4)]!)];
    // A volatile reload forgets the gaps a sleep or a loss of wake-ups would meet.
    const reload = storage === 'memory' && minutes.length === 0 && random() < 0.5 ? 'reload-fresh' : 'reload-kept';
    return [
        ...draw(0.3, 'quiet'),
        ...draw(0.3, 'refuses-commits'),
        ...draw(0.2, reload),
        ...minutes,
        ...draw(0.2, 'replaced'),
        ...(away === undefined ? [] : [away, ...draw(0.3, 'reload-during-away')]),
        ...draw(0.2, 'refused-at-delivery'),
        ...draw(0.15, 'two-conversations'),
        ...draw(0.15, 'late-join'),
        ...(storage === 'indexeddb' ? draw(0.3, 'closed-while-telling') : []),
        ...draw(0.2, 'delivery-ends'),
        ...draw(0.2, 'held-past-lifetime')
    ];
}
