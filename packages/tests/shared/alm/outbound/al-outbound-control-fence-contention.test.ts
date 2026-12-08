import { AsyncLocalStorage } from 'node:async_hooks';

import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend
} from '@shared/alm/al-admission-backend.ts';
import type { ALAdmissionWorkWriteContext } from '@shared/alm/al-admission-work-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { createALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ALControlAdmissionCandidate } from '@shared/alm/outbound/compute-al-outbound-control-admission.ts';
import { AL_OUTBOUND_COMMIT_ATTEMPTS, ALOutboundControlAdmission } from '@shared/alm/outbound/control/al-outbound-control-admission.ts';
import { ALWorkLoop } from '@shared/alm/work/al-work-loop.ts';
import type { ALWorkClaim } from '@shared/alm/work/al-work-queue-port.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { BoundedTurnQueue } from '@shared/resilience/bounded-turn-queue.ts';

import { createOutboundMessage, createOutboundTestRuntimeFor } from '../outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../outbound-test-payload.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../../al-control-test-payloads.ts';

/**
 * A probe, not a budget: one held send at its owner, seq 2 of a track whose seq 1 its requesters miss, on a store that
 * costs `opDelayMs` per read and per write, while two requesters renew their gap NACKs about it on the renewal schedule
 * (scaled), a third peer ACKs, and the owner's own lane serves the repair hints, repair sends and ack-timeouts those
 * leave. It records every commit that moves the held message's version, every fence a control admission checks, and
 * when each gap NACK committed, so the counts say which writes a parked control lost to and how often its replay lost
 * again.
 */

interface WriterLabel {
    readonly origin: 'direct' | 'batch';
    readonly label: string;
}

interface VersionMove {
    readonly version: number;
    readonly atMs: number;
    readonly writer: WriterLabel | undefined;
}

interface FenceCheck {
    readonly writer: WriterLabel | undefined;
    readonly control: string;
    readonly expectedVersion: number | undefined;
    readonly currentVersion: number | undefined;
    readonly held: boolean;
}

interface ClaimRun {
    readonly label: string;
    readonly startedAtMs: number;
    endedAtMs: number | undefined;
}

interface ProbeResult {
    readonly opDelayMs: number;
    readonly claimRuns: readonly ClaimRun[];
    readonly windowMs: number;
    readonly fenceChecks: readonly FenceCheck[];
    readonly moves: readonly VersionMove[];
    readonly admissions: readonly ControlAdmissionEvent[];
    readonly arrivals: ReadonlyMap<string, number>;
    readonly drains: readonly DrainEvent[];
    /** How many arrivals the lane's running batch took in a turn; the others it admitted directly. */
    readonly turns: number;
}

type ControlAdmissionEvent = Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'control-admission'; }> & {
    readonly atMs: number;
};
type DrainEvent = Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'effect-drain'; }>;

const writers = new AsyncLocalStorage<WriterLabel>();

/** What a fence row holds: the message's or the sender's version. */
type FenceValue = Readonly<{ version: number; }>;

function decodeFenceValue(value: unknown): FenceValue {
    if (typeof value !== 'object' || value === null || !('version' in value) || typeof value.version !== 'number') {
        throw new TypeError('A fence row holds no version');
    }
    return { version: value.version };
}
const HELD_MSG_RESOURCE = 'held';
const REQUESTERS = ['peer-1', 'peer-2'] as const;
/** The renewal schedule's offsets (request 1 at the gap, then 1 s, 2 s, 4 s after the one before), halved. */
const REQUEST_OFFSETS_MS = [0, 500, 1_500, 3_500] as const;

afterEach(() => vi.restoreAllMocks());

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The map behind a store that pays `opDelayMs` for every read and list, and twice that per write, inside its lock. */
class SlowAdmissionBackend extends InMemoryAdmissionBackend {
    private readonly opDelayMs: number;
    private readonly onFence: (key: string, value: FenceValue, writer: WriterLabel | undefined) => void;

    constructor(
        state: ReturnType<typeof createInMemoryALAdmissionState>,
        nowMs: () => number,
        delay: { readonly opDelayMs: number; readonly onFence: SlowAdmissionBackend['onFence']; }
    ) {
        super(state, nowMs);
        this.opDelayMs = delay.opDelayMs;
        this.onFence = delay.onFence;
    }

    override async read<V>(key: string, decode: Parameters<InMemoryAdmissionBackend['read']>[1]): Promise<V | undefined> {
        await sleep(this.opDelayMs);
        return await super.read(key, decode) as V | undefined;
    }

    override async list<V>(prefix: string, decode: Parameters<InMemoryAdmissionBackend['list']>[1]) {
        await sleep(this.opDelayMs);
        return await super.list(prefix, decode) as Awaited<ReturnType<InMemoryAdmissionBackend['list']>> & V[];
    }

    override async write<T>(
        fn: (tx: ALAdmissionWorkWriteContext) => Promise<T>,
        executionExpiresAtMs: number | null = null
    ): Promise<T> {
        await sleep(this.opDelayMs);
        const fences: [string, FenceValue][] = [];
        const writer = writers.getStore();
        const result = await super.write(async (tx) => {
            const setFence = tx.setFence.bind(tx);
            vi.spyOn(tx, 'setFence').mockImplementation(async (key, value, expireAt) => {
                fences.push([key, decodeFenceValue(value)]);
                return await setFence(key, value, expireAt);
            });
            const written = await fn(tx);
            await sleep(this.opDelayMs);
            return written;
        }, executionExpiresAtMs);
        fences.forEach(([key, value]) => this.onFence(key, value, writer));
        return result;
    }
}

async function runProbe(opDelayMs: number): Promise<ProbeResult> {
    const startedAtMs = Date.now();
    const elapsed = () => Date.now() - startedAtMs;
    const workQueue = new InMemoryQueueBox(undefined, () => Temporal.Now.instant());
    const moves: VersionMove[] = [];
    const earlier = toTrackMessage(1);
    const message = toTrackMessage(2);
    const backend = new SlowAdmissionBackend(
        createInMemoryALAdmissionState(workQueue),
        Date.now,
        {
            opDelayMs,
            onFence: (key, value, writer) => {
                if (key.includes('msg-version') && key.includes(encodeURIComponent(message.id.msgId))) {
                    moves.push({ version: value.version, atMs: elapsed(), writer });
                }
            }
        }
    );
    const admissionStore = createALOutboundAdmissionStore({
        backend,
        nowMs: Date.now,
        namespace: 'fence-contention',
        canonicalScope: 'fence-contention',
        decodePrepared: decodeOutboundTestPayload,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention()
    });
    const fenceChecks: FenceCheck[] = [];
    instrumentFenceChecks(fenceChecks, backend);
    const claimRuns: ClaimRun[] = [];
    instrumentClaimWriters(claimRuns, elapsed);
    const turns = instrumentTurnWriters();
    const admissions: ControlAdmissionEvent[] = [];
    const drains: DrainEvent[] = [];
    const runtime = createOutboundTestRuntimeFor<OutboundTestPayload>({
        stores: { admissionStore, workQueue },
        carrier: 'rtc',
        decodePreparedMessage: decodeOutboundTestPayload,
        planOutgoingMessage: planHeldSend,
        diagnostics: (event) => {
            if (event.kind === 'control-admission') {
                admissions.push({ ...event, atMs: elapsed() });
            }
            if (event.kind === 'effect-drain') {
                drains.push(event);
            }
        },
        sendPreparedMessage: async () => {
            await sleep(opDelayMs);
            return { status: 'sent', submissionAttempted: true };
        }
    });
    expect((await runtime.enqueueIfAbsent(earlier)).verdict).toMatchObject({ kind: 'admitted' });
    const admitted = await runtime.enqueueIfAbsent(message);
    expect(admitted.verdict).toMatchObject({ kind: 'admitted' });
    await waitFor(() => moves.length > 0, 30_000);

    const arrivals = new Map<string, number>();
    const gapStartMs = elapsed();
    const arrivalsDone = Promise.all([
        ...REQUESTERS.flatMap((peerId, peerIndex) =>
            REQUEST_OFFSETS_MS.map(async (offsetMs, index) => {
                await sleep(offsetMs + peerIndex * 150);
                const nack = toGapNack(message, peerId, index + 1);
                arrivals.set(nack.id.msgId, elapsed());
                await writers.run(
                    { origin: 'direct', label: nack.id.msgId },
                    () => runtime.acceptControlMessage(nack, 'peer')
                );
            })
        ),
        (async () => {
            await sleep(200);
            const ack = toAck(message, 'peer-3');
            arrivals.set(ack.id.msgId, elapsed());
            await writers.run({ origin: 'direct', label: ack.id.msgId }, () => runtime.acceptControlMessage(ack, 'peer'));
        })()
    ]);
    await arrivalsDone;
    const expected = [...arrivals.keys()];
    await waitFor(
        () => expected.every((id) => admissions.some((event) => event.msgId === id && event.outcome !== 'pending-control')),
        60_000
    );
    const windowMs = elapsed() - gapStartMs;
    await runtime.dispose();
    return { opDelayMs, claimRuns, windowMs, fenceChecks, moves, admissions, arrivals, drains, turns: turns.count };
}

/** The work loop's private run of one claim, reached through its prototype as a probe of its internals must. */
interface ALWorkLoopRunOne {
    runOne(claim: ALWorkClaim, ...rest: readonly never[]): Promise<object>;
}

/** The control admission's private fence check, reached through its prototype as a probe of its internals must. */
interface ALOutboundControlFenceCheck {
    hasCurrentControlFence(tx: ALAdmissionWorkWriteContext, computed: ALControlAdmissionCandidate): Promise<boolean>;
}

/** Labels every write a batch claim makes with the claim's work kind, read from its effect id. */
function instrumentClaimWriters(claimRuns: ClaimRun[], elapsed: () => number): void {
    const prototype = ALWorkLoop.prototype as never as ALWorkLoopRunOne;
    const runOne = prototype.runOne;
    vi.spyOn(prototype, 'runOne').mockImplementation(function (this: ALWorkLoopRunOne, claim, ...rest) {
        const { payload } = JSON.parse(claim.entry.resource) as { payload: { kind: string; msg?: ALMessage; }; };
        const label = payload.kind === 'admit-control' ? `replay:${payload.msg!.id.msgId}` : payload.kind;
        const run: ClaimRun = { label, startedAtMs: elapsed(), endedAtMs: undefined };
        claimRuns.push(run);
        return writers.run({ origin: 'batch', label }, () => runOne.call(this, claim, ...rest)).finally(() => {
            run.endedAtMs = elapsed();
        });
    });
}

/**
 * A turn runs in the batch's async context, so each keeps the label of the arrival that handed it; counts the turns the
 * batch took.
 */
function instrumentTurnWriters(): { readonly count: number; } {
    const workLoop = ALWorkLoop.prototype;
    const runInTurn = workLoop.runInTurn;
    vi.spyOn(workLoop, 'runInTurn').mockImplementation(function<T> (this: ALWorkLoop, task: () => Promise<T>) {
        return runInTurn.call(this, AsyncLocalStorage.bind(task)) as Promise<T>;
    });
    const queue = BoundedTurnQueue.prototype;
    const offer = queue.offer;
    const taken = { count: 0 };
    vi.spyOn(queue, 'offer').mockImplementation(function<T> (this: BoundedTurnQueue, task: () => Promise<T>) {
        const answer = offer.call(this, task) as Promise<T> | undefined;
        taken.count += answer === undefined ? 0 : 1;
        return answer;
    });
    return taken;
}

/** Records each control's fence check: the version its decision read against the version its write found. */
function instrumentFenceChecks(checks: FenceCheck[], backend: SlowAdmissionBackend): void {
    const prototype = ALOutboundControlAdmission.prototype as never as ALOutboundControlFenceCheck;
    const hasCurrentControlFence = prototype.hasCurrentControlFence;
    vi.spyOn(prototype, 'hasCurrentControlFence').mockImplementation(async function (
        this: ALOutboundControlFenceCheck,
        tx,
        computed
    ) {
        const fence = computed.messageFence!;
        const held = await hasCurrentControlFence.call(this, tx, computed);
        const versionKey = backend.peekKeys().find((key) => key.includes('msg-version') && key.includes(encodeURIComponent(fence.msgId)));
        const current = versionKey === undefined ? undefined : backend.peek(versionKey);
        checks.push({
            writer: writers.getStore(),
            control: writers.getStore()?.label ?? 'unlabelled',
            expectedVersion: fence.expectedVersion,
            currentVersion: (current?.value as { version: number; } | undefined)?.version,
            held
        });
        return held;
    });
}

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
        if (Date.now() > deadline) {
            throw new Error('Probe did not settle in time');
        }
        await sleep(10);
    }
}

function planHeldSend(msg: ALMessage): ALOutboundDispatchPlan<OutboundTestPayload> {
    return {
        msg,
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
        ackTracking: {
            enabled: true,
            mode: 'hop',
            timeoutMs: 1_000,
            maxAttempts: 3,
            expectedPeerIds: ['peer-1', 'peer-2', 'peer-3'],
            nextHopPeerIds: ['peer-1', 'peer-2', 'peer-3']
        },
        repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 16 }
    };
}

/** Seq `seq` of the held send's track: seq 2 is the held send, whose arrival shows its requesters seq 1 missing. */
function toTrackMessage(seq: number): ALMessage {
    const message = createOutboundMessage(seq === 2 ? HELD_MSG_RESOURCE : `${HELD_MSG_RESOURCE}-${seq}`, { ttlMs: 60_000 });
    return { ...message, ordering: { orderingKey: 'held-track', epoch: 0, seq } };
}

/** A requester's gap NACK about the held send, seq 2, naming seq 1 missing: request `gapRequestNumber` of the gap. */
function toGapNack(message: ALMessage, fromPeerId: string, gapRequestNumber: number): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `gap-${fromPeerId}-${gapRequestNumber}`, senderId: fromPeerId, ts: Date.now(), traceId: 'trace-fence-contention' },
        toTestALNackPayload({
            msgId: message.id.msgId,
            fromPeerId,
            toPeerId: message.id.senderId,
            reason: 'gap',
            gapRequestNumber,
            observedAtEpochMs: Date.now(),
            orderingKey: toALOrderingTrackKey(message),
            expectedSeq: 1,
            missingRanges: [{ from: 1, to: 1 }]
        })
    );
}

function toAck(message: ALMessage, fromPeerId: string): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: `ack-${fromPeerId}`, senderId: fromPeerId, ts: Date.now(), traceId: 'trace-fence-contention' },
        toTestALAckPayload({
            ackedMsgId: message.id.msgId,
            originPeerId: message.id.senderId,
            fromPeerId,
            toPeerId: message.id.senderId,
            status: 'accepted',
            observedAtEpochMs: Date.now()
        })
    );
}

interface ProbeSummary {
    readonly opDelayMs: number;
    readonly versionMoves: Record<string, number>;
    readonly directLost: number;
    readonly directTotal: number;
    /** The arrivals whose every in-call attempt lost, so they parked. */
    readonly directParked: number;
    /** The mean claim time of one control replay, its repair authority read included. */
    readonly replayClaimMsMean: number;
    readonly lostTo: Record<string, number>;
    readonly replayRuns: number;
    readonly replayLost: number;
    readonly replayLostTo: Record<string, number>;
    readonly gapCommitLatencyMs: Record<string, number>;
    readonly gapRuns: Record<string, string>;
    readonly longestDrainMs: number;
    readonly windowMs: number;
    readonly claimBusyMs: number;
    readonly claimMsByKind: Record<string, number>;
    readonly parkToFirstReplayMs: Record<string, number>;
    readonly replayOrder: string;
    readonly expeditedClaims: number;
    readonly turns: number;
}

/** Which committed writes a lost fence check stood behind: every move after its expected version up to the current one. */
function toLostTo(check: FenceCheck, moves: readonly VersionMove[]): string[] {
    return moves
        .filter((move) => move.version > (check.expectedVersion ?? 0) && move.version <= (check.currentVersion ?? 0))
        .map((move) => toKind(move.writer));
}

function toKind(writer: WriterLabel | undefined): string {
    const label = writer?.label;
    if (label === undefined) {
        return 'none:first-dispatch';
    }
    if (label.startsWith('replay:')) {
        return label.includes('ack-') ? 'batch:replay-ack' : 'batch:replay-gap-nack';
    }
    if (writer!.origin === 'batch') {
        return `batch:${label}`;
    }
    return label.startsWith('gap-') ? 'direct:gap-nack' : 'direct:ack';
}

function toClaimMsByKind(runs: readonly ClaimRun[]): Record<string, number> {
    const totals: Record<string, number> = {};
    runs.forEach((run) => {
        const kind = run.label.startsWith('replay:') ? 'admit-control' : run.label;
        totals[kind] = (totals[kind] ?? 0) + ((run.endedAtMs ?? run.startedAtMs) - run.startedAtMs);
    });
    return totals;
}

function toReplayClaimMsMean(runs: readonly ClaimRun[]): number {
    const replays = runs.filter((run) => run.label.startsWith('replay:'));
    const totalMs = replays.reduce((sum, run) => sum + ((run.endedAtMs ?? run.startedAtMs) - run.startedAtMs), 0);
    return replays.length === 0 ? 0 : Math.round(totalMs / replays.length);
}

/** From a control's parked direct verdict to the start of the first claim that replays it. */
function toParkToFirstReplayMs(result: ProbeResult): Record<string, number> {
    const waits: Record<string, number> = {};
    for (const event of result.admissions) {
        if (event.admission !== 'direct' || event.outcome !== 'pending-control') {
            continue;
        }
        const replay = result.claimRuns.find((run) => run.label === `replay:${event.msgId}`);
        waits[event.msgId] = replay === undefined ? -1 : replay.startedAtMs - event.atMs;
    }
    return waits;
}

/** When each control that parked was answered `pending-control` on its arrival. */
function toParkTimes(result: ProbeResult): ReadonlyMap<string, number> {
    return new Map(
        result.admissions.flatMap((event) => event.admission === 'direct' && event.outcome === 'pending-control' ? [[event.msgId, event.atMs] as const] : [])
    );
}

/** The controls in the order their first expedited replay ran. */
function toFirstExpeditedRuns(result: ProbeResult): readonly string[] {
    return [...new Set(result.admissions.flatMap((event) => event.admission === 'expedited' ? [event.msgId] : []))];
}

function count(values: readonly string[]): Record<string, number> {
    const counts: Record<string, number> = {};
    values.forEach((value) => {
        counts[value] = (counts[value] ?? 0) + 1;
    });
    return counts;
}

function summarize(result: ProbeResult): ProbeSummary {
    const direct = result.fenceChecks.filter((check) => check.writer?.origin === 'direct');
    const replays = result.fenceChecks.filter((check) => check.writer?.origin === 'batch');
    const gapCommitLatencyMs: Record<string, number> = {};
    const gapRuns: Record<string, string> = {};
    for (const [msgId, arrivedAtMs] of result.arrivals) {
        const events = result.admissions.filter((event) => event.msgId === msgId);
        const settled = events.find((event) => event.outcome !== 'pending-control');
        gapCommitLatencyMs[msgId] = settled === undefined ? -1 : settled.atMs - arrivedAtMs;
        gapRuns[msgId] = events.map((event) => `${event.admission}${event.run ?? ''}:${event.outcome === 'pending-control' ? 'P' : event.outcome}`).join(' ');
    }
    return {
        opDelayMs: result.opDelayMs,
        versionMoves: count(result.moves.map((move) => toKind(move.writer))),
        directTotal: direct.length,
        directLost: direct.filter((check) => !check.held).length,
        directParked: toParkTimes(result).size,
        replayClaimMsMean: toReplayClaimMsMean(result.claimRuns),
        lostTo: count(direct.filter((check) => !check.held).flatMap((check) => toLostTo(check, result.moves))),
        replayRuns: replays.length,
        replayLost: replays.filter((check) => !check.held).length,
        replayLostTo: count(replays.filter((check) => !check.held).flatMap((check) => toLostTo(check, result.moves))),
        gapCommitLatencyMs,
        gapRuns,
        longestDrainMs: Math.max(0, ...result.drains.map((drain) => drain.durationMs)),
        windowMs: result.windowMs,
        claimBusyMs: result.claimRuns.reduce((sum, run) => sum + ((run.endedAtMs ?? run.startedAtMs) - run.startedAtMs), 0),
        claimMsByKind: toClaimMsByKind(result.claimRuns),
        parkToFirstReplayMs: toParkToFirstReplayMs(result),
        replayOrder: result.claimRuns.filter((run) => run.label.startsWith('replay:')).map((run) =>
            `${run.label.slice('replay:gap-'.length)}@${run.startedAtMs}`
        ).join(' '),
        expeditedClaims: result.drains.reduce((sum, drain) => sum + drain.expeditedCount, 0),
        turns: result.turns
    };
}

describe('AL outbound control fence contention on a slow store (probe)', () => {
    it.each((process.env.FENCE_PROBE_DELAYS ?? '0,5,20,50,100,200').split(',').map(Number))(
        'measures the held message\'s fence losses at %i ms per store operation',
        async (opDelayMs) => {
            const result = await runProbe(opDelayMs);
            const summary = summarize(result);
            process.stdout.write(`[fence-contention] ${JSON.stringify(summary)}\n`);

            // Every fence a control lost stood behind a commit that moved the message's version after its decision read.
            for (const check of result.fenceChecks.filter((fence) => !fence.held)) {
                expect(toLostTo(check, result.moves).length, JSON.stringify(check)).toBeGreaterThan(0);
            }
            // On a slow store the arrivals meet the lane's running batch, which admits them in its turns between two of
            // its claims instead of beside them (P4).
            // There the batch is the only other writer of the held message, so no arrival loses all its attempts and
            // parks. On a faster store an arrival can find no batch running, admit directly, and lose to a batch that
            // starts beside it.
            if (opDelayMs >= 50) {
                expect(summary.turns).toBeGreaterThan(0);
                expect(summary.directParked).toBe(0);
            }
            // An arrival parks only once all its in-call attempts lost, so it lost at least that many fences or work
            // checks; each parked control is replayed (F2).
            expect(summary.directParked * AL_OUTBOUND_COMMIT_ATTEMPTS).toBeLessThanOrEqual(summary.directTotal);
            expect(summary.directParked === 0 || summary.replayRuns > 0).toBe(true);
            // Every gap request and the ACK settle in the end; none is lost.
            expect(Object.values(summary.gapCommitLatencyMs).every((latency) => latency >= 0)).toBe(true);
            // Expedited replays run oldest first: each control's first expedited run follows the park order (F1).
            const parks = toParkTimes(result);
            const expeditedOrder = toFirstExpeditedRuns(result);
            expect(expeditedOrder).toEqual([...expeditedOrder].sort((left, right) => parks.get(left)! - parks.get(right)!));
        },
        180_000
    );
});
