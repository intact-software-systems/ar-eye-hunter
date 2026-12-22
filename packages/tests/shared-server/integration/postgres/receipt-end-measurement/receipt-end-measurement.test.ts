import { appendFileSync } from 'node:fs';
import { loadavg } from 'node:os';

import { expect, it } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { ALReceiptRecordOpening } from '@shared/alm/receipt-record/al-receipt-record-rows.ts';

import {
    recordPostgresStatements,
    type PostgresStatementLog
} from '../test-support/record-postgres-statements.ts';

import type { ReceiptEndOutcome } from './receipt-end-app-inbox-prototype.ts';
import {
    createReceiptEndCluster,
    RECEIPT_END_INSTANCE_COUNT,
    type ReceiptEndCluster,
    type ReceiptEndRowCounts
} from './receipt-end-cluster.ts';

// The receipt record's `end`, written two ways on PostgreSQL: directly, as `main` writes it, and as one AppInbox
// command per message (a prototype in this folder only). Evidence for the maintainer's ruling of 2026-11-28 on the
// `end` ("Measure first, then decide (Recommended)"), not a gate: its figures compare only between repetitions on one
// machine with no second load. See `tests/manual-suites.json` for the command.

type Variant = 'direct' | 'app-inbox';

/**
 * `paced`: messages arrive at a rate; each is opened, counted by its recipients over `ACK_SPREAD_MS` and ended by the
 * counts that read the set complete, as the WS server does. `closed`: messages are opened and counted beforehand, and
 * `concurrency` callers end them back to back.
 */
type MeasuredCell =
    | Readonly<{ name: string; kind: 'paced'; messagesPerSecond: number; messages: number; }>
    | Readonly<{ name: string; kind: 'closed'; concurrency: number; messages: number; }>;

interface MeasuredMessage {
    readonly opening: ALReceiptRecordOpening;
    /** `performance.now()` when the first caller decided to end the message. */
    decidedAt: number | undefined;
    /** How long that caller's call took: the whole `end` when direct, the enqueue when AppInbox. */
    callMs: number | undefined;
    /** `performance.now()` when the ended head and its work row were committed. */
    committedAt: number | undefined;
    endCalls: number;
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
    readonly cell: string;
    readonly variant: Variant;
    readonly delayMs: number;
    readonly run: number;
    readonly messages: number;
    readonly wallMs: number;
    readonly endsPerSecond: number;
    /** From the decision to end a message to its ended head and `AL_RECEIPT_ENDED` row committed. */
    readonly decidedToCommittedMs: Summary;
    /** The deciding caller's own call: the whole `end` when direct, the enqueue alone when AppInbox. */
    readonly callMs: Summary;
    readonly endCallsPerMessage: number;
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
const VARIANTS: readonly Variant[] = ['direct', 'app-inbox'];

const CELLS: readonly MeasuredCell[] = [
    // The record's own points, one `end` per message: 28 ACKs a second, and five publishers' 140.
    { name: 'paced-2', kind: 'paced', messagesPerSecond: 2, messages: 40 },
    { name: 'paced-10', kind: 'paced', messagesPerSecond: 10, messages: 200 },
    { name: 'closed-1', kind: 'closed', concurrency: 1, messages: 200 },
    { name: 'closed-4', kind: 'closed', concurrency: 4, messages: 400 },
    { name: 'closed-16', kind: 'closed', concurrency: 16, messages: 800 },
    { name: 'closed-64', kind: 'closed', concurrency: 64, messages: 1_600 }
];
const SELECTED_CELLS = CELLS.filter((cell) => (process.env.RECEIPT_END_CELLS?.split(',') ?? CELLS.map(({ name }) => name)).includes(cell.name));

const RECIPIENTS = Array.from({ length: 14 }, (_unused, index) => `r${String(index + 1).padStart(2, '0')}`);
const ACK_SPREAD_MS = 100;
const LIFETIME_MS = 10 * 60_000;
const COMMIT_WAIT_MS = 120_000;
const TEST_TIMEOUT_MS = 20 * 60_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const round2 = (value: number) => Math.round(value * 100) / 100;

measureIt('traces one message\'s end, direct and through AppInbox, statement by statement', async () => {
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
        const run = await openRun({ delayMs: 0, toInstanceSql });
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
            await endMessage(run, variant, message!, 0);
            await message!.committed.promise;
            const statements = log.statements.map(({ transaction, text, rowCount }) => ({
                transaction,
                rowCount,
                text: text.slice(0, 110)
            }));
            const transactions = log.transactions;
            const after = await run.cluster.readRowCounts();
            const trace = { trace: variant, transactions, roundTrips: statements.length + 2 * transactions, statements, rows: { before, after } };
            if (OUT !== undefined) {
                appendFileSync(OUT, `${JSON.stringify(trace)}\n`);
            }
            console.log(JSON.stringify(trace, null, 1));
            expect(run.outcomes).toEqual({ ended: 1 });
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
            for (const variant of run % 2 === 1 ? VARIANTS : VARIANTS.toReversed()) {
                measureIt(`receipt end ${cell.name} +${delayMs} ms ${variant} run ${run}`, async () => {
                    const result = await measureRepetition(cell, variant, delayMs, run);
                    if (OUT !== undefined) {
                        appendFileSync(OUT, `${JSON.stringify(result)}\n`);
                    }
                    console.log(toRow(result));
                    expect(result.outcomes).toEqual({ ended: cell.messages });
                }, TEST_TIMEOUT_MS);
            }
        }
    }
}

interface MeasuredRun {
    readonly cluster: ReceiptEndCluster;
    readonly messages: Map<string, MeasuredMessage>;
    readonly outcomes: Record<string, number>;
    /** Records an `end`'s answer, and the commit time of the one that ended the message. */
    readonly commit: (msgId: string, outcome: ReceiptEndOutcome) => void;
}

async function openRun(input: { delayMs: number; toInstanceSql: (sql: PSqlSql) => PSqlSql; }): Promise<MeasuredRun> {
    const messages = new Map<string, MeasuredMessage>();
    const outcomes: Record<string, number> = {};
    const commit = (msgId: string, outcome: ReceiptEndOutcome): void => {
        const message = messages.get(msgId);
        if (outcome === 'ended' && message !== undefined && message.committedAt === undefined) {
            message.committedAt = performance.now();
            message.committed.resolve();
        }
        // A caller that lost to another `end` of the same message is expected; only the winner is an outcome.
        if (outcome !== 'conflict') {
            outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
        }
    };
    const cluster = await createReceiptEndCluster({
        delayMs: input.delayMs,
        onAppInboxCommitted: commit,
        toInstanceSql: input.toInstanceSql
    });
    return { cluster, messages, outcomes, commit };
}

function newMessage(run: MeasuredRun): MeasuredMessage {
    const message: MeasuredMessage = {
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
        endCalls: 0,
        committed: Promise.withResolvers<void>()
    };
    run.messages.set(message.opening.msgId, message);
    return message;
}

/** Opens and fully counts messages on the undelayed handle, so only their `end` is left. */
async function prepareMessages(run: MeasuredRun, count: number): Promise<readonly MeasuredMessage[]> {
    const messages = Array.from({ length: count }, () => newMessage(run));
    const { preparation } = run.cluster;
    for (let start = 0; start < messages.length; start += 8) {
        await Promise.all(
            messages.slice(start, start + 8).map(async ({ opening }) => {
                expect((await preparation.open(opening)).right).toBeDefined();
                const counted = await Promise.all(
                    RECIPIENTS.map(async (recipientPeerId) => await preparation.count({ ...opening, recipientPeerId, kind: 'confirmed' }))
                );
                expect(counted.filter((result) => result.left !== undefined)).toEqual([]);
            })
        );
    }
    return messages;
}

/** One caller's `end` of a message on one instance; the span starts at the message's first such call. */
async function endMessage(run: MeasuredRun, variant: Variant, message: MeasuredMessage, instanceIndex: number): Promise<void> {
    const instance = run.cluster.instances[instanceIndex % RECEIPT_END_INSTANCE_COUNT]!;
    const calledAt = performance.now();
    const first = message.decidedAt === undefined;
    message.decidedAt ??= calledAt;
    message.endCalls += 1;
    if (variant === 'app-inbox') {
        await instance.appInbox.enqueue(message.opening);
    }
    else {
        const ended = await instance.record.end(message.opening);
        run.commit(message.opening.msgId, ended.left === undefined ? 'ended' : ended.left.kind);
    }
    if (first) {
        message.callMs = performance.now() - calledAt;
    }
}

async function runClosedCell(run: MeasuredRun, variant: Variant, cell: MeasuredCell & { kind: 'closed'; }): Promise<void> {
    const messages = await prepareMessages(run, cell.messages);
    await markMeasuredSpan(run);
    let next = 0;
    await Promise.all(Array.from({ length: cell.concurrency }, async () => {
        while (next < messages.length) {
            const index = next;
            next += 1;
            await endMessage(run, variant, messages[index]!, index);
            await awaitCommitted(messages[index]!);
        }
    }));
}

async function runPacedCell(run: MeasuredRun, variant: Variant, cell: MeasuredCell & { kind: 'paced'; }): Promise<void> {
    await markMeasuredSpan(run);
    const startedAt = performance.now();
    const inFlight: Promise<void>[] = [];
    for (let index = 0; index < cell.messages; index += 1) {
        await sleep(Math.max(0, startedAt + index * (1_000 / cell.messagesPerSecond) - performance.now()));
        inFlight.push(runPacedMessage(run, variant, index));
    }
    await Promise.all(inFlight);
}

/** Admitted on one instance; each recipient's ACK is counted on the instance its index names, as sessions spread. */
async function runPacedMessage(run: MeasuredRun, variant: Variant, index: number): Promise<void> {
    const message = newMessage(run);
    const { instances } = run.cluster;
    expect((await instances[index % RECEIPT_END_INSTANCE_COUNT]!.record.open(message.opening)).right).toBeDefined();
    await Promise.all(RECIPIENTS.map(async (recipientPeerId, recipientIndex) => {
        await sleep(recipientIndex * (ACK_SPREAD_MS / RECIPIENTS.length));
        const instanceIndex = recipientIndex % RECEIPT_END_INSTANCE_COUNT;
        const counted = await instances[instanceIndex]!.record.count({ ...message.opening, recipientPeerId, kind: 'confirmed' });
        expect(counted.left).toBeUndefined();
        const view = counted.right!.view;
        if (view.head.phase === 'open' && view.tally.complete) {
            await endMessage(run, variant, message, instanceIndex);
        }
    }));
    await awaitCommitted(message);
}

async function awaitCommitted(message: MeasuredMessage): Promise<void> {
    await Promise.race([
        message.committed.promise,
        sleep(COMMIT_WAIT_MS).then(() => {
            if (message.committedAt === undefined) {
                throw new Error(`No end of ${message.opening.msgId} committed within ${COMMIT_WAIT_MS} ms`);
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

async function measureRepetition(cell: MeasuredCell, variant: Variant, delayMs: number, repetition: number): Promise<RepetitionResult> {
    const loadAtStart = loadavg()[0]!;
    const run = await openRun({ delayMs, toInstanceSql: (sql) => sql });
    try {
        if (variant === 'app-inbox') {
            run.cluster.instances.forEach(({ appInbox }) => appInbox.start());
        }
        const before = await run.cluster.readRowCounts();
        const startedAt = performance.now();
        if (cell.kind === 'closed') {
            await runClosedCell(run, variant, cell);
        }
        else {
            await runPacedCell(run, variant, cell);
        }
        const finished = [...run.messages.values()];
        const measuredFrom = Math.min(...finished.map(({ decidedAt }) => decidedAt ?? Infinity));
        const wallMs = Math.max(...finished.map(({ committedAt }) => committedAt ?? 0)) -
            (cell.kind === 'closed' ? measuredFrom : startedAt);
        const { statements, transactions } = run.cluster.counts;
        const after = await run.cluster.readRowCounts();
        return {
            cell: cell.name,
            variant,
            delayMs,
            run: repetition,
            messages: finished.length,
            wallMs: round2(wallMs),
            endsPerSecond: round2(finished.length / (wallMs / 1_000)),
            decidedToCommittedMs: summarize(finished.map(({ decidedAt, committedAt }) => (committedAt ?? NaN) - (decidedAt ?? NaN))),
            callMs: summarize(finished.map(({ callMs }) => callMs ?? NaN)),
            endCallsPerMessage: round2(finished.reduce((sum, { endCalls }) => sum + endCalls, 0) / finished.length),
            outcomes: { ...run.outcomes },
            statementsPerMessage: round2(statements / finished.length),
            transactionsPerMessage: round2(transactions / finished.length),
            roundTripsPerMessage: round2((statements + 2 * transactions) / finished.length),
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
        result.cell,
        `+${result.delayMs}`,
        result.variant,
        `run ${result.run}`,
        `${result.endsPerSecond}/s`,
        `decided→committed p50 ${span.p50} p95 ${span.p95} p99 ${span.p99} max ${span.max} ms`,
        `call p50 ${result.callMs.p50} ms`,
        `${result.roundTripsPerMessage} round trips/message`,
        `load ${result.load.atStart}→${result.load.atEnd}`
    ].join(' | ');
}
