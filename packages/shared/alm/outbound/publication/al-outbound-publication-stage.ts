import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type {
    ALPublicationDrainBudget,
    ALPublicationPolicy
} from '../../../al-contracts/publication/al-publication-policy.ts';
import type {
    ALPublicationStageLimit,
    ALPublicationStageLimits
} from '../../../al-contracts/publication/al-publication-stage-limits.ts';
import { toALPublicationLaneKey } from '../../../al-contracts/publication/to-al-publication-stream-key.ts';
import { retainNewest } from '../../../cache/retain-newest.ts';
import { settleAllInOrder } from '../../../resilience/settle-all-in-order.ts';
import { computeMissedCadenceCount, computeNextCadenceAtMs } from '../../../resilience/timing/cadence.ts';
import { toError } from '../../../resilience/to-error.ts';
import type { InboxOutboxEngine } from '../../../services/inbox-outbox-engine.ts';
import type {
    ALDeliveryAdmissionVerdict,
    ALDeliverySettlement,
    ALDeliverySettlementSink
} from '../../delivery/al-delivery-lifecycle.ts';
import {
    writeALOutboundRuntimeDiagnostic,
    type ALOutboundMessageRuntime,
    type ALOutboundRuntimeDiagnosticsEvent,
    type ALOutboundRuntimeDiagnosticsSink
} from '../al-outbound-message-runtime.ts';
import {
    ALOutboundPublicationLedger,
    toIdleALOutboundPublicationLedgerReport,
    type ALOutboundPublicationLedgerReport
} from './al-outbound-publication-ledger.ts';
import type { ALOutboundStagedPublication } from './al-outbound-staged-publication.ts';
import { computeALPublicationHandOver } from './compute-al-publication-hand-over.ts';
import {
    computeALPublicationReconfiguration,
    isSameALPublicationPolicy,
    type ALPublicationSupersession
} from './compute-al-publication-reconfiguration.ts';
import {
    computeALPublicationSelection,
    type ALPublicationSelection
} from './compute-al-publication-selection.ts';

export interface ALOutboundPublicationLaneReport {
    readonly laneKey: string;
    readonly policy: ALPublicationPolicy;
    /** Undefined for an idle lane: the next value staged on it opens an opportunity at once. */
    readonly nextOpportunityAtMs: number | undefined;
    readonly staged: number;
    readonly streams: number;
}

export interface ALOutboundPublicationStageReport extends ALOutboundPublicationLedgerReport {
    readonly lanes: number;
}

/** What a stage under `limits` reports before it holds or settled anything: a connect that staged no live value yet. */
export function toIdleALOutboundPublicationStageReport(
    limits: ALPublicationStageLimits
): ALOutboundPublicationStageReport {
    return { lanes: 0, ...toIdleALOutboundPublicationLedgerReport(limits) };
}

/** One value's outcome on the stage, with a capacity refusal's limit, as its `publication-staging` event states it. */
type ALPublicationStagingFact = Pick<
    Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'publication-staging'; }>,
    'outcome' | 'limit'
>;

const NEWER_VALUE_DETAIL = 'A newer live value of the stream displaced it before its opportunity.';
const SHRUNK_RETENTION_DETAIL = 'The live channel\'s retention shrank, and newer values of the stream displaced it.';

const DISPOSED_VERDICT: ALDeliveryAdmissionVerdict = {
    kind: 'skipped',
    reason: 'disposed',
    detail: 'The publication stage is disposed.'
};

/** How many streams have a place in one lane; past it, the first one that holds nothing loses its place. */
const MAX_KEPT_TURNS = 1_024;

/** How long a lane that a limit of the session refused counts on being told of the next refusal (D1381). */
const TOLD_OF_LIMIT_MS = 10_000;

/**
 * One live channel's staged values, each stream's oldest first. `streams` is the order of their turns (D478, D1381): a
 * stream joins at the end when it is first staged, and goes back to the end once an opportunity used its turn. One whose
 * values expired or were cancelled before that, or that a limit of the session or the stage's limit of streams refused,
 * keeps its place and holds nothing there until it is staged again.
 */
interface ALOutboundPublicationLane<TContext> {
    readonly laneKey: string;
    policy: ALPublicationPolicy;
    readonly streams: Map<string, readonly ALOutboundStagedPublication<TContext>[]>;
    lastOpportunityAtMs: number | undefined;
    nextOpportunityAtMs: number | undefined;
    /** The last opportunity a limit of the session refused a value of. */
    limitRefusedAtMs: number | undefined;
    /** Where among the streams of a selection the next spread hand-over starts, from 0 up to but not including 1. */
    spread: number;
}

interface ALPublicationOpportunity<TContext> {
    readonly dueAtMs: number | undefined;
    readonly atMs: number;
    readonly selection: ALPublicationSelection<ALOutboundStagedPublication<TContext>>;
}

export namespace ALOutboundPublicationStage {
    export interface Input<TContext> {
        readonly taskId: string;
        readonly queueEngine: InboxOutboxEngine;
        /** The epoch-millisecond integer clock `queueEngine` schedules by: lanes are due and handed to `wakeAt` on it. */
        readonly clock: ALOutboundMessageRuntime.Clock;
        /**
         * Admits the values one opportunity selected, and answers those a limit of the session refused
         * (`isALDeliverySessionLimitRefusal`), whose streams keep their turn. It rejects only when it admitted none of
         * them, and the stage then settles each `failed`; once a value enters admission, its carrier settles that
         * value's outcome.
         */
        readonly submit: (
            selected: readonly ALOutboundStagedPublication<TContext>[]
        ) => Promise<readonly ALOutboundStagedPublication<TContext>[]>;
        readonly settle: ALDeliverySettlementSink;
        readonly diagnostics: ALOutboundRuntimeDiagnosticsSink;
        /** What the stage holds at once across its lanes (D477). */
        readonly limits: ALPublicationStageLimits;
    }

    export interface StageInput<TContext> {
        readonly msg: ALMessage;
        /**
         * `toALPublicationStreamKey(msg)`, which the caller computed once for the envelope's `supersedenceKey`: the
         * digest is the costliest step of staging a value with a wide audience, so the stage never computes it again.
         */
        readonly streamKey: string;
        readonly carrier: ALDeliveryCarrier;
        readonly policy: ALPublicationPolicy;
        readonly bytes: number;
        readonly context: TContext;
    }

    export type StageResult =
        | Readonly<{ kind: 'staged'; displacedMsgId: string | undefined; }>
        /** The caller settles a refusal as the value's admission verdict: the stage never opened the value. */
        | Readonly<{ kind: 'refused'; reason: 'oversized'; detail: string; }>
        | Readonly<{ kind: 'refused'; reason: 'capacity'; limit: ALPublicationStageLimit; detail: string; }>;
}

/**
 * Paces live publications before admission (D469, D470): it holds the newest values of each stream per lane and
 * hands each lane's selection to `submit` at that lane's opportunities. It never sends and never admits.
 */
export class ALOutboundPublicationStage<TContext> {
    private readonly input: ALOutboundPublicationStage.Input<TContext>;
    private readonly lanes = new Map<string, ALOutboundPublicationLane<TContext>>();
    private readonly ledger: ALOutboundPublicationLedger;
    private disposed = false;
    /** The passes run one at a time, whether the engine's task or a staging on a due lane started them. */
    private opportunities: Promise<void> = Promise.resolve();
    /** Whether a pass a staging opened has yet to start, behind the pass that runs now. */
    private openedPassWaits = false;

    constructor(input: ALOutboundPublicationStage.Input<TContext>) {
        this.input = input;
        this.ledger = new ALOutboundPublicationLedger(input.limits);
        input.queueEngine.includeTask(input.taskId, {
            name: input.taskId,
            maxConcurrency: () => 1,
            isWork: () => this.hasDueLane(this.input.clock.nowMs()),
            runnable: () => this.runSerializedOpportunities(),
            ongoingTasks: []
        });
    }

    /**
     * The caller stages only a value whose deadline is still ahead, as its admission refusal guarantees (D471): an
     * expired one would displace a live value of its stream and then expire at the boundary. The ledger reads the
     * stream as retention would leave it, so a value that displaces the oldest of its stream frees that one's share. At
     * the limit of streams, a stream takes the place of one of its lane whose turn is later; otherwise it is refused and
     * keeps its turn, so the streams past the limit are served too (D1381).
     */
    stage(input: ALOutboundPublicationStage.StageInput<TContext>): ALOutboundPublicationStage.StageResult {
        this.assertStageOpen();
        const laneKey = toALPublicationLaneKey(input.msg);
        const lane = this.lanes.get(laneKey) ?? createIdleLane<TContext>(laneKey, input.policy);
        this.reconfigureLane(lane, input.policy);
        const publication = toStagedPublication(input, laneKey, this.input.clock.nowMs());
        const previous = lane.streams.get(publication.streamKey) ?? [];
        const { retained, displaced } = retainNewest([...previous, publication], lane.policy.retainNewest);
        const yielding = this.ledger.resolveRefusal({ previous, next: retained })?.limit === 'streams'
            ? findYieldingStream(lane.streams, publication.streamKey)
            : undefined;
        const refusal = resolveStageRefusal(
            lane,
            publication,
            this.ledger.resolveRefusal({ previous: yielding?.values ?? previous, next: retained })
        );
        if (refusal !== undefined) {
            if (refusal.reason === 'capacity' && refusal.limit === 'streams') {
                this.writeStream(lane, publication.streamKey, previous);
            }
            this.recordOutcome(publication, publication.stagedAtMs, toRefusedOutcome(refusal));
            return refusal;
        }
        this.lanes.set(laneKey, lane);
        if (yielding !== undefined) {
            this.writeStream(lane, yielding.streamKey, []);
        }
        this.writeStream(lane, publication.streamKey, retained);
        this.recordOutcome(publication, publication.stagedAtMs, { outcome: 'staged' });
        this.input.settle(toStagedSettlement(publication));
        this.settleSuperseded(
            displaced.map((value) => ({ displaced: value, replacement: publication })),
            publication.stagedAtMs,
            NEWER_VALUE_DETAIL
        );
        this.settleYielded(yielding?.values ?? [], publication.stagedAtMs);
        this.openLane(lane, publication.stagedAtMs);
        return { kind: 'staged', displacedMsgId: displaced[0]?.msgId };
    }

    /** One lane's schedule and holdings; only the tests read it, and the usage report reads `readReport`. */
    readLane(laneKey: string): ALOutboundPublicationLaneReport | undefined {
        const lane = this.lanes.get(laneKey);
        if (lane === undefined) {
            return undefined;
        }
        const streams = [...lane.streams.values()].filter((stream) => stream.length > 0);
        return {
            laneKey,
            policy: lane.policy,
            nextOpportunityAtMs: lane.nextOpportunityAtMs,
            staged: streams.reduce((count, stream) => count + stream.length, 0),
            streams: streams.length
        };
    }

    /** Settles a value the stage still holds `cancelled`; a value an opportunity selected is its carrier's to cancel. */
    cancel(msgId: string): boolean {
        const found = findStagedPublication(this.lanes.values(), msgId);
        if (found === undefined) {
            return false;
        }
        const { lane, publication } = found;
        const stream = lane.streams.get(publication.streamKey) ?? [];
        this.writeStream(lane, publication.streamKey, stream.filter((value) => value.msgId !== msgId));
        const atMs = this.input.clock.nowMs();
        this.recordOutcome(publication, atMs, { outcome: 'cancelled' });
        this.input.settle({
            kind: 'cancelled',
            msgId,
            carrier: publication.carrier,
            atMs,
            traceId: publication.traceId
        });
        return true;
    }

    readReport(): ALOutboundPublicationStageReport {
        return { lanes: this.lanes.size, ...this.ledger.readReport() };
    }

    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.input.queueEngine.excludeTask(this.input.taskId);
        const atMs = this.input.clock.nowMs();
        const staged = [...this.lanes.values()].flatMap((lane) => [...lane.streams.values()].flat());
        this.lanes.forEach((lane) =>
            [...lane.streams.keys()].forEach((streamKey) => this.writeStream(lane, streamKey, []))
        );
        this.lanes.clear();
        staged.forEach((publication) => this.settleAdmission(publication, atMs, DISPOSED_VERDICT));
    }

    /**
     * The one write of a stream's values, so the ledger's totals are always the streams' contents; it moves no turn. A
     * stream new to the lane joins at the end, and only then can the lane pass `MAX_KEPT_TURNS`.
     */
    private writeStream(
        lane: ALOutboundPublicationLane<TContext>,
        streamKey: string,
        values: readonly ALOutboundStagedPublication<TContext>[]
    ): void {
        this.ledger.recordStreamChange({ previous: lane.streams.get(streamKey) ?? [], next: values });
        if (!lane.streams.has(streamKey) && lane.streams.size >= MAX_KEPT_TURNS) {
            forgetFirstEmptyStream(lane.streams);
        }
        lane.streams.set(streamKey, values);
    }

    /** Each stream goes to the end with what it still holds, in the order served, unless its place was forgotten. */
    private endTurns(lane: ALOutboundPublicationLane<TContext>, streamKeys: ReadonlySet<string>): void {
        for (const streamKey of streamKeys) {
            const values = lane.streams.get(streamKey);
            if (values !== undefined) {
                lane.streams.delete(streamKey);
                lane.streams.set(streamKey, values);
            }
        }
    }

    /** A send whose policy differs from its lane's reconfigures the lane before its value is staged (D479). */
    private reconfigureLane(lane: ALOutboundPublicationLane<TContext>, policy: ALPublicationPolicy): void {
        if (isSameALPublicationPolicy(lane.policy, policy)) {
            return;
        }
        const atMs = this.input.clock.nowMs();
        const streamKeys = [...lane.streams.keys()];
        const reconfiguration = computeALPublicationReconfiguration({
            streams: [...lane.streams.values()],
            policy,
            lastOpportunityAtMs: lane.lastOpportunityAtMs,
            nextOpportunityAtMs: lane.nextOpportunityAtMs,
            nowMs: atMs
        });
        lane.policy = policy;
        lane.nextOpportunityAtMs = reconfiguration.nextOpportunityAtMs;
        streamKeys.forEach((streamKey, index) =>
            this.writeStream(lane, streamKey, reconfiguration.remaining[index] ?? [])
        );
        this.settleSuperseded(reconfiguration.superseded, atMs, SHRUNK_RETENTION_DETAIL);
        reconfiguration.oversized.forEach((publication) =>
            this.settleRefused(publication, atMs, {
                kind: 'refused',
                reason: 'oversized',
                detail: toOversizedDetail(publication.bytes, policy.drain.bytes)
            })
        );
        this.wakeAtNextOpportunity();
    }

    private settleSuperseded(
        supersessions: readonly ALPublicationSupersession<ALOutboundStagedPublication<TContext>>[],
        atMs: number,
        detail: string
    ): void {
        supersessions.forEach(({ displaced, replacement }) => {
            this.recordOutcome(displaced, atMs, { outcome: 'superseded' });
            this.input.settle({
                kind: 'superseded',
                msgId: displaced.msgId,
                carrier: displaced.carrier,
                atMs,
                replacementMsgId: replacement.msgId,
                detail,
                traceId: replacement.traceId
            });
        });
    }

    /** Counts one value's outcome and states it as a payload-free diagnostic, under the value's own trace (D480). */
    private recordOutcome(
        publication: ALOutboundStagedPublication<TContext>,
        atMs: number,
        outcome: ALPublicationStagingFact
    ): void {
        this.ledger.count(outcome.outcome, 1);
        writeALOutboundRuntimeDiagnostic(this.input.diagnostics, {
            kind: 'publication-staging',
            laneKey: publication.laneKey,
            msgId: publication.msgId,
            traceId: publication.traceId,
            atMs,
            ...outcome
        });
    }

    /** Its owner drops a disposed stage in the same synchronous step, so a later stage() is a wiring defect. */
    private assertStageOpen(): void {
        if (this.disposed) {
            throw new Error('The publication stage is disposed.');
        }
    }

    /**
     * A value staged on a due lane, idle (D469) or past its boundary (D1248), waits for no engine round: a round ends only
     * once every task's readiness probe has answered, which for a durable lane reads storage. The stage runs the pass
     * itself, after the staging returns; the engine retains it, so a failure is reported and `stop` joins it as for its
     * own runnable. A pass serves every lane due when it starts, so one that has yet to start serves this value too.
     */
    private openDueOpportunities(): void {
        if (this.openedPassWaits) {
            return;
        }
        this.openedPassWaits = true;
        this.input.queueEngine.retainSettlingWork(
            this.input.taskId,
            this.runSerializedOpportunities(() => {
                this.openedPassWaits = false;
            })
        );
    }

    private runSerializedOpportunities(onStart?: () => void): Promise<void> {
        const run = this.opportunities.then(() => {
            onStart?.();
            return this.runDueOpportunities();
        });
        this.opportunities = run.catch(() => undefined);
        return run;
    }

    /** Schedules a lane that was idle, and opens its opportunity at once when it is due. */
    private openLane(lane: ALOutboundPublicationLane<TContext>, atMs: number): void {
        if (lane.nextOpportunityAtMs === undefined) {
            this.scheduleLane(lane, atMs);
        }
        if (isLaneDue(lane, atMs)) {
            this.openDueOpportunities();
        }
    }

    private hasDueLane(nowMs: number): boolean {
        return [...this.lanes.values()].some((lane) => isLaneDue(lane, nowMs));
    }

    /**
     * The due lanes of a pass submit concurrently (P12): one lane's slow or failing submit holds no other lane of the
     * same pass. The pass ends once every lane has settled, a failure included.
     */
    private async runDueOpportunities(): Promise<void> {
        const dueLanes = [...this.lanes.values()].filter((lane) => isLaneDue(lane, this.input.clock.nowMs()));
        await settleAllInOrder(dueLanes.map((lane) => this.runOpportunity(lane)), () => false);
        if (this.disposed) {
            return;
        }
        this.wakeAtNextOpportunity();
    }

    private wakeAtNextOpportunity(): void {
        const nextOpportunities = [...this.lanes.values()].flatMap((lane) => lane.nextOpportunityAtMs ?? []);
        this.input.queueEngine.wakeAt(
            this.input.taskId,
            nextOpportunities.length === 0 ? undefined : Math.min(...nextOpportunities)
        );
    }

    /** A lane its last opportunity emptied stays scheduled for one more boundary, so a value staged meanwhile waits. */
    private async runOpportunity(lane: ALOutboundPublicationLane<TContext>): Promise<void> {
        if ([...lane.streams.values()].every((stream) => stream.length === 0)) {
            lane.nextOpportunityAtMs = undefined;
            return;
        }
        const dueAtMs = lane.nextOpportunityAtMs;
        const atMs = this.input.clock.nowMs();
        const streamKeys = [...lane.streams.keys()];
        const selection = computeALPublicationSelection({
            streams: [...lane.streams.values()],
            drain: lane.policy.drain,
            nowMs: atMs
        });
        streamKeys.forEach((streamKey, index) => this.writeStream(lane, streamKey, selection.remaining[index] ?? []));
        selection.expired.forEach((publication) => this.settleExpired(publication, atMs));
        const deferred = selection.remaining.reduce((count, stream) => count + stream.length, 0);
        this.ledger.count('deferred', deferred);
        this.recordSelection(lane, { dueAtMs, atMs, selection });
        lane.lastOpportunityAtMs = atMs;
        this.scheduleLane(lane, atMs);
        const handedOver = this.toHandOver(lane, selection.selected, atMs);
        const refusedAtLimit = await this.submitSelected(handedOver, atMs, lane.policy.drain);
        if (this.disposed) {
            return;
        }
        if (refusedAtLimit.length > 0) {
            lane.limitRefusedAtMs = atMs;
        }
        this.endTurns(
            lane,
            new Set(
                selection.selected.filter((value) => !refusedAtLimit.includes(value)).map(({ streamKey }) => streamKey)
            )
        );
        writeALOutboundRuntimeDiagnostic(this.input.diagnostics, {
            kind: 'publication-opportunity',
            laneKey: lane.laneKey,
            atMs,
            selected: selection.selected.length,
            deferred,
            expired: selection.expired.length,
            bytes: computeBytes(selection.selected)
        });
    }

    /**
     * A lane that is told what a limit refused hands over in the order of the turns, which that answer keeps fair. Any
     * other lane starts at another stream each time, because the WS server may refuse the tail unheard.
     */
    private toHandOver(
        lane: ALOutboundPublicationLane<TContext>,
        selected: readonly ALOutboundStagedPublication<TContext>[],
        atMs: number
    ): readonly ALOutboundStagedPublication<TContext>[] {
        if (lane.limitRefusedAtMs !== undefined && atMs - lane.limitRefusedAtMs < TOLD_OF_LIMIT_MS) {
            return selected;
        }
        const { ordered, nextSpread } = computeALPublicationHandOver({ selected, spread: lane.spread });
        lane.spread = nextSpread;
        return ordered;
    }

    private recordSelection(
        lane: ALOutboundPublicationLane<TContext>,
        opportunity: ALPublicationOpportunity<TContext>
    ): void {
        const { dueAtMs, atMs, selection } = opportunity;
        this.ledger.recordSelection({
            atMs,
            stagedAtMs: selection.selected.map((publication) => publication.stagedAtMs),
            missedOpportunities: dueAtMs === undefined ? 0 : computeMissedCadenceCount({
                boundaryAtMs: Math.max(dueAtMs, computeOldestStagedAtMs(selection) ?? dueAtMs),
                cadenceMs: lane.policy.cadenceMs,
                nowMs: atMs
            })
        });
    }

    /**
     * Answers the values a limit of the session refused. The submission figures time the selection to its admission
     * settling: a submit settles at carrier admission.
     */
    private async submitSelected(
        selected: readonly ALOutboundStagedPublication<TContext>[],
        atMs: number,
        drain: ALPublicationDrainBudget
    ): Promise<readonly ALOutboundStagedPublication<TContext>[]> {
        if (selected.length === 0) {
            return [];
        }
        this.ledger.count('admitted', selected.length);
        let failure: Error | undefined;
        let refusedAtLimit: readonly ALOutboundStagedPublication<TContext>[] = [];
        try {
            refusedAtLimit = await this.input.submit(selected);
        }
        catch (error) {
            failure = toError(error);
        }
        const settledAtMs = this.input.clock.nowMs();
        if (failure !== undefined) {
            const verdict: ALDeliveryAdmissionVerdict = { kind: 'failed', detail: failure.message };
            selected.forEach((publication) => this.settleAdmission(publication, settledAtMs, verdict));
        }
        if (!this.disposed) {
            this.ledger.recordSubmission({
                atMs,
                settledAtMs,
                selected: selected.length,
                selectedBytes: computeBytes(selected),
                drain
            });
        }
        return refusedAtLimit;
    }

    private scheduleLane(lane: ALOutboundPublicationLane<TContext>, nowMs: number): void {
        lane.nextOpportunityAtMs = computeNextCadenceAtMs({
            lastAtMs: lane.lastOpportunityAtMs,
            cadenceMs: lane.policy.cadenceMs,
            nowMs
        });
    }

    private settleExpired(publication: ALOutboundStagedPublication<TContext>, atMs: number): void {
        this.recordOutcome(publication, atMs, { outcome: 'expired' });
        this.input.settle({
            kind: 'expired',
            msgId: publication.msgId,
            carrier: publication.carrier,
            atMs,
            detail: 'The deadline passed while the value was staged.',
            traceId: publication.traceId
        });
    }

    /** Settles what a stream held when it gave its place to one whose turn comes first. */
    private settleYielded(values: readonly ALOutboundStagedPublication<TContext>[], atMs: number): void {
        const detail = `A stream whose turn comes first took the place, at the stage's limit of ` +
            `${this.input.limits.maxStreams} streams.`;
        values.forEach((value) =>
            this.settleRefused(value, atMs, { kind: 'refused', reason: 'capacity', limit: 'streams', detail })
        );
    }

    /** Refuses a value the stage had staged, so the stage settles it; `stage` answers any other refusal to its caller. */
    private settleRefused(
        publication: ALOutboundStagedPublication<TContext>,
        atMs: number,
        refusal: Extract<ALOutboundPublicationStage.StageResult, { kind: 'refused'; }>
    ): void {
        this.recordOutcome(publication, atMs, toRefusedOutcome(refusal));
        this.settleAdmission(publication, atMs, refusal);
    }

    private settleAdmission(
        publication: ALOutboundStagedPublication<TContext>,
        atMs: number,
        verdict: ALDeliveryAdmissionVerdict
    ): void {
        this.input.settle({
            kind: 'admission',
            msgId: publication.msgId,
            carrier: publication.carrier,
            atMs,
            verdict,
            trackedReceiptAlgo: 'none',
            traceId: publication.traceId
        });
    }
}

function computeOldestStagedAtMs<TContext>(
    selection: ALPublicationSelection<ALOutboundStagedPublication<TContext>>
): number | undefined {
    let oldest: number | undefined;
    for (const held of [selection.selected, ...selection.remaining]) {
        for (const publication of held) {
            if (oldest === undefined || publication.stagedAtMs < oldest) {
                oldest = publication.stagedAtMs;
            }
        }
    }
    return oldest;
}

function computeBytes<TContext>(publications: readonly ALOutboundStagedPublication<TContext>[]): number {
    return publications.reduce((bytes, publication) => bytes + publication.bytes, 0);
}

function createIdleLane<TContext>(laneKey: string, policy: ALPublicationPolicy): ALOutboundPublicationLane<TContext> {
    return {
        laneKey,
        policy,
        streams: new Map(),
        lastOpportunityAtMs: undefined,
        nextOpportunityAtMs: undefined,
        limitRefusedAtMs: undefined,
        spread: 0
    };
}

function isLaneDue<TContext>(lane: ALOutboundPublicationLane<TContext>, nowMs: number): boolean {
    return lane.nextOpportunityAtMs !== undefined && lane.nextOpportunityAtMs <= nowMs;
}

/** The stream whose turn is last of those that hold values, unless the turn of `streamKey` is later still. */
function findYieldingStream<TContext>(
    streams: ALOutboundPublicationLane<TContext>['streams'],
    streamKey: string
): { streamKey: string; values: readonly ALOutboundStagedPublication<TContext>[]; } | undefined {
    if (!streams.has(streamKey)) {
        return undefined;
    }
    const last = [...streams].findLast(([key, values]) => key === streamKey || values.length > 0);
    return last === undefined || last[0] === streamKey ? undefined : { streamKey: last[0], values: last[1] };
}

function forgetFirstEmptyStream<TContext>(streams: ALOutboundPublicationLane<TContext>['streams']): void {
    for (const [streamKey, values] of streams) {
        if (values.length === 0) {
            streams.delete(streamKey);
            return;
        }
    }
}

/** The drain budget bounds one value before the ledger's limits do: a value no opportunity could select is oversized. */
function resolveStageRefusal<TContext>(
    lane: ALOutboundPublicationLane<TContext>,
    publication: ALOutboundStagedPublication<TContext>,
    ledgerRefusal: ALOutboundPublicationLedger.Refusal | undefined
): Extract<ALOutboundPublicationStage.StageResult, { kind: 'refused'; }> | undefined {
    if (publication.bytes > lane.policy.drain.bytes) {
        return {
            kind: 'refused',
            reason: 'oversized',
            detail: toOversizedDetail(publication.bytes, lane.policy.drain.bytes)
        };
    }
    return ledgerRefusal === undefined ? undefined : { kind: 'refused', reason: 'capacity', ...ledgerRefusal };
}

function toRefusedOutcome(
    refusal: Extract<ALOutboundPublicationStage.StageResult, { kind: 'refused'; }>
): ALPublicationStagingFact {
    return refusal.reason === 'capacity' ? { outcome: 'refused', limit: refusal.limit } : { outcome: 'refused' };
}

function toOversizedDetail(bytes: number, drainBytes: number): string {
    return `A live value of ${bytes} bytes exceeds the drain budget of ${drainBytes}.`;
}

function findStagedPublication<TContext>(
    lanes: Iterable<ALOutboundPublicationLane<TContext>>,
    msgId: string
): { lane: ALOutboundPublicationLane<TContext>; publication: ALOutboundStagedPublication<TContext>; } | undefined {
    for (const lane of lanes) {
        const publication = [...lane.streams.values()].flat().find((value) => value.msgId === msgId);
        if (publication !== undefined) {
            return { lane, publication };
        }
    }
    return undefined;
}

/** A message without a deadline never expires on the stage, as admission reads it. */
function toStagedPublication<TContext>(
    input: ALOutboundPublicationStage.StageInput<TContext>,
    laneKey: string,
    stagedAtMs: number
): ALOutboundStagedPublication<TContext> {
    return {
        msg: input.msg,
        msgId: input.msg.id.msgId,
        traceId: input.msg.id.traceId,
        carrier: input.carrier,
        laneKey,
        streamKey: input.streamKey,
        bytes: input.bytes,
        expiresAtMs: resolveALMessageExpireAtMs(input.msg) ?? Number.POSITIVE_INFINITY,
        stagedAtMs,
        context: input.context
    };
}

function toStagedSettlement<TContext>(publication: ALOutboundStagedPublication<TContext>): ALDeliverySettlement {
    return {
        kind: 'staged',
        msgId: publication.msgId,
        carrier: publication.carrier,
        atMs: publication.stagedAtMs,
        traceId: publication.traceId
    };
}
