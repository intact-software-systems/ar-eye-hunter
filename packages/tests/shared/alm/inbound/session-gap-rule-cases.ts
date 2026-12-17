import { vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALPeerControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey, type ALSeqRange } from '@shared/al-contracts/al-runtime.ts';
import type { ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime, ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { decodeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { DEFAULT_RESOURCE_INBOX_RETRY_POLICY } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';

import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../inbound-runtime-test-fixture.ts';
import { session, withoutRepair } from './held-track-steps.ts';

/** How one random case of a session's ordered conversation is staged. */
export interface SessionGapRuleCase {
    readonly seed: number;
    readonly storage: InboundTestStorage;
    /** `lanes`: a ws and an rtc lane of one page on one store, with different stretch; `pages`: two pages, one database. */
    readonly receivers: 'one' | 'lanes' | 'pages';
    readonly forOthers: number;
    readonly withoutRepair: number;
}

/** Each break of the rule, and of the outcome it promises, that one case showed. */
export interface SessionGapRuleFaults {
    readonly faults: readonly string[];
}

const START_MS = Date.UTC(2026, 11, 16, 12);
const STEP_MS = 250;
/** The product's track lifetime; a quarter of the cases draw a short one instead. */
const TRACK_TTL_MS = 3_600_000;
const GIVE_UP_FLOOR_MS = 7_000;
const RTC_SOURCE: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: 'sender' };

function createRandom(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state + 0x6D2B79F5) | 0;
        let value = Math.imul(state ^ (state >>> 15), 1 | state);
        value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
}

interface Arrival {
    readonly atMs: number;
    readonly seq: number;
    /**
     * The highest sequence the copy may find missing: the prior its record names, every one below it without a record.
     */
    readonly foundThrough: number;
    readonly copy: () => ALMessage;
}

interface Staging {
    readonly arrivals: readonly Arrival[];
    readonly lastSeq: number;
    readonly ownLastSeq: number;
    /** The sequences the sender sent only to others. */
    readonly forOthers: ReadonlySet<number>;
    readonly withoutRepairOnly: boolean;
    readonly quietFromMs: number | undefined;
    readonly quietMs: number;
    readonly reloadAtMs: number | undefined;
    readonly sleepAtMs: number | undefined;
    readonly refusesCommits: boolean;
    readonly endMs: number;
    readonly trackTtlMs: number;
    /** After the schedule: the application away while the sender sends on, or the sender out of sync with the room. */
    readonly away: Away | undefined;
}

/**
 * A long absence after the schedule, with a gap open from its start. `listener`: no one listens, past a short track's
 * lifetime, while the sender sends one copy in order every 10 s, which keeps the track alive past its timer's row.
 * `sender`: the page refuses the sender's copies as not yet in sync, as when its session left presence while the
 * roster did not move, for longer than the queue's retries last.
 */
interface Away {
    readonly kind: 'listener' | 'sender';
    readonly ms: number;
}

const AWAY_STEP_MS: Readonly<Record<Away['kind'], number>> = { listener: 2_000, sender: 5_000 };
const AWAY_SEND_EVERY_MS = 10_000;

/**
 * The sender's copies to this page: some lost, late, repeated, short-lived, latest-wins, without repair or record; and
 * the track's lifetime and a long absence after them, drawn from their own sequence so the copies stay as they were.
 */
function stageArrivals(input: SessionGapRuleCase, random: () => number): Staging {
    const burst = random() < 0.3 ? { from: 2 + Math.floor(random() * 10), length: 10 + Math.floor(random() * 51) } : undefined;
    // A short conversation of short-lived copies whose first copy comes late leaves a page at its track's start whose
    // held copies all expired, as a page sent only a few sequences is.
    const short = burst === undefined && random() < 0.25;
    const lastSeq = burst !== undefined ? burst.from + burst.length + 6 : short ? 3 + Math.floor(random() * 4) : 24;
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
        const sentAtMs = seq * 150;
        if (inBurst) {
            if ((seq - burst.from) % 2 === 1) {
                arrivals.push({ atMs: sentAtMs + 500, seq, foundThrough, copy });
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
        arrivals.push({ atMs, seq, foundThrough, copy });
        if (random() < 0.1) {
            arrivals.push({ atMs: atMs + Math.floor(random() * 3_000), seq, foundThrough, copy });
        }
    }
    const scheduleMs = lastSeq * 150 + 12_000;
    const quietFromMs = random() < 0.3 ? Math.floor(random() * scheduleMs) : undefined;
    const quietMs = 5_000 + Math.floor(random() * 55_000);
    const reloadAtMs = random() < 0.2 ? Math.floor(random() * scheduleMs) : undefined;
    const sleepAtMs = random() < 0.15 ? Math.floor(random() * scheduleMs) : undefined;
    const later = createRandom(input.seed + 7_919);
    const trackTtlMs = later() < 0.4 ? 20_000 + Math.floor(later() * 40_000) : TRACK_TTL_MS;
    const awayDraw = later();
    const awayKind: Away['kind'] | undefined = awayDraw < 0.35 || (awayDraw < 0.7 && trackTtlMs < TRACK_TTL_MS)
        ? 'listener'
        : awayDraw < 0.7
        ? 'sender'
        : undefined;
    const away: Away | undefined = awayKind === 'listener'
        ? { kind: awayKind, ms: Math.min(1.5 * trackTtlMs, 30_000) + Math.floor(later() * 120_000) }
        : awayKind === 'sender'
        ? { kind: awayKind, ms: 320_000 + Math.floor(later() * 130_000) }
        : undefined;
    return {
        arrivals: arrivals.sort((left, right) => left.atMs - right.atMs),
        lastSeq,
        ownLastSeq: priorSeq,
        forOthers,
        withoutRepairOnly: input.withoutRepair === 1,
        quietFromMs,
        quietMs,
        reloadAtMs,
        // A sleep past a short track's lifetime ends the track, which copies made when they arrive would outlive.
        sleepAtMs: trackTtlMs === TRACK_TTL_MS ? sleepAtMs : undefined,
        refusesCommits: random() < 0.3,
        endMs: scheduleMs,
        trackTtlMs,
        away
    };
}

/** Refuses three in ten commits as a conflict, as a write another page's commit raced would be refused. */
function withRefusedCommits(
    stores: ALInboundRuntimeStores,
    random: () => number,
    refusedCompletions: Set<number>
): ALInboundRuntimeStores {
    const store = stores.admissionStore;
    const admissionStore = new Proxy(store, {
        get(target, property) {
            if (property === 'commitBundle') {
                return async (...args: Parameters<typeof store.commitBundle>) => random() < 0.3 ? 'conflict' : await target.commitBundle(...args);
            }
            if (property === 'commitDeliveryCompletion') {
                return async (completion: Parameters<typeof store.commitDeliveryCompletion>[0]) => {
                    if (random() < 0.3) {
                        refusedCompletions.add(completion.seq);
                        return 'conflict';
                    }
                    return await target.commitDeliveryCompletion(completion);
                };
            }
            const member = target[property as keyof ALInboundAdmissionStore];
            return typeof member === 'function' ? member.bind(target) : member;
        }
    });
    return { ...stores, admissionStore };
}

/** One lane of a page: its carrier, its stores and the draw that sets its stretch. */
interface Lane {
    readonly carrier: 'ws' | 'rtc';
    readonly stores: ALInboundRuntimeStores;
    readonly stretchDraw: number;
}

interface Receiver extends Lane {
    fixture: InboundTestRuntime;
}

interface CaseState {
    readonly delivered: number[][];
    resyncs: number;
    /** Each sequence the track neither passed nor holds below its top held copy, by when it first was. */
    readonly openedAtMs: Map<number, number>;
    /** Each sequence a page told skipped. */
    readonly told: Set<number>;
    /** The highest sequence a copy admitted so far may have found missing, 0 before one. */
    foundThrough: number;
    /** Whether any copy's admission committed yet. */
    admitted: boolean;
    /**
     * The sequence the lane reported the track entered at by admitting it as the track's first copy, a copy that owed no
     * start; sequences below it are not told (D1109), also where an earlier copy arrived but could not be saved first.
     */
    entrySeq: number | undefined;
    readonly faults: Set<string>;
    readonly refusedCompletions: Set<number>;
    listening: boolean;
    /** Whether the page refuses the sender's copies as not yet in sync with the room. */
    notInSync: boolean;
    /** The sequence the sender sent last, and the last of them sent to this page. */
    lastSeq: number;
    ownLastSeq: number;
}

/** Runs one case: steps of 250 ms, the rule read from the stored rows after each, then an in-order tail. */
export async function runSessionGapRuleCase(input: SessionGapRuleCase): Promise<SessionGapRuleFaults> {
    const random = createRandom(input.seed);
    vi.setSystemTime(START_MS);
    const staging = stageArrivals(input, random);
    const name = `gap-rule-${input.storage}-${input.receivers}-${input.seed}`;
    const state: CaseState = {
        delivered: [[]],
        resyncs: 0,
        openedAtMs: new Map(),
        told: new Set(),
        foundThrough: 0,
        admitted: false,
        entrySeq: undefined,
        faults: new Set(),
        refusedCompletions: new Set(),
        listening: true,
        notInSync: false,
        lastSeq: staging.lastSeq,
        ownLastSeq: staging.ownLastSeq
    };
    const baseStores = createInboundTestStores({
        namespace: name,
        storage: input.storage,
        observer: createPassThroughIndexedDbOperationObserver(),
        dbName: name,
        orderingTrackTtlMs: staging.trackTtlMs
    });
    const toStores = (stores: ALInboundRuntimeStores): ALInboundRuntimeStores =>
        staging.refusesCommits ? withRefusedCommits(stores, random, state.refusedCompletions) : stores;
    const secondStores = input.receivers === 'pages'
        ? createInboundTestStores({
            namespace: name,
            storage: input.storage,
            observer: createPassThroughIndexedDbOperationObserver(),
            dbName: name,
            orderingTrackTtlMs: staging.trackTtlMs
        })
        : baseStores;
    const lanes: Lane[] = [{ carrier: 'ws', stores: toStores(baseStores), stretchDraw: 0 }];
    if (input.receivers !== 'one') {
        lanes.push({ carrier: 'rtc', stores: toStores(secondStores), stretchDraw: 0.999 });
    }
    const receivers: Receiver[] = lanes.map((lane) => ({ ...lane, fixture: createReceiver(lane, name, state) }));
    const trackKey = toALOrderingTrackKey(session({ seq: 1, priorSeq: 0 }))!;
    let next = 0;
    let requestsSeen = 0;
    let sleptMs = 0;
    for (let atMs = 0; atMs <= staging.endMs; atMs += STEP_MS) {
        if (staging.sleepAtMs !== undefined && atMs === Math.floor(staging.sleepAtMs / STEP_MS) * STEP_MS) {
            sleptMs = 600_000;
        }
        vi.setSystemTime(START_MS + atMs + sleptMs);
        if (staging.reloadAtMs !== undefined && atMs === Math.floor(staging.reloadAtMs / STEP_MS) * STEP_MS) {
            await receivers[0]!.fixture.runtime.dispose();
            state.delivered.push([]);
            receivers[0]!.fixture = createReceiver(receivers[0]!, name, state);
        }
        state.listening = staging.quietFromMs === undefined || atMs < staging.quietFromMs ||
            atMs >= staging.quietFromMs + staging.quietMs;
        while (next < staging.arrivals.length && staging.arrivals[next]!.atMs <= atMs) {
            const arrival = staging.arrivals[next]!;
            next += 1;
            const receiver = receivers[Math.floor(random() * receivers.length)]!;
            state.foundThrough = Math.max(state.foundThrough, arrival.foundThrough);
            await receiver.fixture.runtime.admitIncomingMessage(
                arrival.copy(),
                receiver.carrier === 'ws' ? INBOUND_TEST_SOURCE : RTC_SOURCE
            );
        }
        await settle(receivers);
        await checkRule(baseStores, trackKey, state, staging.trackTtlMs);
        requestsSeen = checkRequests(receivers, staging, state, requestsSeen, await readPosition(baseStores, trackKey));
    }
    const check = async () => await checkRule(baseStores, trackKey, state, staging.trackTtlMs);
    if (staging.away !== undefined) {
        await runAway(receivers, staging.away, state, check);
    }
    state.listening = true;
    await runTail(receivers, state, check);
    return { faults: toOutcomeFaults(staging, state, await readPosition(baseStores, trackKey)) };
}

function createReceiver(receiver: Lane, name: string, state: CaseState): InboundTestRuntime {
    const delivered = state.delivered.at(-1)!;
    return createInboundTestRuntime({
        carrier: receiver.carrier,
        orderingObserver: 'addressed',
        stores: receiver.stores,
        random: () => receiver.stretchDraw,
        effectWorkerId: `${name}-${receiver.carrier}-${state.delivered.length}`,
        canDispatchMessage: () => state.listening,
        plan: (plan) => state.notInSync ? { ...plan, dropReason: 'not yet in sync', dropReasonCode: 'not-yet-in-sync' } : plan,
        gateDispatch: async (msg) => {
            delivered.push(msg.ordering!.seq!);
        },
        onResyncRequired: () => {
            state.resyncs += 1;
        },
        onDiagnostic: (event) => {
            if (event.kind === 'ordering-position' && event.status === 'entered' && !state.admitted) {
                state.entrySeq ??= event.seq;
            }
            if (event.kind === 'admission-outcome' && event.outcome === 'committed') {
                state.admitted = true;
            }
            if (event.kind !== 'ordering-skip') {
                return;
            }
            for (let seq = event.fromSeq; seq <= event.throughSeq; seq += 1) {
                state.told.add(seq);
                const openedAtMs = state.openedAtMs.get(seq);
                if (event.reason === 'gave-up' && (openedAtMs === undefined || Date.now() - openedAtMs < GIVE_UP_FLOOR_MS)) {
                    state.faults.add('given-up-early');
                }
            }
        }
    });
}

/** Runs every receiver's lanes until no row is claimed or due now, twice in a row. */
async function settle(receivers: readonly Receiver[]): Promise<void> {
    let quietRounds = 0;
    for (let round = 0; round < 80 && quietRounds < 2; round += 1) {
        await Promise.all(receivers.map(async (receiver) => await receiver.fixture.queueEngine.runOnce()));
        await new Promise((resolve) => setTimeout(resolve, 0));
        quietRounds = await isWorkDue(receivers[0]!.stores) ? 0 : quietRounds + 1;
    }
}

async function isWorkDue(stores: ALInboundRuntimeStores): Promise<boolean> {
    for (const key of await stores.workQueue.getAllKeys()) {
        const entry = await stores.workQueue.getItem(key);
        if (entry === undefined || entry === null || entry.audit.expiryTs.epochMilliseconds <= Date.now()) {
            continue;
        }
        const pending = entry.status === EntityStatus.NEW || entry.status === EntityStatus.RETRY;
        if (
            entry.status === EntityStatus.RESERVED ||
            (pending && (entry.dequeueAudit.nextTs?.epochMilliseconds ?? 0) <= Date.now())
        ) {
            return true;
        }
    }
    return false;
}

async function readPosition(stores: ALInboundRuntimeStores, trackKey: string): Promise<number> {
    return (await stores.admissionStore.readOrderingSnapshot(trackKey, Date.now()))?.lastContiguousSeq ?? 0;
}

interface TimerRow {
    readonly from: number;
    readonly to: number;
    readonly runnable: boolean;
    readonly livesForTrack: (openedAtMs: number) => boolean;
}

/**
 * The rule, from the stored rows (D1109): after every step, each sequence of a live track that the track has neither
 * passed nor holds, below its top held copy, lies in the range of exactly one unfinished timer, and that timer can still
 * run: attempts left, and alive at least a track's lifetime from when the sequence opened.
 */
async function checkRule(
    stores: ALInboundRuntimeStores,
    trackKey: string,
    state: CaseState,
    trackTtlMs: number
): Promise<void> {
    const nowMs = Date.now();
    const position = await stores.admissionStore.readOrderingSnapshot(trackKey, nowMs);
    const open = position === undefined || position.bufferedSeqs.length === 0 ? [] : Array.from(
        { length: Math.max(...position.bufferedSeqs) - position.lastContiguousSeq - 1 },
        (_, offset) => position.lastContiguousSeq + 1 + offset
    ).filter((seq) => !position.bufferedSeqs.includes(seq));
    for (const seq of [...state.openedAtMs.keys()].filter((seq) => !open.includes(seq))) {
        state.openedAtMs.delete(seq);
    }
    for (const seq of open.filter((seq) => !state.openedAtMs.has(seq))) {
        state.openedAtMs.set(seq, nowMs);
    }
    if (open.length === 0) {
        return;
    }
    const timers = await readTimerRows(stores, trackKey, nowMs, trackTtlMs);
    for (const seq of open) {
        const own = timers.filter((timer) => timer.from <= seq && timer.to >= seq);
        if (own.length === 0) {
            state.faults.add('no-timer');
        }
        if (own.length > 1) {
            state.faults.add('two-timers');
        }
        if (own.length === 1 && !(own[0]!.runnable && own[0]!.livesForTrack(state.openedAtMs.get(seq)!))) {
            state.faults.add('timer-cannot-run');
        }
    }
}

async function readTimerRows(
    stores: ALInboundRuntimeStores,
    trackKey: string,
    nowMs: number,
    trackTtlMs: number
): Promise<TimerRow[]> {
    const rows: TimerRow[] = [];
    for (const key of await stores.workQueue.getAllKeys()) {
        const entry = await stores.workQueue.getItem(key);
        if (
            entry === undefined || entry === null ||
            (entry.status !== EntityStatus.NEW && entry.status !== EntityStatus.RETRY && entry.status !== EntityStatus.RESERVED) ||
            entry.audit.expiryTs.epochMilliseconds <= nowMs
        ) {
            continue;
        }
        const payload = decodeALInboundWorkEntry(entry, stores.admissionStore.namespace).payload;
        if (payload.kind !== 'renew-gap' || payload.trackKey !== trackKey) {
            continue;
        }
        const expireAtMs = entry.audit.expiryTs.epochMilliseconds;
        const dueAtMs = entry.dequeueAudit.nextTs?.epochMilliseconds ?? nowMs;
        rows.push({
            from: payload.range.from,
            to: payload.range.to,
            runnable: entry.dequeueAudit.attempts < DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts &&
                expireAtMs > Math.max(nowMs, dueAtMs),
            livesForTrack: (openedAtMs) => expireAtMs >= openedAtMs + trackTtlMs
        });
    }
    return rows;
}

/**
 * In a conversation without repair, a gap request is sent only at the track's start with no live copy held (D1109); and
 * a request names no sequence no arrival found missing: one the sender sent only to others, above the prior of every
 * recorded copy and at or above every copy without a record.
 */
function checkRequests(
    receivers: readonly Receiver[],
    staging: Staging,
    state: CaseState,
    seen: number,
    position: number
): number {
    const requests = receivers.flatMap((receiver) => readRequestRanges(receiver.fixture));
    const unseen = requests.slice(seen);
    if (staging.withoutRepairOnly && unseen.some((ranges) => ranges[0]?.from !== 1 || position !== 0)) {
        state.faults.add('asked-without-repair');
    }
    const named = unseen.flat().flatMap((range) => Array.from({ length: range.to - range.from + 1 }, (_, offset) => range.from + offset));
    if (named.some((seq) => staging.forOthers.has(seq) && seq > state.foundThrough)) {
        state.faults.add('asked-for-others');
    }
    return requests.length;
}

function readRequestRanges(fixture: InboundTestRuntime): (readonly ALSeqRange[])[] {
    return fixture.controlSends.flat().flatMap((msg) => {
        const control = decodeALPeerControlMessage(msg).right;
        const asks = (control?.type === 'nack' && control.payload.reason === 'gap') ||
            (control?.type === 'repair' && control.payload.reason === 'missing-seq');
        return asks ? [control.payload.missingRanges ?? []] : [];
    });
}

/**
 * The absence after the schedule, in steps of a few seconds, the rule read after each. It opens with a copy after one
 * the page never receives, so a gap's last timer comes due during it and cannot end it; then the sender's copies in
 * order every 10 s while the application is away, none while the page refuses them as not in sync.
 */
async function runAway(
    receivers: readonly Receiver[],
    away: Away,
    state: CaseState,
    check: () => Promise<void>
): Promise<void> {
    state.listening = away.kind !== 'listener';
    if (away.kind === 'listener') {
        // Two gaps, 3 s apart, each followed by a copy that expires before its give-up: the second gap's end waits
        // for the first one's expired copy to be stepped over at its delivery, which no one takes.
        await admitInOrder(receivers, state, { lost: 1, ttlMs: 2_000 });
        await settle(receivers);
        await check();
        vi.setSystemTime(Date.now() + 3_000);
        await admitInOrder(receivers, state, { lost: 1, ttlMs: 2_000 });
    }
    else {
        await admitInOrder(receivers, state, { lost: 1, ttlMs: 900_000 });
    }
    await settle(receivers);
    await check();
    state.notInSync = away.kind === 'sender';
    const stepMs = AWAY_STEP_MS[away.kind];
    for (let awayMs = stepMs; awayMs <= away.ms; awayMs += stepMs) {
        vi.setSystemTime(Date.now() + stepMs);
        if (away.kind === 'listener' && awayMs % AWAY_SEND_EVERY_MS < stepMs) {
            await admitInOrder(receivers, state, { lost: 0, ttlMs: 900_000 });
        }
        await settle(receivers);
        await check();
    }
    state.notInSync = false;
}

/** The sender's next copy to this page, with repair and a record, after `lost` copies the page never receives. */
async function admitInOrder(
    receivers: readonly Receiver[],
    state: CaseState,
    sent: { readonly lost: number; readonly ttlMs?: number; } = { lost: 0 }
): Promise<void> {
    const seq = state.lastSeq + 1 + sent.lost;
    await receivers[0]!.fixture.runtime.admitIncomingMessage(
        session({ seq, priorSeq: sent.lost > 0 ? seq - 1 : state.ownLastSeq, ttlMs: sent.ttlMs }),
        INBOUND_TEST_SOURCE
    );
    state.lastSeq = seq;
    state.ownLastSeq = seq;
}

/** Two copies in order after the last one, and 15 s of lane runs after each. */
async function runTail(receivers: readonly Receiver[], state: CaseState, check: () => Promise<void>): Promise<void> {
    for (let copy = 0; copy < 2; copy += 1) {
        await admitInOrder(receivers, state);
        await check();
        for (let second = 0; second < 15; second += 1) {
            vi.setSystemTime(Date.now() + 1_000);
            await settle(receivers);
            await check();
        }
    }
}

/**
 * What the case promised: the last copy delivered, nothing out of order on a page, nothing twice but where a refused
 * completion commit repeats it, no resync, no sequence given up before 7 s after it opened; every sequence of its own
 * that the page passed, from the track's entry on, delivered or told skipped, whatever the reason it was skipped; and
 * none delivered and told, but after a reload, which tells what the page delivered before.
 */
function toOutcomeFaults(staging: Staging, state: CaseState, position: number): readonly string[] {
    const faults = new Set(state.faults);
    const all = state.delivered.flat();
    if (all.at(-1) !== state.lastSeq) {
        faults.add('stop');
    }
    if (state.delivered.some((page) => page.some((seq, index) => index > 0 && seq < page[index - 1]!))) {
        faults.add('order');
    }
    const counts = new Map<number, number>();
    for (const seq of all) {
        counts.set(seq, (counts.get(seq) ?? 0) + 1);
    }
    if ([...counts].some(([seq, count]) => count > 1 && !state.refusedCompletions.has(seq))) {
        faults.add('twice');
    }
    if (state.resyncs > 0) {
        faults.add('resync');
    }
    const delivered = new Set(all);
    for (let seq = Math.max(1, state.entrySeq ?? 1); seq <= position; seq += 1) {
        if (!delivered.has(seq) && !state.told.has(seq) && !staging.forOthers.has(seq)) {
            faults.add('passed-untold');
        }
    }
    if (staging.reloadAtMs === undefined && [...delivered].some((seq) => state.told.has(seq))) {
        faults.add('delivered-and-told');
    }
    return [...faults].sort();
}
