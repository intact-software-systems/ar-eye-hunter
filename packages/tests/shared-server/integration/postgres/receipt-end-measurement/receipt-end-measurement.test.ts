import { appendFileSync } from 'node:fs';
import { loadavg } from 'node:os';

import { expect, it } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { ALReceiptRecordOpening } from '@shared/alm/receipt-record/al-receipt-record-rows.ts';

import {
    recordPostgresStatements,
    type PostgresStatementLog
} from '../test-support/record-postgres-statements.ts';

import {
    writeReceiptCommand,
    type ReceiptCommand,
    type ReceiptOperation,
    type ReceiptOutcome
} from './receipt-end-app-inbox-prototype.ts';
import {
    createReceiptEndCluster,
    RECEIPT_END_INSTANCE_COUNT,
    type ReceiptEndCluster,
    type ReceiptEndRowCounts
} from './receipt-end-cluster.ts';

// One of the receipt record's writes, made two ways on PostgreSQL: directly, as `main` writes it, and as one AppInbox
// command (a prototype in this folder only). `RECEIPT_OPERATIONS` names the writes to measure; the default is the
// `end`, whose ruling of 2026-11-28 ("Measure first, then decide (Recommended)") this harness was built for. Evidence,
// not a gate: its figures compare only between repetitions on one machine with no second load. See
// `tests/manual-suites.json` for the command.

/** `background-alone` writes no receipt: it is the shared-lane cell's baseline, the background commands by themselves. */
type Variant = 'direct' | 'app-inbox' | 'background-alone';

/**
 * `paced`: messages arrive at a rate; each is opened, counted by its recipients over `ACK_SPREAD_MS` and ended by the
 * counts that read the set complete, as the WS server does, and only the measured write takes the variant's way.
 * `closed`: messages are prepared up to the measured write, and `concurrency` callers make it back to back.
 * `shared-lane`: a closed cell beside `backgroundCallers` callers that each send another kind of AppInbox command back
 * to back, for what the measured write costs the mutations that share AppInbox.
 */
type MeasuredCell =
    | Readonly<{ name: string; kind: 'paced'; messagesPerSecond: number; messages: number; }>
    | Readonly<{ name: string; kind: 'closed'; concurrency: number; messages: number; }>
    | Readonly<{ name: string; kind: 'shared-lane'; concurrency: number; messages: number; backgroundCallers: number; }>;

interface MeasuredMessage {
    readonly opening: ALReceiptRecordOpening;
    /** `performance.now()` when a paced message was due to arrive; undefined for a prepared one. */
    readonly dueAt: number | undefined;
    /** `performance.now()` when the first caller decided to make the measured write. */
    decidedAt: number | undefined;
    /** How long that caller's call took: the whole write when direct, the enqueue when AppInbox. */
    callMs: number | undefined;
    /** `performance.now()` when the measured write had committed and its operation had answered. */
    committedAt: number | undefined;
    writeCalls: number;
    readonly committed: PromiseWithResolvers<void>;
}

interface Summary {
    readonly n: number;
    readonly p50: number;
    readonly p95: number;
    readonly p99: number;
    readonly max: number;
}

interface RepetitionResult {
    readonly operation: ReceiptOperation;
    readonly cell: string;
    readonly variant: Variant;
    readonly delayMs: number;
    readonly run: number;
    readonly messages: number;
    readonly wallMs: number;
    readonly writesPerSecond: number;
    /** A paced cell's offered rate; null elsewhere. */
    readonly offeredPerSecond: number | null;
    /** A paced cell: from a message's due arrival to its measured write committed. */
    readonly dueToCommittedMs: Summary | null;
    /** `decidedToCommittedMs` p50 of the first and of the last tenth of the messages: a backlog shows as growth. */
    readonly firstTenthP50Ms: number;
    readonly lastTenthP50Ms: number;
    /** The shared-lane cell's background commands over the span the measured writes ran; null elsewhere. */
    readonly background: Readonly<{ commandsPerSecond: number; enqueuedToCommittedMs: Summary; }> | null;
    /**
     * From the decision to make the measured write to its answer: for an `end` its commit, for an `open` or a `count` its
     * commit and the read of the confirmations that follows it, which the caller needs.
     */
    readonly decidedToCommittedMs: Summary;
    /** The deciding caller's own call: the whole write when direct, the enqueue alone when AppInbox. */
    readonly callMs: Summary;
    readonly writeCallsPerMessage: number;
    readonly outcomes: Readonly<Record<string, number>>;
    /** Per message, every instance's statements and transactions in the measured span (a paced cell's include its open and counts). */
    readonly statementsPerMessage: number;
    readonly transactionsPerMessage: number;
    readonly roundTripsPerMessage: number;
    readonly rows: Readonly<{ before: ReceiptEndRowCounts; after: ReceiptEndRowCounts; }>;
    readonly load: Readonly<{ atStart: number; atEnd: number; }>;
}

const measureIt = process.env.RALLAR_RECEIPT_END_MEASUREMENT === '1' ? it : it.skip;
const OUT = process.env.RECEIPT_END_OUT;
const RUNS = Number(process.env.RECEIPT_END_RUNS ?? 3);
const DELAYS_MS = (process.env.RECEIPT_END_DELAYS_MS ?? '0,5').split(',').map(Number);
const OPERATIONS = (process.env.RECEIPT_OPERATIONS ?? 'end').split(',') as readonly ReceiptOperation[];
/** What a measured write answers when it wrote its rows. */
const WRITTEN: Readonly<Record<ReceiptOperation, ReceiptOutcome>> = { open: 'opened', count: 'counted', end: 'ended' };
const VARIANTS: readonly Variant[] = ['direct', 'app-inbox'];
const SHARED_LANE_VARIANTS: readonly Variant[] = ['background-alone', 'direct', 'app-inbox'];
/** How long the background runs when no receipt is written beside it. */
const BACKGROUND_ALONE_MS = 10_000;

const CELLS: readonly MeasuredCell[] = [
    // The record's own points, one measured write per message: 28 ACKs a second, and five publishers' 140.
    { name: 'paced-2', kind: 'paced', messagesPerSecond: 2, messages: 40 },
    { name: 'paced-10', kind: 'paced', messagesPerSecond: 10, messages: 200 },
    // Past the record's points, to find where each variant stops keeping up: 700 and 2 800 ACKs a second.
    { name: 'paced-50', kind: 'paced', messagesPerSecond: 50, messages: 1_000 },
    { name: 'paced-200', kind: 'paced', messagesPerSecond: 200, messages: 4_000 },
    { name: 'closed-1', kind: 'closed', concurrency: 1, messages: 200 },
    { name: 'closed-4', kind: 'closed', concurrency: 4, messages: 400 },
    { name: 'closed-16', kind: 'closed', concurrency: 16, messages: 800 },
    { name: 'closed-64', kind: 'closed', concurrency: 64, messages: 1_600 },
    // One caller is the write at about the record's own rate once a round trip costs 5 ms; 64 is the flood.
    { name: 'shared-lane-1', kind: 'shared-lane', concurrency: 1, messages: 300, backgroundCallers: 8 },
    { name: 'shared-lane', kind: 'shared-lane', concurrency: 64, messages: 1_600, backgroundCallers: 8 }
];
const SELECTED_CELLS = CELLS.filter((cell) => (process.env.RECEIPT_END_CELLS?.split(',') ?? CELLS.map(({ name }) => name)).includes(cell.name));

const RECIPIENTS = Array.from({ length: 14 }, (_unused, index) => `r${String(index + 1).padStart(2, '0')}`);
/** The recipient whose confirmation is the measured `count`: the server's own `not-sent`, as a notice or an opening writes it. */
const NOT_SENT_RECIPIENT = RECIPIENTS.at(-1)!;
const ACK_SPREAD_MS = 100;
const LIFETIME_MS = 10 * 60_000;
const COMMIT_WAIT_MS = 120_000;
const TEST_TIMEOUT_MS = 20 * 60_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const round2 = (value: number) => Math.round(value * 100) / 100;

measureIt.each(OPERATIONS)('traces one %s, direct and through AppInbox, statement by statement', async (operation) => {
    for (const variant of VARIANTS) {
        const log: PostgresStatementLog = { statements: [], transactions: 0 };
        let traced = false;
        // Only the first instance is traced and only it is started, so the trace is one instance's whole cost.
        const toInstanceSql = (sql: PSqlSql): PSqlSql => {
            if (traced) {
                return sql;
            }
            traced = true;
            return recordPostgresStatements(sql, log, null);
        };
        const run = await openRun({ operation, delayMs: 0, toInstanceSql });
        try {
            const [message] = await prepareMessages(run, 1);
            if (variant === 'app-inbox') {
                run.cluster.instances[0]!.appInbox.start();
                // The engine's first passes find nothing; they are not this message's cost.
                await sleep(500);
            }
            const before = await run.cluster.readRowCounts();
            log.statements.splice(0);
            log.transactions = 0;
            await writeMeasured(run, variant, message!, 0);
            await message!.committed.promise;
            const statements = log.statements.map(({ transaction, text, rowCount }) => ({
                transaction,
                rowCount,
                text: text.slice(0, 110)
            }));
            const transactions = log.transactions;
            const after = await run.cluster.readRowCounts();
            const trace = { operation, trace: variant, transactions, roundTrips: statements.length + 2 * transactions, statements, rows: { before, after } };
            if (OUT !== undefined) {
                appendFileSync(OUT, `${JSON.stringify(trace)}\n`);
            }
            console.log(JSON.stringify(trace, null, 1));
            expect(run.outcomes).toEqual({ [WRITTEN[operation]]: 1 });
        }
        finally {
            await run.cluster.close();
        }
    }
}, TEST_TIMEOUT_MS);

// Every cell's first repetition before any cell's second, and the two variants back to back in each: a stretch of
// machine load then touches both variants of a cell, and one repetition of each cell.
for (let run = 1; run <= RUNS; run += 1) {
    for (const cell of SELECTED_CELLS) {
        for (const delayMs of DELAYS_MS) {
            // Alternates which variant goes first, so neither always runs on the machine the other warmed.
            const variants = cell.kind === 'shared-lane' ? SHARED_LANE_VARIANTS : VARIANTS;
            for (const operation of OPERATIONS) {
                for (const variant of run % 2 === 1 ? variants : variants.toReversed()) {
                    measureIt(`receipt ${operation} ${cell.name} +${delayMs} ms ${variant} run ${run}`, async () => {
                        const result = await measureRepetition({ operation, cell, variant, delayMs, repetition: run });
                        if (OUT !== undefined) {
                            appendFileSync(OUT, `${JSON.stringify(result)}\n`);
                        }
                        console.log(toRow(result));
                        expect(result.outcomes)
                            .toEqual(variant === 'background-alone' ? {} : { [WRITTEN[operation]]: cell.messages });
                    }, TEST_TIMEOUT_MS);
                }
            }
        }
    }
}

interface MeasuredRun {
    readonly operation: ReceiptOperation;
    readonly cluster: ReceiptEndCluster;
    readonly messages: Map<string, MeasuredMessage>;
    readonly outcomes: Record<string, number>;
    /** Records a measured write's answer, and the commit time of the one that wrote the message's rows. */
    readonly commit: (msgId: string, outcome: ReceiptOutcome) => void;
    /** Background commands in flight, by id, each resolved when its transaction commits. */
    readonly background: Map<string, PromiseWithResolvers<void>>;
}

async function openRun(input: { operation: ReceiptOperation; delayMs: number; toInstanceSql: (sql: PSqlSql) => PSqlSql; }): Promise<MeasuredRun> {
    const messages = new Map<string, MeasuredMessage>();
    const outcomes: Record<string, number> = {};
    const commit = (msgId: string, outcome: ReceiptOutcome): void => {
        const message = messages.get(msgId);
        if (outcome === WRITTEN[input.operation] && message !== undefined && message.committedAt === undefined) {
            message.committedAt = performance.now();
            message.committed.resolve();
        }
        // A caller that lost to another `end` of the same message is expected; only the winner is an outcome.
        if (outcome !== 'conflict') {
            outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
        }
    };
    const background = new Map<string, PromiseWithResolvers<void>>();
    const cluster = await createReceiptEndCluster({
        delayMs: input.delayMs,
        onAppInboxCommitted: commit,
        onBackgroundCommitted: (commandId) => background.get(commandId)?.resolve(),
        toInstanceSql: input.toInstanceSql
    });
    return { operation: input.operation, cluster, messages, outcomes, commit, background };
}

function newMessage(run: MeasuredRun, dueAt: number | undefined): MeasuredMessage {
    const message: MeasuredMessage = {
        dueAt,
        opening: {
            originPeerId: 'origin',
            msgId: crypto.randomUUID(),
            traceId: 'trace',
            expectedRecipientPeerIds: RECIPIENTS,
            neverSentRecipientPeerIds: [],
            snapshotVersion: 1,
            deadlineAtMs: Date.now() + LIFETIME_MS
        },
        decidedAt: undefined,
        callMs: undefined,
        committedAt: undefined,
        writeCalls: 0,
        committed: Promise.withResolvers<void>()
    };
    run.messages.set(message.opening.msgId, message);
    return message;
}

/** Prepares messages on the undelayed handle up to the measured write: nothing before an `open`, all but one confirmation before a `count`. */
async function prepareMessages(run: MeasuredRun, count: number): Promise<readonly MeasuredMessage[]> {
    const messages = Array.from({ length: count }, () => newMessage(run, undefined));
    if (run.operation === 'open') {
        return messages;
    }
    const { preparation } = run.cluster;
    const counted = run.operation === 'count' ? RECIPIENTS.filter((peerId) => peerId !== NOT_SENT_RECIPIENT) : RECIPIENTS;
    for (let start = 0; start < messages.length; start += 8) {
        await Promise.all(
            messages.slice(start, start + 8).map(async ({ opening }) => {
                expect((await preparation.open(opening)).right).toBeDefined();
                const results = await Promise.all(
                    counted.map(async (recipientPeerId) => await preparation.count({ ...opening, recipientPeerId, kind: 'confirmed' }))
                );
                expect(results.filter((result) => result.left !== undefined)).toEqual([]);
            })
        );
    }
    return messages;
}

function toMeasuredCommand(operation: ReceiptOperation, opening: ALReceiptRecordOpening): ReceiptCommand {
    const { originPeerId, msgId } = opening;
    switch (operation) {
        case 'open':
            return { operation, opening };
        case 'count':
            return { operation, confirmation: { originPeerId, msgId, recipientPeerId: NOT_SENT_RECIPIENT, kind: 'not-sent' } };
        case 'end':
            return { operation, ref: { originPeerId, msgId } };
    }
}

/** One caller's measured write of a message on one instance; the span starts at the message's first such call. */
async function writeMeasured(run: MeasuredRun, variant: Variant, message: MeasuredMessage, instanceIndex: number): Promise<void> {
    const instance = run.cluster.instances[instanceIndex % RECEIPT_END_INSTANCE_COUNT]!;
    const calledAt = performance.now();
    const first = message.decidedAt === undefined;
    const command = toMeasuredCommand(run.operation, message.opening);
    message.decidedAt ??= calledAt;
    message.writeCalls += 1;
    if (variant === 'app-inbox') {
        await instance.appInbox.enqueue(command);
    }
    else {
        run.commit(message.opening.msgId, await writeReceiptCommand(instance.record, command));
    }
    if (first) {
        message.callMs = performance.now() - calledAt;
    }
}

/** Makes the measured write of prepared messages back to back from `concurrency` callers; resolves when the last one is committed. */
async function writePreparedMessages(
    run: MeasuredRun,
    variant: Variant,
    input: { messages: readonly MeasuredMessage[]; concurrency: number; }
): Promise<void> {
    const { messages } = input;
    let next = 0;
    await Promise.all(Array.from({ length: input.concurrency }, async () => {
        while (next < messages.length) {
            const index = next;
            next += 1;
            await writeMeasured(run, variant, messages[index]!, index);
            await awaitCommitted(messages[index]!);
        }
    }));
}

async function runClosedCell(run: MeasuredRun, variant: Variant, cell: MeasuredCell & { kind: 'closed'; }): Promise<void> {
    const messages = await prepareMessages(run, cell.messages);
    await markMeasuredSpan(run);
    await writePreparedMessages(run, variant, { messages, concurrency: cell.concurrency });
}

/** The background runs from before the first measured write until the last one is committed, or alone for a fixed time. */
async function runSharedLaneCell(
    run: MeasuredRun,
    variant: Variant,
    cell: MeasuredCell & { kind: 'shared-lane'; }
): Promise<NonNullable<RepetitionResult['background']>> {
    const messages = variant === 'background-alone' ? [] : await prepareMessages(run, cell.messages);
    await markMeasuredSpan(run);
    const spans: number[] = [];
    let running = true;
    const callers = Array.from({ length: cell.backgroundCallers }, async (_unused, caller) => {
        while (running) {
            const commandId = crypto.randomUUID();
            const committed = Promise.withResolvers<void>();
            run.background.set(commandId, committed);
            const enqueuedAt = performance.now();
            await run.cluster.instances[caller % RECEIPT_END_INSTANCE_COUNT]!.appInbox.enqueueBackground(commandId);
            await committed.promise;
            run.background.delete(commandId);
            spans.push(performance.now() - enqueuedAt);
        }
    });
    // The background is at its own steady rate before the first measured write joins it.
    await sleep(1_000);
    const measuredFrom = spans.length;
    const measuredAt = performance.now();
    await (variant === 'background-alone'
        ? sleep(BACKGROUND_ALONE_MS)
        : writePreparedMessages(run, variant, { messages, concurrency: cell.concurrency }));
    const measured = spans.slice(measuredFrom);
    const measuredMs = performance.now() - measuredAt;
    running = false;
    await Promise.all(callers);
    return {
        commandsPerSecond: round2(measured.length / (measuredMs / 1_000)),
        enqueuedToCommittedMs: summarize(measured)
    };
}

async function runPacedCell(run: MeasuredRun, variant: Variant, cell: MeasuredCell & { kind: 'paced'; }): Promise<void> {
    await markMeasuredSpan(run);
    const startedAt = performance.now();
    const inFlight: Promise<void>[] = [];
    for (let index = 0; index < cell.messages; index += 1) {
        const dueAt = startedAt + index * (1_000 / cell.messagesPerSecond);
        await sleep(Math.max(0, dueAt - performance.now()));
        inFlight.push(runPacedMessage(run, variant, { index, dueAt }));
    }
    await Promise.all(inFlight);
}

/**
 * Admitted on one instance; each recipient's confirmation is counted on the instance its index names, as sessions
 * spread. A measured `open` is awaited before the first confirmation, so no ACK overtakes a head in either variant; a
 * measured `count` is the server's own `not-sent` of the last recipient, written as soon as the head is open. Beside a
 * measured `open` or `count` one caller ends the message once every confirmation is stored, outside the span.
 */
async function runPacedMessage(run: MeasuredRun, variant: Variant, arrival: { index: number; dueAt: number; }): Promise<void> {
    const message = newMessage(run, arrival.dueAt);
    const { instances } = run.cluster;
    const admittingIndex = arrival.index % RECEIPT_END_INSTANCE_COUNT;
    if (run.operation === 'open') {
        await writeMeasured(run, variant, message, admittingIndex);
        await awaitCommitted(message);
    }
    else {
        expect((await instances[admittingIndex]!.record.open(message.opening)).right).toBeDefined();
    }
    await Promise.all(RECIPIENTS.map(async (recipientPeerId, recipientIndex) => {
        const instanceIndex = recipientIndex % RECEIPT_END_INSTANCE_COUNT;
        if (run.operation === 'count' && recipientPeerId === NOT_SENT_RECIPIENT) {
            await writeMeasured(run, variant, message, instanceIndex);
            await awaitCommitted(message);
            return;
        }
        await sleep(recipientIndex * (ACK_SPREAD_MS / RECIPIENTS.length));
        const counted = await instances[instanceIndex]!.record.count({ ...message.opening, recipientPeerId, kind: 'confirmed' });
        expect(counted.left).toBeUndefined();
        const view = counted.right!.view;
        if (run.operation === 'end' && view.head.phase === 'open' && view.tally.complete) {
            await writeMeasured(run, variant, message, instanceIndex);
        }
    }));
    if (run.operation === 'end') {
        await awaitCommitted(message);
        return;
    }
    expect((await instances[admittingIndex]!.record.end(message.opening)).right?.phase).toBe('complete');
}

async function awaitCommitted(message: MeasuredMessage): Promise<void> {
    await Promise.race([
        message.committed.promise,
        sleep(COMMIT_WAIT_MS).then(() => {
            if (message.committedAt === undefined) {
                throw new Error(`No measured write of ${message.opening.msgId} committed within ${COMMIT_WAIT_MS} ms`);
            }
        })
    ]);
}

/** Zeroes the round-trip counts, so preparation and the engines' first empty passes are outside them. */
async function markMeasuredSpan(run: MeasuredRun): Promise<void> {
    await sleep(500);
    run.cluster.counts.statements = 0;
    run.cluster.counts.transactions = 0;
}

interface RepetitionInput {
    readonly operation: ReceiptOperation;
    readonly cell: MeasuredCell;
    readonly variant: Variant;
    readonly delayMs: number;
    readonly repetition: number;
}

async function measureRepetition({ operation, cell, variant, delayMs, repetition }: RepetitionInput): Promise<RepetitionResult> {
    const loadAtStart = loadavg()[0]!;
    const run = await openRun({ operation, delayMs, toInstanceSql: (sql) => sql });
    try {
        // The background needs AppInbox whichever way the messages end; elsewhere a direct write runs without it.
        if (variant === 'app-inbox' || cell.kind === 'shared-lane') {
            run.cluster.instances.forEach(({ appInbox }) => appInbox.start());
        }
        const before = await run.cluster.readRowCounts();
        let background: RepetitionResult['background'] = null;
        if (cell.kind === 'closed') {
            await runClosedCell(run, variant, cell);
        }
        else if (cell.kind === 'shared-lane') {
            background = await runSharedLaneCell(run, variant, cell);
        }
        else {
            await runPacedCell(run, variant, cell);
        }
        const finished = [...run.messages.values()];
        const spans = finished.map(({ decidedAt, committedAt }) => (committedAt ?? NaN) - (decidedAt ?? NaN));
        const tenth = Math.max(1, Math.floor(finished.length / 10));
        // A paced cell runs from its first message's due time, the others from the first decided write.
        const measuredFrom = Math.min(...finished.map(({ dueAt, decidedAt }) => dueAt ?? decidedAt ?? Infinity));
        const wallMs = finished.length === 0
            ? 0
            : Math.max(...finished.map(({ committedAt }) => committedAt ?? 0)) - measuredFrom;
        const { statements, transactions } = run.cluster.counts;
        const after = await run.cluster.readRowCounts();
        return {
            operation,
            cell: cell.name,
            variant,
            delayMs,
            run: repetition,
            messages: finished.length,
            wallMs: round2(wallMs),
            writesPerSecond: finished.length === 0 ? 0 : round2(finished.length / (wallMs / 1_000)),
            offeredPerSecond: cell.kind === 'paced' ? cell.messagesPerSecond : null,
            dueToCommittedMs: cell.kind === 'paced'
                ? summarize(finished.map(({ dueAt, committedAt }) => (committedAt ?? NaN) - (dueAt ?? NaN)))
                : null,
            firstTenthP50Ms: summarize(spans.slice(0, tenth)).p50,
            lastTenthP50Ms: summarize(spans.slice(-tenth)).p50,
            background,
            decidedToCommittedMs: summarize(spans),
            callMs: summarize(finished.map(({ callMs }) => callMs ?? NaN)),
            writeCallsPerMessage: round2(finished.reduce((sum, { writeCalls }) => sum + writeCalls, 0) / Math.max(1, finished.length)),
            outcomes: { ...run.outcomes },
            statementsPerMessage: round2(statements / Math.max(1, finished.length)),
            transactionsPerMessage: round2(transactions / Math.max(1, finished.length)),
            roundTripsPerMessage: round2((statements + 2 * transactions) / Math.max(1, finished.length)),
            rows: { before, after },
            load: { atStart: round2(loadAtStart), atEnd: round2(loadavg()[0]!) }
        };
    }
    finally {
        await run.cluster.close();
    }
}

function summarize(values: readonly number[]): Summary {
    const sorted = values.filter((value) => Number.isFinite(value)).sort((left, right) => left - right);
    const at = (quantile: number) => round2(sorted[Math.min(sorted.length - 1, Math.ceil(quantile * sorted.length) - 1)] ?? NaN);
    return { n: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
}

function toRow(result: RepetitionResult): string {
    const span = result.decidedToCommittedMs;
    return [
        result.operation,
        result.cell,
        `+${result.delayMs}`,
        result.variant,
        `run ${result.run}`,
        `${result.writesPerSecond}/s`,
        `decided→committed p50 ${span.p50} p95 ${span.p95} p99 ${span.p99} max ${span.max} ms`,
        `call p50 ${result.callMs.p50} ms`,
        ...(result.dueToCommittedMs === null ? [] : [`due→committed p50 ${result.dueToCommittedMs.p50} p95 ${result.dueToCommittedMs.p95} ms`]),
        ...(result.background === null ? [] : [
            `background ${result.background.commandsPerSecond}/s p50 ${result.background.enqueuedToCommittedMs.p50} p95 ${result.background.enqueuedToCommittedMs.p95} ms`
        ]),
        `${result.roundTripsPerMessage} round trips/message`,
        `load ${result.load.atStart}→${result.load.atEnd}`
    ].join(' | ');
}
