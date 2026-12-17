import { Temporal } from '@js-temporal/polyfill';
import { vi } from 'vitest';

import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime, ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    type InboundTestRuntime
} from '../inbound-runtime-test-fixture.ts';
import { session } from './session-copies.ts';
import {
    createRandom,
    stageSessionGapRuleCase,
    type Away,
    type SessionGapRuleCase,
    type Staging,
    type WakeUpsLost
} from './session-gap-rule-staging.ts';
import { toToldSkipListener, type ToldSkip } from './told-skip-port.ts';

/** Each break of the promises of an ordered conversation that one case showed. */
export interface SessionGapRuleFaults {
    readonly faults: readonly string[];
}

const START_MS = Date.UTC(2026, 11, 16, 12);
const STEP_MS = 250;
/** No gap is skipped as unanswered before this long after it opened. */
const GIVE_UP_FLOOR_MS = 7_000;
/** The longest a gap may stay open while the page runs, the app listens and the sender may be heard (ruled). */
const GAP_END_LIMIT_MS = 10_500;
const FAILED_RUNS = 20;
const RTC_SOURCE: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: 'sender' };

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
    /** Each sequence the stored position neither passed nor holds below its top held copy, by when it first was. */
    readonly openedAtMs: Map<number, number>;
    /** How long each such sequence has waited while the page ran, the app listened and the sender could be heard. */
    readonly waitedMs: Map<number, number>;
    lastCheckAtMs: number;
    /** The clock moved since the last check while no page ran. */
    pausedMs: number;
    /** How often a page told each sequence skipped. */
    readonly told: Map<number, number>;
    /** The first sequence the page could know of: above the position the track was first stored at. */
    knownFromSeq: number | undefined;
    readonly arrivedAtMs: Map<number, number>;
    readonly ttlMsBySeq: Map<number, number>;
    readonly replaceable: Set<number>;
    /** The highest sequence a copy admitted so far may have found missing, 0 before one. */
    foundThrough: number;
    readonly faults: Set<string>;
    readonly refusedCompletions: Set<number>;
    listening: boolean;
    /** Whether the page refuses the sender's copies as not yet in sync with the room. */
    notInSync: boolean;
    /** Whether every call to the page's store fails, and how many have. */
    storeFails: boolean;
    failedRuns: number;
    /** The sequence the sender sent last, and the last of them sent to this page. */
    lastSeq: number;
    ownLastSeq: number;
}

interface CaseRun {
    readonly name: string;
    readonly staging: Staging;
    readonly state: CaseState;
    readonly receivers: Receiver[];
    readonly baseStores: ALInboundRuntimeStores;
    readonly trackKey: string;
}

/**
 * Runs one case: steps of 250 ms, the open gaps read from the stored position after each, the disturbance after them,
 * then an in-order tail.
 */
export async function runSessionGapRuleCase(input: SessionGapRuleCase): Promise<SessionGapRuleFaults> {
    const random = createRandom(input.seed);
    vi.setSystemTime(START_MS);
    const staging = stageSessionGapRuleCase(input, random);
    const run = createCaseRun(input, staging, random);
    await runSchedule(run, random);
    if (staging.away !== undefined) {
        await runAway(run, staging.away);
    }
    run.state.listening = true;
    await runTail(run);
    return { faults: toOutcomeFaults(staging, run.state, await readPosition(run.baseStores, run.trackKey)) };
}

function createCaseRun(input: SessionGapRuleCase, staging: Staging, random: () => number): CaseRun {
    const name = `gap-rule-${input.storage}-${input.receivers}-${input.seed}`;
    const state = createCaseState(staging);
    const toStores = (): ALInboundRuntimeStores =>
        createInboundTestStores({
            namespace: name,
            storage: input.storage,
            observer: createPassThroughIndexedDbOperationObserver(),
            dbName: name,
            orderingTrackTtlMs: staging.trackTtlMs
        });
    const baseStores = toStores();
    const secondStores = input.receivers === 'pages' ? toStores() : baseStores;
    const lanes: Lane[] = [{ carrier: 'ws', stores: withStoreFaults(baseStores, staging, random, state), stretchDraw: 0 }];
    if (input.receivers !== 'one') {
        lanes.push({ carrier: 'rtc', stores: withStoreFaults(secondStores, staging, random, state), stretchDraw: 0.999 });
    }
    const receivers = lanes.map((lane) => ({ ...lane, fixture: createReceiver(lane, name, state) }));
    return { name, staging, state, receivers, baseStores, trackKey: toALOrderingTrackKey(session({ seq: 1, priorSeq: 0 }))! };
}

function createCaseState(staging: Staging): CaseState {
    return {
        delivered: [[]],
        resyncs: 0,
        openedAtMs: new Map(),
        waitedMs: new Map(),
        lastCheckAtMs: START_MS,
        pausedMs: 0,
        told: new Map(),
        knownFromSeq: undefined,
        arrivedAtMs: new Map(),
        ttlMsBySeq: new Map(staging.arrivals.map((arrival) => [arrival.seq, arrival.ttlMs])),
        replaceable: new Set(staging.arrivals.filter((arrival) => arrival.replaceable).map((arrival) => arrival.seq)),
        foundThrough: 0,
        faults: new Set(),
        refusedCompletions: new Set(),
        listening: true,
        notInSync: false,
        storeFails: false,
        failedRuns: 0,
        lastSeq: staging.lastSeq,
        ownLastSeq: staging.ownLastSeq
    };
}

/**
 * Refuses three in ten commits as a conflict, as a write another page's commit raced would be refused, where the case
 * stages it; and fails every call while the store fails, as each call reaches the store.
 */
function withStoreFaults(
    stores: ALInboundRuntimeStores,
    staging: Staging,
    random: () => number,
    state: CaseState
): ALInboundRuntimeStores {
    const store = stores.admissionStore;
    const refusing = staging.refusesCommits ? toRefusingCommits(store, random, state) : undefined;
    const admissionStore = new Proxy(store, {
        get(target, property) {
            const member = target[property as keyof ALInboundAdmissionStore];
            if (typeof member !== 'function') {
                return member;
            }
            if (state.storeFails) {
                state.failedRuns += 1;
                throw new Error('The page store failed');
            }
            if (refusing !== undefined && (property === 'commitBundle' || property === 'commitDeliveryCompletion')) {
                return refusing[property];
            }
            return member.bind(target);
        }
    });
    return { ...stores, admissionStore };
}

function toRefusingCommits(
    store: ALInboundAdmissionStore,
    random: () => number,
    state: CaseState
): Pick<ALInboundAdmissionStore, 'commitBundle' | 'commitDeliveryCompletion'> {
    return {
        commitBundle: async (...args) => random() < 0.3 ? 'conflict' : await store.commitBundle(...args),
        commitDeliveryCompletion: async (completion) => {
            if (random() < 0.3) {
                state.refusedCompletions.add(completion.seq);
                return 'conflict';
            }
            return await store.commitDeliveryCompletion(completion);
        }
    };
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
        ...toToldSkipListener((skip) => recordToldSkip(skip, state))
    });
}

/**
 * Counts each sequence told, and checks that its reason can be true: given up no earlier than 7 s after the gap opened,
 * expired only once its copy's lifetime passed, replaced only where a newer message could replace it.
 */
function recordToldSkip(skip: ToldSkip, state: CaseState): void {
    const nowMs = Date.now();
    for (let seq = skip.fromSeq; seq <= skip.throughSeq; seq += 1) {
        state.told.set(seq, (state.told.get(seq) ?? 0) + 1);
        const openedAtMs = state.openedAtMs.get(seq);
        if (skip.reason === 'gave-up' && (openedAtMs === undefined || nowMs - openedAtMs < GIVE_UP_FLOOR_MS)) {
            state.faults.add('given-up-early');
        }
        const arrivedAtMs = state.arrivedAtMs.get(seq);
        const live = arrivedAtMs !== undefined && nowMs < arrivedAtMs + state.ttlMsBySeq.get(seq)!;
        if (
            (skip.reason === 'held-message-expired' && live) ||
            (skip.reason === 'held-message-replaced' && !state.replaceable.has(seq))
        ) {
            state.faults.add('wrong-reason');
        }
    }
}

async function runSchedule(run: CaseRun, random: () => number): Promise<void> {
    const { staging, state, receivers } = run;
    let next = 0;
    let sleptMs = 0;
    for (let atMs = 0; atMs <= staging.endMs; atMs += STEP_MS) {
        if (isStepOf(staging.sleepAtMs, atMs)) {
            sleptMs += 600_000;
            state.pausedMs += 600_000;
        }
        if (staging.wakeUpsLost !== undefined && isStepOf(staging.wakeUpsLost.atMs, atMs)) {
            sleptMs += await loseWakeUps(run, staging.wakeUpsLost, START_MS + atMs + sleptMs);
        }
        vi.setSystemTime(START_MS + atMs + sleptMs);
        if (isStepOf(staging.reloadAtMs, atMs)) {
            await reloadFirstPage(run);
        }
        state.listening = staging.quietFromMs === undefined || atMs < staging.quietFromMs ||
            atMs >= staging.quietFromMs + staging.quietMs;
        while (next < staging.arrivals.length && staging.arrivals[next]!.atMs <= atMs) {
            const arrival = staging.arrivals[next]!;
            next += 1;
            const receiver = receivers[Math.floor(random() * receivers.length)]!;
            state.foundThrough = Math.max(state.foundThrough, arrival.foundThrough);
            if (!state.arrivedAtMs.has(arrival.seq)) {
                state.arrivedAtMs.set(arrival.seq, Date.now());
            }
            await receiver.fixture.runtime.admitIncomingMessage(
                arrival.copy(),
                receiver.carrier === 'ws' ? INBOUND_TEST_SOURCE : RTC_SOURCE
            );
        }
        await settleAndCheck(run);
    }
}

function isStepOf(atMs: number | undefined, stepMs: number): boolean {
    return atMs !== undefined && stepMs === Math.floor(atMs / STEP_MS) * STEP_MS;
}

async function reloadFirstPage(run: CaseRun): Promise<void> {
    const first = run.receivers[0]!;
    await first.fixture.runtime.dispose();
    run.state.delivered.push([]);
    first.fixture = createReceiver(first, run.name, run.state);
}

/**
 * Every row of the page's work that waits for a later time is removed or expired, while every page is closed or the
 * page sleeps for the staged time. Returns that time, which no page runs in.
 */
async function loseWakeUps(run: CaseRun, lost: WakeUpsLost, nowMs: number): Promise<number> {
    if (lost.page === 'closed') {
        await Promise.all(run.receivers.map(async (receiver) => await receiver.fixture.runtime.dispose()));
    }
    const workQueue = run.baseStores.workQueue;
    for (const key of await workQueue.getAllKeys()) {
        const entry = await workQueue.getItem(key);
        const waits = entry !== undefined && (entry.status === EntityStatus.NEW || entry.status === EntityStatus.RETRY) &&
            (entry.dequeueAudit.nextTs?.epochMilliseconds ?? 0) > nowMs;
        if (!waits) {
            continue;
        }
        if (lost.rows === 'removed') {
            await workQueue.removeItem(key);
        }
        else {
            const expiryTs = Temporal.Instant.fromEpochMilliseconds(nowMs);
            await workQueue.setItem(key, { ...entry, audit: { ...entry.audit, expiryTs } }, { expireAtTimestamp: nowMs });
        }
    }
    run.state.pausedMs += lost.forMs;
    if (lost.page === 'closed') {
        vi.setSystemTime(nowMs + lost.forMs);
        run.state.delivered.push([]);
        for (const receiver of run.receivers) {
            receiver.fixture = createReceiver(receiver, run.name, run.state);
        }
    }
    return lost.forMs;
}

/** Runs every receiver's lanes until no row is claimed or due now, twice in a row, then reads the open gaps. */
async function settleAndCheck(run: CaseRun): Promise<void> {
    let quietRounds = 0;
    for (let round = 0; round < 80 && quietRounds < 2; round += 1) {
        await Promise.all(run.receivers.map(async (receiver) => await receiver.fixture.queueEngine.runOnce()));
        await new Promise((resolve) => setTimeout(resolve, 0));
        quietRounds = await isWorkDue(run.baseStores) ? 0 : quietRounds + 1;
    }
    await checkGaps(run);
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

/**
 * The promise "never stuck", from the stored position: each sequence a live track has neither passed nor holds, below
 * its top held copy, is filled or skipped before it has waited 10.5 s while a page ran, the app listened and the sender
 * could be heard. Time no page ran in, as a sleep or a closed page, does not count; a late run does.
 */
async function checkGaps(run: CaseRun): Promise<void> {
    const { state } = run;
    const nowMs = Date.now();
    const waitedMs = state.listening && !state.notInSync && !state.storeFails
        ? Math.max(0, nowMs - state.lastCheckAtMs - state.pausedMs)
        : 0;
    state.lastCheckAtMs = nowMs;
    state.pausedMs = 0;
    const position = await run.baseStores.admissionStore.readOrderingSnapshot(run.trackKey, nowMs);
    if (position !== undefined) {
        state.knownFromSeq ??= position.lastContiguousSeq + 1;
    }
    const open = position === undefined || position.bufferedSeqs.length === 0 ? [] : Array.from(
        { length: Math.max(...position.bufferedSeqs) - position.lastContiguousSeq - 1 },
        (_, offset) => position.lastContiguousSeq + 1 + offset
    ).filter((seq) => !position.bufferedSeqs.includes(seq));
    for (const seq of [...state.openedAtMs.keys()].filter((seq) => !open.includes(seq))) {
        state.openedAtMs.delete(seq);
        state.waitedMs.delete(seq);
    }
    for (const seq of open) {
        if (!state.openedAtMs.has(seq)) {
            state.openedAtMs.set(seq, nowMs);
            state.waitedMs.set(seq, 0);
            continue;
        }
        const waited = state.waitedMs.get(seq)! + waitedMs;
        state.waitedMs.set(seq, waited);
        if (waited > GAP_END_LIMIT_MS) {
            state.faults.add('gap-not-ended');
        }
    }
}

const AWAY_STEP_MS: Readonly<Record<Away['kind'], number>> = { listener: 2_000, sender: 5_000, throttled: 60_000, failing: 5_000 };
const AWAY_SEND_EVERY_MS = 10_000;

/**
 * The disturbance after the schedule, in steps, the gaps read after each. It opens with a copy after one the page never
 * receives; a listener away sends one in order every 10 s; a page may reload during it.
 */
async function runAway(run: CaseRun, away: Away): Promise<void> {
    const { state } = run;
    state.listening = away.kind !== 'listener';
    if (away.kind === 'listener') {
        // Two gaps, 3 s apart, each followed by a copy that expires before its give-up: the second gap's end waits
        // for the first one's expired copy to be stepped over at its delivery, which no one takes.
        await admitInOrder(run, { lost: 1, ttlMs: 2_000 });
        await settleAndCheck(run);
        vi.setSystemTime(Date.now() + 3_000);
        await admitInOrder(run, { lost: 1, ttlMs: 2_000 });
    }
    else {
        await admitInOrder(run, { lost: 1, ttlMs: 900_000 });
    }
    await settleAndCheck(run);
    state.notInSync = away.kind === 'sender';
    state.storeFails = away.kind === 'failing';
    state.failedRuns = 0;
    const stepMs = AWAY_STEP_MS[away.kind];
    for (let awayMs = stepMs; awayMs <= away.ms && !(away.kind === 'failing' && state.failedRuns >= FAILED_RUNS); awayMs += stepMs) {
        vi.setSystemTime(Date.now() + stepMs);
        if (away.reloadAtMs !== undefined && awayMs - stepMs < away.reloadAtMs && away.reloadAtMs <= awayMs) {
            await reloadFirstPage(run);
        }
        if (away.kind === 'listener' && awayMs % AWAY_SEND_EVERY_MS < stepMs) {
            await admitInOrder(run, { lost: 0, ttlMs: 900_000 });
        }
        await settleAndCheck(run);
    }
    state.notInSync = false;
    state.storeFails = false;
}

/** The sender's next copy to this page, with repair and a record, after `lost` copies the page never receives. */
async function admitInOrder(run: CaseRun, sent: { readonly lost: number; readonly ttlMs?: number; } = { lost: 0 }): Promise<void> {
    const { state } = run;
    const seq = state.lastSeq + 1 + sent.lost;
    state.arrivedAtMs.set(seq, Date.now());
    state.ttlMsBySeq.set(seq, sent.ttlMs ?? 60_000);
    await run.receivers[0]!.fixture.runtime.admitIncomingMessage(
        session({ seq, priorSeq: sent.lost > 0 ? seq - 1 : state.ownLastSeq, ttlMs: sent.ttlMs }),
        INBOUND_TEST_SOURCE
    );
    state.lastSeq = seq;
    state.ownLastSeq = seq;
}

/** Two copies in order after the last one, the gaps read as each arrives, and 15 s of lane runs after each. */
async function runTail(run: CaseRun): Promise<void> {
    for (let copy = 0; copy < 2; copy += 1) {
        await admitInOrder(run);
        await checkGaps(run);
        for (let second = 0; second < 15; second += 1) {
            vi.setSystemTime(Date.now() + 1_000);
            await settleAndCheck(run);
        }
    }
}

/**
 * What the case promised: the last copy delivered, nothing out of order on a page, no resync; every sequence of its own
 * that the page passed, from the first it could know of, delivered or told skipped; none told twice; and none delivered
 * twice, or delivered and told, but where a refused completion commit left the store not knowing of its delivery.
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
    for (let seq = Math.max(1, state.knownFromSeq ?? 1); seq <= position; seq += 1) {
        if (!delivered.has(seq) && !state.told.has(seq) && !staging.forOthers.has(seq)) {
            faults.add('passed-untold');
        }
    }
    if ([...delivered].some((seq) => state.told.has(seq) && !state.refusedCompletions.has(seq))) {
        faults.add('delivered-and-told');
    }
    if ([...state.told.values()].some((count) => count > 1)) {
        faults.add('told-twice');
    }
    return [...faults].sort();
}
