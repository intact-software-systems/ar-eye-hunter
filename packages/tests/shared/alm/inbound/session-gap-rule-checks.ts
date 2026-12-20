import type { ALOrderingTrackSnapshot } from '@shared/al-contracts/al-runtime.ts';
import type { ALInboundOrderingSkipReason } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import { AL_SESSION_LOOK_RETRY_MS } from '@shared/alm/inbound/session-conversation/al-session-look-memory.ts';
import { AL_SESSION_TELLING_LEASE_MS } from '@shared/alm/inbound/session-conversation/compute-al-session-telling.ts';

import { INBOUND_TEST_SENDER_PEER_ID } from '../inbound-runtime-test-fixture.ts';
import type { Stage } from './session-gap-rule-staging.ts';
import type { ToldSkip } from './told-skip-port.ts';

/** Every fault a case can show, and what it means; a stage that did not take place is `unfired <stage>`. */
const FAULTS = {
    'gap-not-ended': 'a gap waited past 10.5 s while the app listened and the sender could be heard',
    stop: 'a conversation\'s last copy was never delivered',
    resync: 'the page asked its app to resynchronize',
    order: 'a page delivered a sequence below one it had delivered',
    twice: 'a store life delivered a sequence twice, beyond a refused completion commit',
    'position-unread': 'a store life\'s position was unreadable, or below its highest delivery',
    'given-up-early': 'a gap was given up before 7 s',
    'told-for-others': 'a sequence an admitted record said went to others was told',
    'told-unknown-conversation': 'a notice named no conversation of this sender',
    'wrong-reason': 'a notice\'s reason was not true of its sequence',
    'notice-out-of-order': 'a delivery or notice came while one of its own sequences below it was untold, or after a delivery above',
    'delivered-and-told': 'a delivered sequence was also told',
    'told-twice': 'a sequence, or a start, was told twice',
    'passed-untold': 'the position passed one of its own sequences that was neither delivered nor told',
    'stored-untold': 'a stored copy was neither delivered nor told while the app listened for 10.5 s and nothing arrived',
    'refused-untold': 'a sequence refused at delivery was never told',
    'unfinished-untold': 'a sequence whose delivery ended for good was never told',
    'handed-past-held': 'a copy was handed to the app while one below it of its conversation was still with its handler',
    'record-undecodable': 'a lane\'s look failed on a conversation record its page wrote, which its decoder refused',
    'start-untold': 'a store life started above 1 without telling where',
    'wrong-start': 'a start named other sequences than 1 through the one before the start',
    'gave-up-before-start': 'a sequence below the start was given up',
    'started-too-early': 'a store life started above a copy that came within the ordinary wait'
} as const;

type Fault = keyof typeof FAULTS;

/** No gap is skipped as unanswered before this long after it opened. */
const GIVE_UP_FLOOR_MS = 7_000;
/** The longest a gap may stay open while the page runs, the app listens and the sender may be heard (ruled). */
export const GAP_END_LIMIT_MS = 10_500;
/** How soon after the app listens again a page that may not skip looks again (amendment 7 to the slice 2 design). */
const RELOOK_MS = 1_000;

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
    /**
     * How far the life passed its sequences: its position, but for a life a fresh reload ended, no further than its
     * deliveries and notices completed; the copies above that still owed went with the store, which no app that
     * follows knows of.
     */
    passedThrough: number | undefined;
    /**
     * When a record that reached this life's store first said each sequence went only to others. A life after a fresh
     * reload holds no record its stores before held, so a gap it opens across such sequences is its own to tell.
     */
    readonly saidForOthersAtMs: Map<number, number>;
}

interface ToldEvent {
    /** The sequence told; for a start, the last one before it. */
    readonly seq: number;
    readonly reason: ALInboundOrderingSkipReason;
    readonly life: number;
    /** The tab that told it, as `CaseState.trackWrites` keys it, and when. */
    readonly teller: string;
    readonly atMs: number;
}

/** What one ordered conversation showed the checks. */
export interface Conversation {
    readonly orderingKey: string;
    readonly trackKey: string;
    /** The sequence the sender sent last, and the last of them sent to this page. */
    lastSeq: number;
    ownLastSeq: number;
    /** The sequences the sender sent only to others. */
    readonly forOthers: Set<number>;
    /** When each sequence's first copy reached the page, which its lifetime counts from. */
    readonly arrivedAtMs: Map<number, number>;
    /** Each sequence's lifetime; `Infinity` for a copy that names none. */
    readonly ttlMsBySeq: Map<number, number>;
    readonly replaceable: Set<number>;
    readonly withoutRepair: Set<number>;
    /** Each sequence's first time seen open; kept after it closes, so a notice told later reads its true age. */
    readonly openedAtMs: Map<number, number>;
    readonly open: Map<number, OpenGap>;
    readonly refusedAtDelivery: Set<number>;
    /** Each sequence the app was handed whose delivery then ended for good: it may have taken it, and is told so. */
    readonly unfinishedAtDelivery: Set<number>;
    /** Each sequence whose completion commit was refused, once per refusal. */
    readonly refusedCompletions: number[];
    /** Each sequence handed to the app. */
    readonly handed: Set<number>;
    /**
     * Each sequence a completion wrote the delivery of: `committed` once one such write committed, else `refused`. A
     * completion that stores a dropped copy's notice, or marks a message handed to no application, writes no delivery.
     */
    readonly deliveryWrites: Map<number, 'refused' | 'committed'>;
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
    /**
     * By conversation's track, the wait its looks owe the commits the store refused them: from the first refusal not yet
     * waited out until the page's first run a second after the last. A look retries a refused commit at once, or, from
     * its second in a row, a second later; which lane's look lost cannot be told here, so each refusal is given the
     * second. Another look's commit does not end it.
     */
    readonly lookRetries: Map<string, LookRetry>;
    lastLookAtMs: number;
    /** The first look of the app's current listening; absent while it does not listen. */
    listeningSinceMs: number | undefined;
    /**
     * By tab, each accepted conversation step write of its to a track, as its claim and renewal of a telling claim and
     * its removal of a notice are: the track, how far a progress write moved it, and when.
     */
    readonly trackWrites: Map<string, TrackWrite[]>;
    readonly faults: Set<Fault>;
    /** The stages that took place as staged. */
    readonly fired: Set<Stage>;
}

export interface TrackWrite {
    readonly trackKey: string;
    /** How far a write of the track's progress moved it; `null` for a write of its record alone, such as a claim. */
    readonly completedThrough: number | null;
    readonly atMs: number;
}

export function createConversation(orderingKey: string, trackKey: string): Conversation {
    return {
        orderingKey,
        trackKey,
        lastSeq: 0,
        ownLastSeq: 0,
        forOthers: new Set(),
        arrivedAtMs: new Map(),
        ttlMsBySeq: new Map(),
        replaceable: new Set(),
        withoutRepair: new Set(),
        openedAtMs: new Map(),
        open: new Map(),
        refusedAtDelivery: new Set(),
        unfinishedAtDelivery: new Set(),
        refusedCompletions: [],
        handed: new Set(),
        deliveryWrites: new Map(),
        told: [],
        lives: [createStoreLife()]
    };
}

export function createStoreLife(): StoreLife {
    return { arrivedAtMs: new Map(), position: undefined, passedThrough: undefined, saidForOthersAtMs: new Map() };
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
        lookRetries: new Map(),
        lastLookAtMs: startMs,
        listeningSinceMs: -Infinity,
        trackWrites: new Map(),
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
        if (conversation.forOthers.has(seq) && !life.saidForOthersAtMs.has(seq)) {
            life.saidForOthersAtMs.set(seq, nowMs);
        }
    }
}

/**
 * The promise "never stuck", from each stored position: each sequence a live track has neither passed nor holds, below
 * its top held copy, is filled or skipped before it has waited 10.5 s while the app listened and the sender could be
 * heard. Time asleep, throttled or with the page closed counts, as ruled on 2026-12-17 (plan section 2, "Skip at
 * once"): a page that wakes past a deadline takes in what has arrived and skips at once, so a look after it finds no
 * overdue gap. Time the app does not listen, the sender is not in the room or the store fails postpones a skip; once
 * the app listens again, the skip may wait for the page's next look. A look whose commit the store refused waits up to
 * a second, until the page's first run after it (`lookRetries`): that wait does not count, and a gap is not overdue
 * while it lasts, as a page that woke past a deadline may lose its skip's commit.
 */
export function checkGaps(state: CaseState, positions: ReadonlyMap<Conversation, ALOrderingTrackSnapshot | undefined>): void {
    const nowMs = Date.now();
    const counts = state.listening && !state.notInSync && !state.storeFails;
    const sinceLookMs = nowMs - state.lastLookAtMs;
    state.lastLookAtMs = nowMs;
    state.listeningSinceMs = state.listening ? state.listeningSinceMs ?? nowMs : undefined;
    for (const [conversation, position] of positions) {
        const waitedMs = counts ? sinceLookMs - toLookRetryMs(state, conversation.trackKey, sinceLookMs) : 0;
        const retrying = state.lookRetries.has(conversation.trackKey);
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
            if (gap.waitedMs > GAP_END_LIMIT_MS && !retrying && nowMs - (state.listeningSinceMs ?? nowMs) > RELOOK_MS) {
                state.faults.add('gap-not-ended');
            }
        }
    }
}

/** A look's wait after a refused commit: from `fromMs`, until the page's first run at or after `untilMs`. */
export interface LookRetry {
    readonly fromMs: number;
    readonly untilMs: number;
}

/** The part of the time since the last look that a look waited to retry a refused commit; a run past it ends it. */
function toLookRetryMs(state: CaseState, trackKey: string, sinceLookMs: number): number {
    const retry = state.lookRetries.get(trackKey);
    const nowMs = state.lastLookAtMs;
    if (retry === undefined) {
        return 0;
    }
    if (nowMs >= retry.untilMs) {
        state.lookRetries.delete(trackKey);
    }
    return nowMs - Math.max(retry.fromMs, nowMs - sinceLookMs);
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

/** After the app listened for as long as a gap may wait while nothing arrived: each copy of `seqs` was delivered or told. */
export function checkStoredTold(state: CaseState, conversation: Conversation, seqs: readonly number[]): void {
    const passed = (seq: number) =>
        conversation.told.some((event) => event.seq === seq) ||
        state.delivered.some((each) => each.orderingKey === conversation.orderingKey && each.seq === seq);
    if (!seqs.every(passed)) {
        state.faults.add('stored-untold');
    }
}

/** A page handed its app a copy, which must come after every sequence of its own below it was delivered or told. */
export function recordDelivered(state: CaseState, delivery: Delivery): void {
    const conversation = state.conversations.find((each) => each.orderingKey === delivery.orderingKey)!;
    if (isBelowUntold(conversation, state, delivery)) {
        state.faults.add('notice-out-of-order');
    }
    conversation.handed.add(delivery.seq);
    state.delivered.push(delivery);
}

/**
 * Records a notice, which must name a conversation of this sender, come in its place and state a reason true of each
 * sequence; a start is judged at the end. A gap is given up no earlier than 7 s after it opened.
 */
export function recordToldSkip(skip: ToldSkip, state: CaseState, teller: string): void {
    const conversation = state.conversations.find((each) => each.orderingKey === skip.orderingKey);
    if (conversation === undefined || skip.senderId !== INBOUND_TEST_SENDER_PEER_ID) {
        state.faults.add('told-unknown-conversation');
        return;
    }
    const nowMs = Date.now();
    const life = conversation.lives.length - 1;
    const isStart = skip.reason === 'started-here';
    const deliveredAbove = state.delivered.some((each) => each.orderingKey === skip.orderingKey && each.life === life && each.seq > skip.throughSeq);
    if (deliveredAbove || (!isStart && isBelowUntold(conversation, state, { life, seq: skip.fromSeq }))) {
        state.faults.add('notice-out-of-order');
    }
    if (isStart) {
        conversation.told.push({ seq: skip.throughSeq, reason: 'started-here', life, teller, atMs: nowMs });
        if (skip.fromSeq !== 1) {
            state.faults.add('wrong-start');
        }
        return;
    }
    for (let seq = skip.fromSeq; seq <= skip.throughSeq; seq += 1) {
        conversation.told.push({ seq, reason: skip.reason, life, teller, atMs: nowMs });
        const openedAtMs = conversation.openedAtMs.get(seq);
        if (skip.reason === 'gave-up' && (openedAtMs === undefined || nowMs - openedAtMs < GIVE_UP_FLOOR_MS)) {
            state.faults.add('given-up-early');
        }
        if ((conversation.lives[life]!.saidForOthersAtMs.get(seq) ?? Infinity) <= nowMs) {
            state.faults.add('told-for-others');
        }
        if (!isReasonTrue(conversation, { seq, reason: skip.reason }, nowMs)) {
            state.faults.add('wrong-reason');
        }
    }
}

/**
 * Whether a sequence of the conversation's own below `seq`, from where the life started, is neither delivered nor told
 * in that life. The start is the one a start notice names, else the lowest delivered or told so far.
 */
function isBelowUntold(conversation: Conversation, state: CaseState, at: { readonly life: number; readonly seq: number; }): boolean {
    const delivered = state.delivered.filter((each) => each.orderingKey === conversation.orderingKey && each.life === at.life);
    const told = conversation.told.filter((event) => event.life === at.life);
    const start = told.find((event) => event.reason === 'started-here');
    const passed = new Set([...delivered.map((each) => each.seq), ...told.filter((event) => event !== start).map((event) => event.seq)]);
    const fromSeq = start === undefined ? Math.min(at.seq, ...passed) : start.seq + 1;
    for (let seq = fromSeq; seq < at.seq; seq += 1) {
        if (!passed.has(seq) && !conversation.forOthers.has(seq)) {
            return true;
        }
    }
    return false;
}

function isReasonTrue(
    conversation: Conversation,
    told: { readonly seq: number; readonly reason: Exclude<ALInboundOrderingSkipReason, 'started-here'>; },
    nowMs: number
): boolean {
    const { seq, reason } = told;
    const arrived = conversation.lives.at(-1)!.arrivedAtMs.has(seq);
    switch (reason) {
        case 'gave-up':
            return !arrived;
        case 'held-message-expired':
            return arrived && nowMs >= conversation.arrivedAtMs.get(seq)! + conversation.ttlMsBySeq.get(seq)!;
        // A page keeps the rows of a copy that names a lifetime until that lifetime, so only one that names none is lost.
        case 'held-message-lost':
            return arrived && conversation.ttlMsBySeq.get(seq) === Infinity;
        case 'held-message-replaced':
            return conversation.replaceable.has(seq);
        case 'held-message-refused':
            return conversation.refusedAtDelivery.has(seq);
        // A copy handed whose every delivery write was refused is one its store does not know was delivered, which may
        // end unfinished (`ALSessionDeliveryEnds.noteAnswered`).
        case 'delivery-unfinished':
            return conversation.unfinishedAtDelivery.has(seq) ||
                (conversation.handed.has(seq) && conversation.deliveryWrites.get(seq) === 'refused');
        // No case damages a stored record, so no conversation of a case broke.
        case 'conversation-broken':
            return false;
    }
}

/**
 * The faults of each conversation and the stages that did not take place. A refused completion commit leaves the store
 * not knowing a sequence was delivered: it may be delivered once more, or told.
 */
export function toOutcomeFaults(state: CaseState, stages: ReadonlySet<Stage>): readonly (Fault | `unfired ${Stage}`)[] {
    const faults = new Set<Fault | `unfired ${Stage}`>(state.faults);
    for (const conversation of state.conversations) {
        const deliveries = state.delivered.filter((delivery) => delivery.orderingKey === conversation.orderingKey);
        if (deliveries.at(-1)?.seq !== conversation.lastSeq) {
            faults.add('stop');
        }
        for (const fault of [...toDeliveryFaults(conversation, deliveries), ...toToldFaults(conversation, deliveries, state)]) {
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

function toDeliveryFaults(conversation: Conversation, deliveries: readonly Delivery[]): readonly Fault[] {
    const faults: Fault[] = [];
    const pages = new Set(deliveries.map((delivery) => delivery.page));
    if ([...pages].some((page) => isOutOfOrder(deliveries.filter((delivery) => delivery.page === page)))) {
        faults.push('order');
    }
    for (const [index, life] of conversation.lives.entries()) {
        const seqs = deliveries.filter((delivery) => delivery.life === index).map((delivery) => delivery.seq);
        const { position } = life;
        if (seqs.some((seq) => count(seqs, seq) > 1 + count(conversation.refusedCompletions, seq))) {
            faults.push('twice');
        }
        if (life.arrivedAtMs.size > 0 && (position === undefined || position < Math.max(0, ...seqs))) {
            faults.push('position-unread');
        }
    }
    return faults;
}

function count(seqs: readonly number[], seq: number): number {
    return seqs.filter((each) => each === seq).length;
}

function isOutOfOrder(deliveries: readonly Delivery[]): boolean {
    return deliveries.some((delivery, index) => index > 0 && delivery.seq < deliveries[index - 1]!.seq);
}

/**
 * A sequence is delivered or told once in a store life: a page that reloads with fresh stores is a new app, which knows
 * nothing the page before it was told, as `twice` counts deliveries.
 */
function toToldFaults(
    conversation: Conversation,
    deliveries: readonly Delivery[],
    state: Pick<CaseState, 'trackWrites'>
): readonly Fault[] {
    const faults: Fault[] = [];
    const delivered = new Set(deliveries.map((delivery) => delivery.seq));
    const skips = conversation.told.filter((event) => event.reason !== 'started-here');
    const isDeliveredInLife = (event: ToldEvent) => deliveries.some((delivery) => delivery.life === event.life && delivery.seq === event.seq);
    const isTellable = (event: ToldEvent) =>
        conversation.refusedCompletions.includes(event.seq) || (conversation.unfinishedAtDelivery.has(event.seq) && event.reason === 'delivery-unfinished');
    if (skips.some((event) => isDeliveredInLife(event) && !isTellable(event))) {
        faults.push('delivered-and-told');
    }
    if ([...conversation.unfinishedAtDelivery].some((seq) => !skips.some((event) => event.seq === seq))) {
        faults.push('unfinished-untold');
    }
    const isToldBefore = (event: ToldEvent, index: number) =>
        skips.slice(0, index).some((other) =>
            other.seq === event.seq && other.life === event.life &&
            !isRetoldPastALapsedClaim(conversation.trackKey, { first: other, second: event }, state.trackWrites)
        );
    if (skips.some(isToldBefore)) {
        faults.push('told-twice');
    }
    const told = new Set(skips.map((event) => event.seq));
    for (const [index, life] of conversation.lives.entries()) {
        const lifeTold = conversation.told.filter((event) => event.life === index);
        const startSeq = toStartSeq(conversation, life, { deliveries: deliveries.filter((delivery) => delivery.life === index), told: lifeTold });
        faults.push(...toStartFaults(lifeTold, startSeq));
        if (isStartedAboveAWaitedCopy(conversation, life, startSeq)) {
            faults.push('started-too-early');
        }
        for (let seq = startSeq ?? Infinity; seq <= (life.passedThrough ?? 0); seq += 1) {
            if (delivered.has(seq) || told.has(seq) || conversation.forOthers.has(seq)) {
                continue;
            }
            faults.push(conversation.refusedAtDelivery.has(seq) ? 'refused-untold' : 'passed-untold');
        }
    }
    return faults;
}

/**
 * The stated limit of a telling claim (docs/rallar-alm-limits.md): a tab holds its claim on a notice only while the
 * store accepts its writes, so a tab whose every write on the track is refused for the claim's length lets another tab
 * tell the notice again. A notice told twice is so excused only where another tab told it the second time, the tab that
 * told it first had no removal of it accepted in between, and that tab had no write on the track accepted for the
 * claim's length somewhere between the two tellings.
 */
function isRetoldPastALapsedClaim(
    trackKey: string,
    told: Readonly<{ first: ToldEvent; second: ToldEvent; }>,
    trackWrites: CaseState['trackWrites']
): boolean {
    const { first, second } = told;
    const writes = (trackWrites.get(first.teller) ?? []).filter((write) => write.trackKey === trackKey && first.atMs < write.atMs && write.atMs < second.atMs);
    const removed = writes.some((write) => write.completedThrough !== null && write.completedThrough >= first.seq);
    const times = [first.atMs, ...writes.map((write) => write.atMs), second.atMs];
    return second.teller !== first.teller && !removed &&
        times.some((atMs, index) => index > 0 && atMs - times[index - 1]! >= AL_SESSION_TELLING_LEASE_MS);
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

/**
 * Whether a copy below the start reached the life's store within the ordinary wait after its first copy did, and was
 * not replaced by a later latest-wins copy. A first copy that allows no repair, or is latest-wins, starts the life at
 * once (amendment 6 to the slice 2 design), so then only copies from it upward count: the start may pass below it,
 * never above it.
 */
function isStartedAboveAWaitedCopy(conversation: Conversation, life: StoreLife, startSeq: number | undefined): boolean {
    const [firstSeq, firstAtMs] = [...life.arrivedAtMs][0] ?? [0, 0];
    const startsAtOnce = conversation.withoutRepair.has(firstSeq) || conversation.replaceable.has(firstSeq);
    const lowestSeq = startsAtOnce ? firstSeq : 0;
    const isReplaced = (seq: number) =>
        conversation.replaceable.has(seq) && [...life.arrivedAtMs.keys()].some((later) => later > seq && conversation.replaceable.has(later));
    return [...life.arrivedAtMs].some(([seq, atMs]) => lowestSeq <= seq && seq < (startSeq ?? 0) && !isReplaced(seq) && atMs - firstAtMs < GIVE_UP_FLOOR_MS);
}

/**
 * As ruled on 2026-12-17 (plan section 2, "Starts here"): a start above 1 is told once, through the sequence before
 * it, whether a record said the ones below went to others or not; no start is told at 1 or before any; and nothing
 * below the start is given up.
 */
function toStartFaults(told: readonly ToldEvent[], startSeq: number | undefined): readonly Fault[] {
    const faults: Fault[] = [];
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
