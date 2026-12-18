import { Temporal } from '@js-temporal/polyfill';
import { vi } from 'vitest';

import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import { session } from './session-copies.ts';
import { checkStoredTold, createStoreLife, GAP_END_LIMIT_MS, toOutcomeFaults, type Conversation } from './session-gap-rule-checks.ts';
import {
    admitCopy,
    closePages,
    createCaseRun,
    HELD_KEY,
    look,
    openPages,
    readFinalPositions,
    REFUSED_KEY,
    RETENTION_ENDS_MS,
    settleAndLook,
    START_MS,
    toStores,
    UNFINISHED_KEY,
    type CaseRun
} from './session-gap-rule-page.ts';
import { stageSessionGapRuleCase, type Arrival, type Away, type SessionGapRuleCase } from './session-gap-rule-staging.ts';

const STEP_MS = 250;
const SLEEP_MS = 600_000;
const FAILED_RUNS = 20;

/**
 * Runs one case: steps of 250 ms through the sender's schedule, the gaps read from the stored positions after each, the
 * staged episodes and disturbance after it, then an in-order tail.
 */
export async function runSessionGapRuleCase(input: SessionGapRuleCase): Promise<{ readonly faults: readonly string[]; }> {
    vi.setSystemTime(START_MS);
    const staging = stageSessionGapRuleCase(input);
    const run = createCaseRun(input, staging);
    await runSchedule(run);
    if (staging.stages.has('replaced')) {
        await runReplaced(run);
    }
    if (staging.stages.has('retention-ends')) {
        await runRetentionEnds(run);
    }
    if (staging.away !== undefined) {
        await runAway(run, staging.away);
    }
    run.state.listening = true;
    await runTail(run);
    await readFinalPositions(run, 'case', run.state.conversations);
    if (staging.stages.has('refused-at-delivery')) {
        // Read first: the stage runs past the track lifetime of the conversations before it.
        await runRefusedAtDelivery(run);
        await readFinalPositions(run, 'case', run.state.conversations.filter((each) => each.orderingKey === REFUSED_KEY));
    }
    if (staging.stages.has('delivery-ends')) {
        await runDeliveryEnds(run);
        await readFinalPositions(run, 'case', run.state.conversations.filter((each) => each.orderingKey === UNFINISHED_KEY));
    }
    if (staging.stages.has('held-past-lifetime')) {
        await runHeldPastLifetime(run);
        await readFinalPositions(run, 'case', run.state.conversations.filter((each) => each.orderingKey === HELD_KEY));
    }
    return { faults: toOutcomeFaults(run.state, staging.stages) };
}

async function runSchedule(run: CaseRun): Promise<void> {
    const { staging, state } = run;
    const arrivals = staging.conversations.flatMap((staged, index) => staged.arrivals.map((arrival) => ({ arrival, conversation: run.sent[index]! })))
        .sort((left, right) => left.arrival.atMs - right.arrival.atMs);
    let next = 0;
    let pausedTotalMs = 0;
    let sleepDue = staging.sleepAtMs !== undefined;
    let wakeUpsDue = staging.wakeUpsLost !== undefined;
    for (let atMs = 0; atMs <= staging.endMs; atMs += STEP_MS) {
        const gapOpen = state.conversations.some((conversation) => conversation.open.size > 0);
        if (sleepDue && gapOpen && atMs >= staging.sleepAtMs!) {
            sleepDue = false;
            pausedTotalMs += SLEEP_MS;
            state.fired.add('sleep');
        }
        if (wakeUpsDue && gapOpen && atMs >= staging.wakeUpsLost!.atMs) {
            wakeUpsDue = false;
            pausedTotalMs += await loseWakeUps(run, START_MS + atMs + pausedTotalMs);
        }
        vi.setSystemTime(START_MS + atMs + pausedTotalMs);
        if (isStepOf(staging.reloadAtMs, atMs)) {
            await reloadPage(run, staging.stages.has('reload-fresh') ? 'reload-fresh' : 'reload-kept');
        }
        state.listening = staging.quietFromMs === undefined || atMs < staging.quietFromMs ||
            atMs >= staging.quietFromMs + staging.quietMs;
        if (!state.listening) {
            state.fired.add('quiet');
        }
        while (next < arrivals.length && arrivals[next]!.arrival.atMs <= atMs) {
            await admitArrival(run, arrivals[next]!);
            next += 1;
        }
        await settleAndLook(run);
    }
}

async function admitArrival(run: CaseRun, { arrival, conversation }: { readonly arrival: Arrival; readonly conversation: Conversation; }): Promise<void> {
    if (conversation.arrivedAtMs.size === 0 && arrival.seq > 1 && arrival.foundThrough === 0) {
        run.state.fired.add('late-join');
    }
    const lane = run.lanes[Math.floor(run.laneDraw() * run.lanes.length)]!;
    await admitCopy(run, { lane, conversation, msg: arrival.copy(), foundThrough: arrival.foundThrough });
}

function isStepOf(atMs: number | undefined, stepMs: number): boolean {
    return atMs !== undefined && stepMs === Math.floor(atMs / STEP_MS) * STEP_MS;
}

/**
 * Reloads the first page: every lane of it, so a page's deliveries stay one page's. With fresh stores, as a volatile
 * page has, every page closes with it and the position each conversation reached ends a store life.
 */
async function reloadPage(run: CaseRun, stage: 'reload-kept' | 'reload-fresh' | 'reload-during-away'): Promise<void> {
    run.state.fired.add(stage);
    if (stage !== 'reload-fresh') {
        await closePages(run, [0]);
        openPages(run, [0]);
        return;
    }
    await closePages(run, [0, 1]);
    await readFinalPositions(run, 'life', run.state.conversations);
    const fresh = toStores(run.input, run.staging, run.state.conversations[0]!.lives.length);
    run.stores = [fresh, fresh];
    for (const conversation of run.state.conversations) {
        conversation.lives.push(createStoreLife());
        conversation.open.clear();
    }
    openPages(run, [0, 1]);
}

/**
 * Every row of the page's work that waits for a later time is removed or expired, while every page is closed or the
 * page sleeps for the staged time. Returns that time, which no page runs in.
 */
async function loseWakeUps(run: CaseRun, nowMs: number): Promise<number> {
    const lost = run.staging.wakeUpsLost!;
    if (lost.page === 'closed') {
        await closePages(run, [0, 1]);
    }
    for (const workQueue of new Set(run.stores.map((stores) => stores.workQueue))) {
        for (const key of await workQueue.getAllKeys()) {
            const entry = await workQueue.getItem(key);
            const waits = entry !== undefined && entry !== null &&
                (entry.status === EntityStatus.NEW || entry.status === EntityStatus.RETRY) &&
                (entry.dequeueAudit.nextTs?.epochMilliseconds ?? 0) > nowMs;
            if (!waits) {
                continue;
            }
            if (lost.rows === 'removed') {
                await workQueue.removeItem(key);
                continue;
            }
            const expiryTs = Temporal.Instant.fromEpochMilliseconds(nowMs);
            await workQueue.setItem(key, { ...entry, audit: { ...entry.audit, expiryTs } }, { expireAtTimestamp: nowMs });
        }
    }
    run.state.fired.add(`wake-ups-${lost.rows}-while-${lost.page}`);
    if (lost.page === 'closed') {
        vi.setSystemTime(nowMs + lost.forMs);
        openPages(run, [0, 1]);
    }
    return lost.forMs;
}

/** A gap below two latest-wins copies of one key, the first held when the second replaces it; then 12 s of runs. */
async function runReplaced(run: CaseRun): Promise<void> {
    await admitInOrder(run, { lost: 1, ttlMs: 900_000, supersedenceKey: 'replaced' });
    await admitInOrder(run, { lost: 0, ttlMs: 900_000, supersedenceKey: 'replaced' });
    await settleAndLook(run);
    if (run.sent.every((conversation) => conversation.open.has(conversation.lastSeq - 2))) {
        run.state.fired.add('replaced');
    }
    for (let second = 0; second < 12; second += 1) {
        vi.setSystemTime(Date.now() + 1_000);
        await settleAndLook(run);
    }
}

/**
 * Two copies in order that name no lifetime, while the app does not listen until the page's retention of their
 * deliveries passed; then runs while it listens and nothing arrives, for as long as a gap may wait.
 */
async function runRetentionEnds(run: CaseRun): Promise<void> {
    run.state.listening = false;
    const firstSeqs = run.sent.map((conversation) => conversation.lastSeq + 1);
    await admitInOrder(run, { lost: 0, ttlMs: null });
    await admitInOrder(run, { lost: 0, ttlMs: null });
    for (let ms = 0; ms <= RETENTION_ENDS_MS; ms += STEP_MS) {
        vi.setSystemTime(Date.now() + STEP_MS);
        await settleAndLook(run);
    }
    run.state.listening = true;
    for (let second = 0; second * 1_000 <= GAP_END_LIMIT_MS; second += 1) {
        vi.setSystemTime(Date.now() + 1_000);
        await settleAndLook(run);
    }
    if (run.sent.every((conversation) => conversation.lives.at(-1)!.arrivedAtMs.has(conversation.lastSeq))) {
        run.state.fired.add('retention-ends');
    }
    run.sent.forEach((conversation, index) => checkStoredTold(run.state, conversation, [firstSeqs[index]!, conversation.lastSeq]));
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
    await openAway(run, away);
    state.notInSync = away.kind === 'sender';
    state.storeFails = away.kind === 'failing';
    state.failedRuns = 0;
    if (away.kind === 'sender') {
        await admitInOrder(run, { lost: 0 });
    }
    const stepMs = AWAY_STEP_MS[away.kind];
    let looksWithGap = 0;
    for (let awayMs = stepMs; awayMs <= away.ms && !(away.kind === 'failing' && state.failedRuns >= FAILED_RUNS); awayMs += stepMs) {
        vi.setSystemTime(Date.now() + stepMs);
        if (away.reloadAtMs !== undefined && awayMs - stepMs < away.reloadAtMs && away.reloadAtMs <= awayMs) {
            await reloadPage(run, 'reload-during-away');
        }
        if (away.kind === 'listener' && awayMs % AWAY_SEND_EVERY_MS < stepMs) {
            await admitInOrder(run, { lost: 0 });
        }
        const gapOpen = state.conversations.some((conversation) => conversation.open.size > 0);
        await settleAndLook(run);
        looksWithGap += gapOpen ? 1 : 0;
    }
    if ((away.kind === 'throttled' && looksWithGap > 0) || (away.kind === 'failing' && state.failedRuns >= FAILED_RUNS)) {
        state.fired.add(`away-${away.kind}`);
    }
    state.notInSync = false;
    state.storeFails = false;
}

/**
 * A listener away meets two gaps, 3 s apart, each followed by a copy that expires before its give-up: the second gap's
 * end waits for the first one's expired copy to be stepped over at its delivery, which no one takes. Every other
 * disturbance meets one gap below a long-lived copy.
 */
async function openAway(run: CaseRun, away: Away): Promise<void> {
    if (away.kind !== 'listener') {
        await admitInOrder(run, { lost: 1, ttlMs: 900_000 });
        await settleAndLook(run);
        return;
    }
    await admitInOrder(run, { lost: 1, ttlMs: 2_000 });
    await settleAndLook(run);
    vi.setSystemTime(Date.now() + 3_000);
    await admitInOrder(run, { lost: 1, ttlMs: 2_000 });
    await settleAndLook(run);
    if (run.state.conversations.some((conversation) => conversation.open.size > 0) && away.ms > run.staging.trackTtlMs) {
        run.state.fired.add('away-listener');
    }
}

interface InOrderCopy {
    /** How many copies before it the page never receives. */
    readonly lost: number;
    /** Absent, a minute; `null`, the copy names no lifetime. */
    readonly ttlMs?: number | null;
    readonly supersedenceKey?: string;
}

/** The sender's next copy to this page in every conversation it sends in, with repair and a record. */
async function admitInOrder(run: CaseRun, sent: InOrderCopy): Promise<void> {
    for (const conversation of run.sent) {
        const seq = conversation.lastSeq + 1 + sent.lost;
        const ttlMs = sent.ttlMs === undefined ? 60_000 : sent.ttlMs;
        conversation.ttlMsBySeq.set(seq, ttlMs ?? Infinity);
        if (sent.supersedenceKey !== undefined) {
            conversation.replaceable.add(seq);
        }
        const priorSeq = sent.lost > 0 ? seq - 1 : conversation.ownLastSeq;
        const { supersedenceKey } = sent;
        const msg = session({ orderingKey: conversation.orderingKey, seq, priorSeq, ttlMs, supersedenceKey, durability: run.staging.durability });
        await admitCopy(run, { lane: run.lanes[0]!, conversation, msg, foundThrough: priorSeq });
        conversation.lastSeq = seq;
        conversation.ownLastSeq = seq;
    }
}

/** Two copies in order after the last one, the gaps read as each arrives, and 15 s of lane runs after each. */
async function runTail(run: CaseRun): Promise<void> {
    for (let copy = 0; copy < 2; copy += 1) {
        await admitInOrder(run, { lost: 0 });
        await look(run);
        for (let second = 0; second < 15; second += 1) {
            vi.setSystemTime(Date.now() + 1_000);
            await settleAndLook(run);
        }
    }
}

/**
 * A conversation of two copies in order, the first refused for good at its delivery; then lane runs for as long as a
 * gap may wait, since a first copy whose admission commits are all refused is dropped and leaves 2 behind a gap.
 */
async function runRefusedAtDelivery(run: CaseRun): Promise<void> {
    const conversation = run.state.conversations.find((each) => each.orderingKey === REFUSED_KEY)!;
    for (const seq of [1, 2]) {
        const msg = session({ orderingKey: REFUSED_KEY, seq, priorSeq: seq - 1, durability: run.staging.durability });
        conversation.ttlMsBySeq.set(seq, 60_000);
        await admitCopy(run, { lane: run.lanes[0]!, conversation, msg, foundThrough: seq - 1 });
        if (seq === 1) {
            run.fenced.add(msg.id.msgId);
        }
    }
    conversation.lastSeq = 2;
    conversation.ownLastSeq = 2;
    for (let second = 0; second * 1_000 <= GAP_END_LIMIT_MS; second += 1) {
        vi.setSystemTime(Date.now() + 1_000);
        await settleAndLook(run);
    }
}

/**
 * A conversation of three copies in order, the app's handler refusing the second for good once handed it; then lane
 * runs for as long as a gap may wait, as for a copy refused at delivery.
 */
async function runDeliveryEnds(run: CaseRun): Promise<void> {
    const conversation = run.state.conversations.find((each) => each.orderingKey === UNFINISHED_KEY)!;
    for (const seq of [1, 2, 3]) {
        const msg = session({ orderingKey: UNFINISHED_KEY, seq, priorSeq: seq - 1, durability: run.staging.durability });
        conversation.ttlMsBySeq.set(seq, 60_000);
        if (seq === 2) {
            run.unfinished.add(msg.id.msgId);
        }
        await admitCopy(run, { lane: run.lanes[0]!, conversation, msg, foundThrough: seq - 1 });
    }
    conversation.lastSeq = 3;
    conversation.ownLastSeq = 3;
    for (let second = 0; second * 1_000 <= GAP_END_LIMIT_MS; second += 1) {
        vi.setSystemTime(Date.now() + 1_000);
        await settleAndLook(run);
    }
}

const HELD_LIFETIME_MS = 2_000;
const HELD_MS = 5_000;

/**
 * A conversation of three copies in order, the app's handler holding the second, which lives 2 s, for 5 s once handed
 * it, the third on the last lane's carrier; then lane runs for as long as a gap may wait, the handler returning the copy
 * on the first of them 5 s on.
 */
async function runHeldPastLifetime(run: CaseRun): Promise<void> {
    const conversation = run.state.conversations.find((each) => each.orderingKey === HELD_KEY)!;
    for (const seq of [1, 2, 3]) {
        const ttlMs = seq === 2 ? HELD_LIFETIME_MS : 60_000;
        const msg = session({ orderingKey: HELD_KEY, seq, priorSeq: seq - 1, ttlMs, durability: run.staging.durability });
        conversation.ttlMsBySeq.set(seq, ttlMs);
        if (seq === 2) {
            run.held.set(msg.id.msgId, { seq, end: undefined });
        }
        // 3 arrives on the last lane's carrier, so where the page has two lanes the other one claims it.
        const lane = seq === 3 ? run.lanes.at(-1)! : run.lanes[0]!;
        await admitCopy(run, { lane, conversation, msg, foundThrough: seq - 1 });
    }
    conversation.lastSeq = 3;
    conversation.ownLastSeq = 3;
    const heldUntilMs = Date.now() + HELD_MS;
    for (let second = 0; second * 1_000 <= GAP_END_LIMIT_MS; second += 1) {
        vi.setSystemTime(Date.now() + 1_000);
        if (Date.now() >= heldUntilMs) {
            run.held.forEach((held) => held.end?.());
        }
        await settleAndLook(run);
    }
}
