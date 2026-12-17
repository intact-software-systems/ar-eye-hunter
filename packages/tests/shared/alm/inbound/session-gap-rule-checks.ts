import type { ALOrderingTrackSnapshot } from '@shared/al-contracts/al-runtime.ts';

import type { Stage } from './session-gap-rule-staging.ts';
import type { ToldSkip, ToldSkipReason } from './told-skip-port.ts';

/** No gap is skipped as unanswered before this long after it opened. */
const GIVE_UP_FLOOR_MS = 7_000;
/** The longest a gap may stay open while the page runs, the app listens and the sender may be heard (ruled). */
const GAP_END_LIMIT_MS = 10_500;

/** A sequence the stored position neither passed nor holds, below its top held copy, and how long it has waited. */
interface OpenGap {
    waitedMs: number;
}

/** One store a conversation's position lived in: the first, then one after each reload with fresh stores. */
interface StoreLife {
    /** Every sequence a copy of reached this life's store, and when its first copy did. */
    readonly arrivedAtMs: Map<number, number>;
    /** The stored position when the life ended, or at the end of the case; absent, it could not be read. */
    position: number | undefined;
}

interface ToldEvent {
    readonly seq: number;
    readonly reason: ToldSkipReason;
    readonly life: number;
    /** The look the page told it before; one told again after the page closed while telling it keeps the first. */
    readonly look: number;
}

/** What one ordered conversation showed the checks. */
export interface Conversation {
    readonly orderingKey: string;
    readonly trackKey: string;
    /** The sequence the sender sent last, and the last of them sent to this page. */
    lastSeq: number;
    ownLastSeq: number;
    /** The sequences the sender sent only to others, and when an admitted record first said so of each. */
    readonly forOthers: Set<number>;
    readonly saidForOthersAtMs: Map<number, number>;
    /** When each sequence's first copy reached the page, which its lifetime counts from. */
    readonly arrivedAtMs: Map<number, number>;
    readonly ttlMsBySeq: Map<number, number>;
    readonly replaceable: Set<number>;
    /** Each sequence's first time seen open; kept after it closes, so a notice told later reads its true age. */
    readonly openedAtMs: Map<number, number>;
    readonly open: Map<number, OpenGap>;
    readonly refusedAtDelivery: Set<number>;
    readonly refusedCompletions: Set<number>;
    readonly told: ToldEvent[];
    readonly lives: StoreLife[];
}

export interface Delivery {
    readonly orderingKey: string;
    readonly seq: number;
    readonly page: number;
    readonly life: number;
}

/** What a whole case showed the checks. */
export interface CaseState {
    readonly conversations: Conversation[];
    readonly delivered: Delivery[];
    resyncs: number;
    listening: boolean;
    /** Whether the page refuses the sender's copies as not yet in sync with the room. */
    notInSync: boolean;
    /** Whether every call to the page's store fails, and how many have. */
    storeFails: boolean;
    failedRuns: number;
    lastLookAtMs: number;
    looks: number;
    /** The look in which a `local-inbox` page closed while it told its app of skips. */
    closedWhileTellingAtLook: number | undefined;
    readonly faults: Set<string>;
    /** The stages that took place as staged. */
    readonly fired: Set<Stage>;
}

export function createConversation(orderingKey: string, trackKey: string): Conversation {
    return {
        orderingKey,
        trackKey,
        lastSeq: 0,
        ownLastSeq: 0,
        forOthers: new Set(),
        saidForOthersAtMs: new Map(),
        arrivedAtMs: new Map(),
        ttlMsBySeq: new Map(),
        replaceable: new Set(),
        openedAtMs: new Map(),
        open: new Map(),
        refusedAtDelivery: new Set(),
        refusedCompletions: new Set(),
        told: [],
        lives: [createStoreLife()]
    };
}

export function createStoreLife(): StoreLife {
    return { arrivedAtMs: new Map(), position: undefined };
}

export function createCaseState(startMs: number): CaseState {
    return {
        conversations: [],
        delivered: [],
        resyncs: 0,
        listening: true,
        notInSync: false,
        storeFails: false,
        failedRuns: 0,
        lastLookAtMs: startMs,
        looks: 0,
        closedWhileTellingAtLook: undefined,
        faults: new Set(),
        fired: new Set()
    };
}

/** A copy of `seq` reached the page's store: its arrival, and what its record says was sent only to others. */
export function recordAdmitted(conversation: Conversation, copy: { readonly seq: number; readonly foundThrough: number; }): void {
    const nowMs = Date.now();
    if (!conversation.arrivedAtMs.has(copy.seq)) {
        conversation.arrivedAtMs.set(copy.seq, nowMs);
    }
    const life = conversation.lives.at(-1)!;
    life.arrivedAtMs.set(copy.seq, life.arrivedAtMs.get(copy.seq) ?? nowMs);
    for (let seq = copy.foundThrough + 1; seq < copy.seq; seq += 1) {
        if (conversation.forOthers.has(seq) && !conversation.saidForOthersAtMs.has(seq)) {
            conversation.saidForOthersAtMs.set(seq, nowMs);
        }
    }
}

/**
 * The promise "never stuck", from each stored position: each sequence a live track has neither passed nor holds, below
 * its top held copy, is filled or skipped before it has waited 10.5 s while the app listened and the sender could be
 * heard. Time asleep, throttled or with the page closed counts, as ruled on 2026-12-17 (plan section 2, "Skip at
 * once"): a page that wakes past a deadline takes in what has arrived and skips at once, so a look after it finds no
 * overdue gap. Time the app does not listen, the sender is not in the room or the store fails postpones a skip.
 */
export function checkGaps(state: CaseState, positions: ReadonlyMap<Conversation, ALOrderingTrackSnapshot | undefined>): void {
    const nowMs = Date.now();
    const counts = state.listening && !state.notInSync && !state.storeFails;
    const waitedMs = counts ? nowMs - state.lastLookAtMs : 0;
    state.lastLookAtMs = nowMs;
    state.looks += 1;
    for (const [conversation, position] of positions) {
        if (position === undefined) {
            continue;
        }
        const open = toOpenSeqs(position);
        for (const seq of [...conversation.open.keys()].filter((seq) => !open.includes(seq))) {
            conversation.open.delete(seq);
        }
        for (const seq of open) {
            const gap = conversation.open.get(seq);
            if (gap === undefined) {
                conversation.open.set(seq, { waitedMs: 0 });
                conversation.openedAtMs.set(seq, conversation.openedAtMs.get(seq) ?? nowMs);
                continue;
            }
            gap.waitedMs += waitedMs;
            if (gap.waitedMs > GAP_END_LIMIT_MS) {
                state.faults.add('gap-not-ended');
            }
        }
    }
}

function toOpenSeqs(position: ALOrderingTrackSnapshot): readonly number[] {
    if (position.bufferedSeqs.length === 0) {
        return [];
    }
    return Array.from(
        { length: Math.max(...position.bufferedSeqs) - position.lastContiguousSeq - 1 },
        (_, offset) => position.lastContiguousSeq + 1 + offset
    ).filter((seq) => !position.bufferedSeqs.includes(seq));
}

/**
 * Records each sequence told, and checks that its reason can be true: given up no earlier than 7 s after the gap opened
 * and only for one that never reached the page's store; expired only for one that did, once its lifetime passed;
 * replaced only where a newer message could replace it; refused only where the page refused it at delivery; and nothing
 * for one a record the page admitted said was sent only to others. A start is recorded here and judged at the end.
 */
export function recordToldSkip(conversation: Conversation, skip: ToldSkip, state: CaseState): void {
    const nowMs = Date.now();
    const life = conversation.lives.length - 1;
    if (skip.reason === 'started-here') {
        conversation.told.push({ seq: skip.throughSeq, reason: 'started-here', life, look: state.looks });
        return;
    }
    for (let seq = skip.fromSeq; seq <= skip.throughSeq; seq += 1) {
        conversation.told.push({ seq, reason: skip.reason, life, look: state.looks });
        const openedAtMs = conversation.openedAtMs.get(seq);
        if (skip.reason === 'gave-up' && (openedAtMs === undefined || nowMs - openedAtMs < GIVE_UP_FLOOR_MS)) {
            state.faults.add('given-up-early');
        }
        if ((conversation.saidForOthersAtMs.get(seq) ?? Infinity) <= nowMs) {
            state.faults.add('told-for-others');
        }
        if (!isReasonTrue(conversation, { seq, reason: skip.reason }, nowMs)) {
            state.faults.add('wrong-reason');
        }
    }
}

function isReasonTrue(
    conversation: Conversation,
    told: { readonly seq: number; readonly reason: Exclude<ToldSkipReason, 'started-here'>; },
    nowMs: number
): boolean {
    const { seq, reason } = told;
    const arrived = conversation.lives.at(-1)!.arrivedAtMs.has(seq);
    switch (reason) {
        case 'gave-up':
            return !arrived;
        case 'held-message-expired':
            return arrived && nowMs >= conversation.arrivedAtMs.get(seq)! + conversation.ttlMsBySeq.get(seq)!;
        case 'held-message-replaced':
            return conversation.replaceable.has(seq);
        case 'held-message-refused':
            return conversation.refusedAtDelivery.has(seq);
    }
}

/**
 * What the case promised, for each conversation: the last copy delivered, nothing out of order on a page, no resync;
 * each store's final position readable and at least its highest delivery; every sequence of its own that a page passed,
 * from where its life started, delivered or told; one refused at delivery told; none told twice, but one a
 * `local-inbox` page closed while telling; none delivered twice in one store's life, or delivered and told, but where a
 * refused completion commit left the store not knowing. Each life tells where it started, as `toStartFaults` says. Then
 * every stage that did not take place.
 */
export function toOutcomeFaults(state: CaseState, stages: ReadonlySet<Stage>): readonly string[] {
    const faults = new Set(state.faults);
    for (const conversation of state.conversations) {
        const deliveries = state.delivered.filter((delivery) => delivery.orderingKey === conversation.orderingKey);
        if (deliveries.at(-1)?.seq !== conversation.lastSeq) {
            faults.add('stop');
        }
        for (const fault of toDeliveryFaults(conversation, deliveries)) {
            faults.add(fault);
        }
        for (const fault of toToldFaults(conversation, deliveries, state)) {
            faults.add(fault);
        }
    }
    if (state.resyncs > 0) {
        faults.add('resync');
    }
    for (const stage of [...stages].filter((stage) => !state.fired.has(stage))) {
        faults.add(`unfired ${stage}`);
    }
    return [...faults].sort();
}

function toDeliveryFaults(conversation: Conversation, deliveries: readonly Delivery[]): readonly string[] {
    const faults: string[] = [];
    const pages = new Set(deliveries.map((delivery) => delivery.page));
    if ([...pages].some((page) => isOutOfOrder(deliveries.filter((delivery) => delivery.page === page)))) {
        faults.push('order');
    }
    for (const [index, life] of conversation.lives.entries()) {
        const seqs = deliveries.filter((delivery) => delivery.life === index).map((delivery) => delivery.seq);
        const { position } = life;
        if (seqs.some((seq, index) => seqs.indexOf(seq) !== index && !conversation.refusedCompletions.has(seq))) {
            faults.push('twice');
        }
        if (life.arrivedAtMs.size > 0 && (position === undefined || position < Math.max(0, ...seqs))) {
            faults.push('position-unread');
        }
    }
    return faults;
}

function isOutOfOrder(deliveries: readonly Delivery[]): boolean {
    return deliveries.some((delivery, index) => index > 0 && delivery.seq < deliveries[index - 1]!.seq);
}

function toToldFaults(conversation: Conversation, deliveries: readonly Delivery[], state: CaseState): readonly string[] {
    const faults: string[] = [];
    const delivered = new Set(deliveries.map((delivery) => delivery.seq));
    const skips = conversation.told.filter((event) => event.reason !== 'started-here');
    if (skips.some((event) => delivered.has(event.seq) && !conversation.refusedCompletions.has(event.seq))) {
        faults.push('delivered-and-told');
    }
    if (skips.some((event, index) => isToldBefore(skips.slice(0, index), event, state))) {
        faults.push('told-twice');
    }
    const told = new Set(skips.map((event) => event.seq));
    for (const [index, life] of conversation.lives.entries()) {
        const lifeTold = conversation.told.filter((event) => event.life === index);
        const startSeq = toStartSeq(conversation, life, { deliveries: deliveries.filter((delivery) => delivery.life === index), told: lifeTold });
        faults.push(...toStartFaults(lifeTold, startSeq));
        if (isStartedAboveAWaitedCopy(life, startSeq)) {
            faults.push('started-too-early');
        }
        for (let seq = startSeq ?? Infinity; seq <= (life.position ?? 0); seq += 1) {
            if (delivered.has(seq) || told.has(seq) || conversation.forOthers.has(seq)) {
                continue;
            }
            faults.push(conversation.refusedAtDelivery.has(seq) ? 'refused-untold' : 'passed-untold');
        }
    }
    return faults;
}

/**
 * Where a life started the conversation: the first copy that reached its store and that it delivered, refused at
 * delivery, or told skipped for a reason of its own; failing those, the first its position passed silently. A life
 * begins with no stored position, the first life of a page too, so below that copy it cannot know what was delivered,
 * lost or sent before the page joined. A copy below it that arrives within the ordinary wait is delivered instead.
 */
function toStartSeq(
    conversation: Conversation,
    life: StoreLife,
    passedBy: { readonly deliveries: readonly Delivery[]; readonly told: readonly ToldEvent[]; }
): number | undefined {
    const passed = [
        ...passedBy.deliveries.map((delivery) => delivery.seq),
        ...passedBy.told.filter((event) => event.reason !== 'gave-up' && event.reason !== 'started-here').map((event) => event.seq),
        ...conversation.refusedAtDelivery
    ].filter((seq) => life.arrivedAtMs.has(seq));
    const passedSilently = [...life.arrivedAtMs.keys()].filter((seq) => seq <= (life.position ?? 0));
    return passed.length > 0 ? Math.min(...passed) : passedSilently.length > 0 ? Math.min(...passedSilently) : undefined;
}

/** Whether a copy below the start reached the life's store within the ordinary wait after its first copy did. */
function isStartedAboveAWaitedCopy(life: StoreLife, startSeq: number | undefined): boolean {
    const firstAtMs = Math.min(...life.arrivedAtMs.values());
    return [...life.arrivedAtMs].some(([seq, atMs]) => seq < (startSeq ?? 0) && atMs - firstAtMs < GIVE_UP_FLOOR_MS);
}

/**
 * As ruled on 2026-12-17 (plan section 2, "Starts here"): a start above 1 is told once, through the sequence before
 * it, whether a record said the ones below went to others or not; no start is told at 1 or before any; and nothing
 * below the start is given up.
 */
function toStartFaults(told: readonly ToldEvent[], startSeq: number | undefined): readonly string[] {
    const faults: string[] = [];
    const starts = told.filter((event) => event.reason === 'started-here');
    if ((startSeq ?? 1) > 1 && starts.length === 0) {
        faults.push('start-untold');
    }
    if (starts.length > 1) {
        faults.push('told-twice');
    }
    if (starts.some((event) => event.seq !== (startSeq ?? 1) - 1 || startSeq === 1 || startSeq === undefined)) {
        faults.push('wrong-start');
    }
    if (told.some((event) => event.reason === 'gave-up' && event.seq < (startSeq ?? Infinity))) {
        faults.push('gave-up-before-start');
    }
    return faults;
}

/** Whether `event` was told before, but where the first telling was in the look a `local-inbox` page closed while telling. */
function isToldBefore(earlier: readonly ToldEvent[], event: ToldEvent, state: CaseState): boolean {
    return earlier.some((other) => other.seq === event.seq && other.look !== state.closedWhileTellingAtLook);
}
