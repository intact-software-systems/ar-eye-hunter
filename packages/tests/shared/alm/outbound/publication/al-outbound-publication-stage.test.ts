import { describe, expect, it, vi } from 'vitest';

import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { ALPublicationPolicy } from '@shared/al-contracts/publication/al-publication-policy.ts';
import {
    AL_PUBLICATION_STAGE_LIMITS,
    type ALPublicationStageLimits
} from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import { toALPublicationStreamKey } from '@shared/al-contracts/publication/to-al-publication-stream-key.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    computeALOutboundPublicationFiguresAfterSelection,
    computeALOutboundPublicationFiguresAfterSubmission,
    toIdleALOutboundPublicationFigures
} from '@shared/alm/outbound/publication/al-outbound-publication-figures.ts';
import { toIdleALOutboundPublicationLedgerReport } from '@shared/alm/outbound/publication/al-outbound-publication-ledger.ts';
import {
    ALOutboundPublicationStage,
    toIdleALOutboundPublicationStageReport
} from '@shared/alm/outbound/publication/al-outbound-publication-stage.ts';
import type { ALOutboundStagedPublication } from '@shared/alm/outbound/publication/al-outbound-staged-publication.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

const START_MS = 1_760_000_000_000;
const TASK_ID = 'al-outbound-publication-stage';
const VALUE_BYTES = 100;
const LIVE_TTL_MS = 5_000;
const LATEST_POLICY: ALPublicationPolicy = { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } };

interface StageFixture {
    readonly clock: { atMs: number; };
    readonly engine: InboxOutboxEngine;
    readonly stage: ALOutboundPublicationStage<string>;
    /** The contexts of each `submit` call, in call order. */
    readonly submitted: string[][];
    readonly settlements: ALDeliverySettlement[];
    /** Called in order after the fixture records each settlement, synchronously inside the call that settled it. */
    readonly settlementListeners: ((settlement: ALDeliverySettlement) => void)[];
    readonly diagnostics: ALOutboundRuntimeDiagnosticsEvent[];
    /** Each failure the engine reported for a task, in report order. */
    readonly taskFailures: TaskFailure[];
}

interface TaskFailure {
    readonly taskId: string;
    readonly message: string;
}

type OpportunityDiagnostic = Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'publication-opportunity'; }>;
type StagingDiagnostic = Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'publication-staging'; }>;

interface StageFixtureOptions {
    readonly submit?: (selected: readonly ALOutboundStagedPublication<string>[]) => Promise<void>;
    readonly limits?: Partial<ALPublicationStageLimits>;
    readonly isPathFull?: (carrier: ALDeliveryCarrier) => boolean;
}

function createStageFixture(options?: StageFixtureOptions): StageFixture {
    const clock = { atMs: START_MS };
    const taskFailures: TaskFailure[] = [];
    const engine = new InboxOutboxEngine({
        nowEpochMs: () => clock.atMs,
        random: () => 0.5,
        reportTaskFailure: (taskId, error) => {
            taskFailures.push({ taskId, message: error.message });
            return undefined;
        }
    });
    const submitted: string[][] = [];
    const settlements: ALDeliverySettlement[] = [];
    const settlementListeners: ((settlement: ALDeliverySettlement) => void)[] = [];
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const stage = new ALOutboundPublicationStage<string>({
        taskId: TASK_ID,
        queueEngine: engine,
        clock: { nowMs: () => clock.atMs },
        limits: { ...AL_PUBLICATION_STAGE_LIMITS, ...options?.limits },
        submit: async (selected) => {
            if (options?.submit === undefined) {
                submitted.push(selected.map((publication) => publication.context));
            }
            await options?.submit?.(selected);
            return [];
        },
        isPathFull: options?.isPathFull ?? (() => false),
        settle: (settlement) => {
            settlements.push(settlement);
            settlementListeners.forEach((listener) => listener(settlement));
        },
        diagnostics: (event) => diagnostics.push(event)
    });
    return { clock, engine, stage, submitted, settlements, settlementListeners, diagnostics, taskFailures };
}

function createLiveMessage(topicId: string, resourceId: string, expiresAtMs: number): ALMessage {
    const message = newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: { topicId, resourceId, contextId: 'room-1' },
            toPeerId: 'peer-1',
            typeId: `${topicId}.pose.v1`,
            resource: { resourceId }
        }
    );
    return { ...message, constraints: { expiresAtMs } };
}

function stageValue(
    fixture: StageFixture,
    context: string,
    options?: {
        topicId?: string;
        resourceId?: string;
        policy?: ALPublicationPolicy;
        ttlMs?: number;
        bytes?: number;
        streamKey?: string;
    }
): ALOutboundPublicationStage.StageResult & { readonly msgId: string; readonly traceId: string; } {
    const msg = createLiveMessage(
        options?.topicId ?? 'arena',
        options?.resourceId ?? 'entity-1',
        fixture.clock.atMs + (options?.ttlMs ?? LIVE_TTL_MS)
    );
    const result = fixture.stage.stage({
        msg,
        streamKey: options?.streamKey ?? toALPublicationStreamKey(msg),
        carrier: 'rtc',
        policy: options?.policy ?? LATEST_POLICY,
        bytes: options?.bytes ?? VALUE_BYTES,
        context
    });
    return { ...result, msgId: msg.id.msgId, traceId: msg.id.traceId };
}

/** Runs one engine pass and joins the runnable it started: `stop` awaits the work the engine owns. */
async function runEnginePass(engine: InboxOutboxEngine): Promise<void> {
    await engine.runOnce();
    await engine.stop();
}

/** Starts an engine pass that another task's readiness answer holds open, as a slow storage read does. */
function holdEngineRound(engine: InboxOutboxEngine): () => Promise<void> {
    const readiness = Promise.withResolvers<boolean>();
    engine.includeTask('slow-storage-lane', {
        name: 'slow-storage-lane',
        maxConcurrency: () => 1,
        isWork: () => readiness.promise,
        runnable: () => undefined,
        ongoingTasks: []
    });
    const round = engine.runOnce();
    return async () => {
        readiness.resolve(false);
        await round;
        await engine.stop();
    };
}

/** Lets every pass the stage opened itself run as far as it can. */
async function settleStagedPasses(): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function stagingDiagnosticsOf(diagnostics: readonly ALOutboundRuntimeDiagnosticsEvent[]): readonly StagingDiagnostic[] {
    return diagnostics.filter((event): event is StagingDiagnostic => event.kind === 'publication-staging');
}

function opportunitiesOf(diagnostics: readonly ALOutboundRuntimeDiagnosticsEvent[]): readonly OpportunityDiagnostic[] {
    return diagnostics.filter((event): event is OpportunityDiagnostic => event.kind === 'publication-opportunity');
}

describe('ALOutboundPublicationStage', () => {
    it('settles a value staged and submits it at the next pass when its lane was idle', async () => {
        const fixture = createStageFixture();

        const staged = stageValue(fixture, 'v1');

        expect(staged).toMatchObject({ kind: 'staged', displacedMsgId: undefined });
        expect(fixture.settlements).toEqual([
            expect.objectContaining({ kind: 'staged', msgId: staged.msgId, carrier: 'rtc', atMs: START_MS })
        ]);
        expect(fixture.stage.readLane('arena/arena.pose.v1')).toEqual({
            laneKey: 'arena/arena.pose.v1',
            policy: LATEST_POLICY,
            nextOpportunityAtMs: START_MS,
            staged: 1,
            streams: 1
        });

        await runEnginePass(fixture.engine);

        expect(fixture.submitted).toEqual([['v1']]);
        expect(fixture.stage.readLane('arena/arena.pose.v1')).toMatchObject({
            nextOpportunityAtMs: START_MS + LATEST_POLICY.cadenceMs,
            staged: 0,
            streams: 0
        });
    });

    it('keeps a value on the stream its caller keyed it to, without keying it again', () => {
        const fixture = createStageFixture();

        stageValue(fixture, 'v1', { streamKey: 'stream-a' });
        stageValue(fixture, 'v2', { streamKey: 'stream-b' });

        expect(fixture.stage.readLane('arena/arena.pose.v1')).toMatchObject({ staged: 2, streams: 2 });
    });

    it('submits a value that lands on an idle lane without waiting for an engine pass', async () => {
        const fixture = createStageFixture();

        stageValue(fixture, 'v1');
        expect(fixture.submitted).toEqual([]);
        await vi.waitFor(() => expect(fixture.submitted).toEqual([['v1']]));

        expect(opportunitiesOf(fixture.diagnostics)).toEqual([
            expect.objectContaining({ laneKey: 'arena/arena.pose.v1', atMs: START_MS, selected: 1 })
        ]);
        expect(fixture.stage.readLane('arena/arena.pose.v1')).toMatchObject({
            nextOpportunityAtMs: START_MS + LATEST_POLICY.cadenceMs,
            staged: 0
        });
        await fixture.engine.stop();
    });

    it('brings a started engine\'s next pass forward when a value lands on an idle lane', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            const fixture = createStageFixture();
            fixture.engine.start();
            await vi.advanceTimersByTimeAsync(1_000);

            stageValue(fixture, 'v1');
            await vi.advanceTimersByTimeAsync(0);

            expect(fixture.submitted).toEqual([['v1']]);
            await fixture.engine.stop();
        }
        finally {
            vi.useRealTimers();
        }
    });

    it('submits a value staged past its lane\'s boundary while an engine round is held open, and never ahead of the cadence', async () => {
        const fixture = createStageFixture();
        const releaseRound = holdEngineRound(fixture.engine);
        stageValue(fixture, 'v1');
        await vi.waitFor(() => expect(fixture.submitted).toEqual([['v1']]));

        fixture.clock.atMs = START_MS + LATEST_POLICY.cadenceMs - 1;
        stageValue(fixture, 'early');
        await settleStagedPasses();
        expect(fixture.submitted).toEqual([['v1']]);

        fixture.clock.atMs = START_MS + LATEST_POLICY.cadenceMs + 30;
        stageValue(fixture, 'overdue');
        await settleStagedPasses();
        expect(fixture.submitted).toEqual([['v1'], ['overdue']]);

        fixture.clock.atMs += LATEST_POLICY.cadenceMs - 1;
        stageValue(fixture, 'early again');
        await settleStagedPasses();
        expect(fixture.submitted).toEqual([['v1'], ['overdue']]);

        fixture.clock.atMs += 1;
        stageValue(fixture, 'due again');
        await settleStagedPasses();
        expect(fixture.submitted).toEqual([['v1'], ['overdue'], ['due again']]);
        await releaseRound();
    });

    it('submits one value at a time when values are staged past the boundary of a lane whose submit is held', async () => {
        const firstSubmit = Promise.withResolvers<void>();
        const submitted: string[][] = [];
        const fixture = createStageFixture({
            submit: async (selected) => {
                submitted.push(selected.map((publication) => publication.context));
                if (submitted.length === 1) {
                    await firstSubmit.promise;
                }
            }
        });
        const releaseRound = holdEngineRound(fixture.engine);
        stageValue(fixture, 'v1');
        await vi.waitFor(() => expect(submitted).toEqual([['v1']]));

        fixture.clock.atMs = START_MS + LATEST_POLICY.cadenceMs + 1;
        ['v2', 'v3', 'v4'].forEach((context) => stageValue(fixture, context));
        await settleStagedPasses();
        expect(submitted).toEqual([['v1']]);

        firstSubmit.resolve();
        await settleStagedPasses();
        expect(submitted).toEqual([['v1'], ['v4']]);
        await releaseRound();
    });

    it('holds a value staged while an opportunity awaits submit until the lane\'s next boundary', async () => {
        let releaseSubmit: () => void = () => undefined;
        const submitHeld = new Promise<void>((resolve) => {
            releaseSubmit = resolve;
        });
        const submitted: string[][] = [];
        const fixture = createStageFixture({
            submit: async (selected) => {
                submitted.push(selected.map((publication) => publication.context));
                if (submitted.length === 1) {
                    await submitHeld;
                }
            }
        });
        stageValue(fixture, 'v1');
        const pass = fixture.engine.runOnce();
        await vi.waitFor(() => expect(submitted).toEqual([['v1']]));

        fixture.clock.atMs += 10;
        const midSubmit = stageValue(fixture, 'v2');
        releaseSubmit();
        await pass;
        await fixture.engine.stop();

        expect(midSubmit).toMatchObject({ kind: 'staged', displacedMsgId: undefined });
        expect(fixture.stage.readLane('arena/arena.pose.v1')).toMatchObject({
            nextOpportunityAtMs: START_MS + LATEST_POLICY.cadenceMs,
            staged: 1
        });
        await runEnginePass(fixture.engine);
        expect(submitted).toEqual([['v1']]);

        fixture.clock.atMs = START_MS + LATEST_POLICY.cadenceMs;
        await runEnginePass(fixture.engine);
        expect(submitted).toEqual([['v1'], ['v2']]);
        expect(fixture.settlements.filter((settlement) => settlement.kind === 'superseded')).toEqual([]);
    });

    it('admits only the newest of the values staged within one cadence and supersedes the rest', async () => {
        const fixture = createStageFixture();
        stageValue(fixture, 'v1');
        await runEnginePass(fixture.engine);

        const later = ['v2', 'v3', 'v4', 'v5'].map((context) => {
            fixture.clock.atMs += 10;
            return stageValue(fixture, context);
        });
        await runEnginePass(fixture.engine);
        expect(fixture.submitted).toEqual([['v1']]);

        fixture.clock.atMs = START_MS + LATEST_POLICY.cadenceMs;
        await runEnginePass(fixture.engine);

        expect(fixture.submitted).toEqual([['v1'], ['v5']]);
        expect(later.map((result) => result.kind === 'staged' ? result.displacedMsgId : result.reason)).toEqual([
            undefined,
            later[0]?.msgId,
            later[1]?.msgId,
            later[2]?.msgId
        ]);
        const superseded = fixture.settlements.filter((settlement) => settlement.kind === 'superseded');
        expect(superseded.map((settlement) => [settlement.msgId, settlement.replacementMsgId])).toEqual([
            [later[0]?.msgId, later[1]?.msgId],
            [later[1]?.msgId, later[2]?.msgId],
            [later[2]?.msgId, later[3]?.msgId]
        ]);
    });

    it('keeps two lanes with different cadences on independent opportunities', async () => {
        const fixture = createStageFixture();
        const slowPolicy: ALPublicationPolicy = { ...LATEST_POLICY, cadenceMs: 300 };
        stageValue(fixture, 'fast-1', { topicId: 'fast' });
        stageValue(fixture, 'slow-1', { topicId: 'slow', policy: slowPolicy });
        await runEnginePass(fixture.engine);
        expect(fixture.submitted.flat()).toEqual(['fast-1', 'slow-1']);

        fixture.clock.atMs += 10;
        stageValue(fixture, 'fast-2', { topicId: 'fast' });
        stageValue(fixture, 'slow-2', { topicId: 'slow', policy: slowPolicy });

        fixture.clock.atMs = START_MS + 100;
        await runEnginePass(fixture.engine);
        expect(fixture.submitted.flat()).toEqual(['fast-1', 'slow-1', 'fast-2']);

        fixture.clock.atMs = START_MS + 200;
        await runEnginePass(fixture.engine);
        expect(fixture.submitted.flat()).toEqual(['fast-1', 'slow-1', 'fast-2']);

        fixture.clock.atMs = START_MS + 300;
        await runEnginePass(fixture.engine);
        expect(fixture.submitted.flat()).toEqual(['fast-1', 'slow-1', 'fast-2', 'slow-2']);
        expect(fixture.stage.readLane('fast/fast.pose.v1')?.nextOpportunityAtMs).toBeUndefined();
        expect(fixture.stage.readLane('slow/slow.pose.v1')?.nextOpportunityAtMs).toBe(START_MS + 600);
    });

    it('submits the due lanes of one pass concurrently, so a held or failing submit holds no other lane', async () => {
        const fastSubmit = Promise.withResolvers<void>();
        const submitted: string[][] = [];
        const fixture = createStageFixture({
            submit: async (selected) => {
                submitted.push(selected.map((publication) => publication.context));
                if (selected[0]?.context === 'fast-1') {
                    await fastSubmit.promise;
                }
            }
        });
        const fast = stageValue(fixture, 'fast-1', { topicId: 'fast' });
        const slow = stageValue(fixture, 'slow-1', { topicId: 'slow' });

        await vi.waitFor(() => expect(submitted).toEqual([['fast-1'], ['slow-1']]));
        await vi.waitFor(() =>
            expect(opportunitiesOf(fixture.diagnostics)).toEqual([
                expect.objectContaining({ laneKey: 'slow/slow.pose.v1', selected: 1 })
            ])
        );
        fastSubmit.reject(new Error('leg write failed'));
        await fixture.engine.stop();

        const admissions = fixture.settlements.filter((settlement) => settlement.kind === 'admission');
        expect(admissions).toEqual([expect.objectContaining({ msgId: fast.msgId, verdict: expect.objectContaining({ kind: 'failed' }) })]);
        expect(admissions.map((settlement) => settlement.msgId)).not.toContain(slow.msgId);
        expect(opportunitiesOf(fixture.diagnostics).map((event) => event.laneKey)).toEqual([
            'slow/slow.pose.v1',
            'fast/fast.pose.v1'
        ]);
    });

    it('ends a pass whose lane failed outside its submit only once every other lane of the pass has settled', async () => {
        const slowSubmit = Promise.withResolvers<void>();
        const submitted: string[] = [];
        const fixture = createStageFixture({
            submit: async (selected) => {
                const context = selected[0]!.context;
                submitted.push(context);
                if (context === 'fast-1') {
                    throw new Error('leg write failed');
                }
                await slowSubmit.promise;
            }
        });
        fixture.settlementListeners.push((settlement) => {
            if (settlement.kind === 'admission') {
                throw new Error('settlement sink failed');
            }
        });
        stageValue(fixture, 'fast-1', { topicId: 'fast' });
        stageValue(fixture, 'slow-1', { topicId: 'slow' });

        await vi.waitFor(() => expect(submitted).toEqual(['fast-1', 'slow-1']));
        await vi.waitFor(() => expect(fixture.settlements.filter((settlement) => settlement.kind === 'admission')).toHaveLength(1));
        await new Promise((resolve) => setTimeout(resolve, 0));
        const failuresWhileSlowHeld = [...fixture.taskFailures];
        slowSubmit.resolve();
        await vi.waitFor(() => expect(fixture.taskFailures).not.toEqual([]));

        expect(failuresWhileSlowHeld).toEqual([]);
        expect(fixture.taskFailures).toEqual([{ taskId: TASK_ID, message: 'settlement sink failed' }]);
    });

    it('wakes the engine at the earliest next opportunity and not at all once every lane is idle', async () => {
        const fixture = createStageFixture();
        const wakeAt = vi.spyOn(fixture.engine, 'wakeAt');
        stageValue(fixture, 'fast-1', { topicId: 'fast' });
        stageValue(fixture, 'slow-1', { topicId: 'slow', policy: { ...LATEST_POLICY, cadenceMs: 300 } });

        await runEnginePass(fixture.engine);
        expect(wakeAt).toHaveBeenLastCalledWith(TASK_ID, START_MS + 100);

        fixture.clock.atMs = START_MS + 100;
        await runEnginePass(fixture.engine);
        expect(wakeAt).toHaveBeenLastCalledWith(TASK_ID, START_MS + 300);

        fixture.clock.atMs = START_MS + 300;
        await runEnginePass(fixture.engine);
        expect(wakeAt).toHaveBeenLastCalledWith(TASK_ID, undefined);
    });

    it('settles a value whose deadline passed before its opportunity expired and never submits it', async () => {
        const fixture = createStageFixture();
        const staged = stageValue(fixture, 'v1', { ttlMs: 0 });

        await runEnginePass(fixture.engine);

        expect(fixture.submitted).toEqual([]);
        expect(fixture.settlements.map((settlement) => [settlement.kind, settlement.msgId])).toEqual([
            ['staged', staged.msgId],
            ['expired', staged.msgId]
        ]);
        expect(opportunitiesOf(fixture.diagnostics)).toEqual([
            expect.objectContaining({ selected: 0, deferred: 0, expired: 1, bytes: 0 })
        ]);
    });

    it('refuses a value heavier than the drain budget without settling or staging it', () => {
        const fixture = createStageFixture();

        const refused = stageValue(fixture, 'v1', { bytes: LATEST_POLICY.drain.bytes + 1 });

        expect(refused).toMatchObject({ kind: 'refused', reason: 'oversized' });
        expect(fixture.settlements).toEqual([]);
        expect(fixture.stage.readLane('arena/arena.pose.v1')).toBeUndefined();
    });

    it('refuses a value past the staged-values limit across its lanes, settling and staging nothing for it', () => {
        const fixture = createStageFixture({ limits: { maxStagedValues: 2 } });
        const policy: ALPublicationPolicy = { ...LATEST_POLICY, retainNewest: 2 };
        stageValue(fixture, 'v1', { resourceId: 'entity-1', policy });
        stageValue(fixture, 'v2', { topicId: 'other', resourceId: 'entity-2', policy });

        const refused = stageValue(fixture, 'v3', { resourceId: 'entity-1', policy });

        expect(refused).toEqual({
            kind: 'refused',
            reason: 'capacity',
            limit: 'staged-values',
            detail: 'Staging the value would hold 3 values, past the stage\'s limit of 2.',
            msgId: refused.msgId,
            traceId: refused.traceId
        });
        expect(fixture.settlements.map((settlement) => settlement.kind)).toEqual(['staged', 'staged']);
        expect(fixture.stage.readLane('arena/arena.pose.v1')).toMatchObject({ staged: 1, streams: 1 });
        expect(fixture.stage.readReport()).toMatchObject({ streams: 2, staged: 2, stagedBytes: 2 * VALUE_BYTES });
    });

    it('stages a value on a full stage when retention displaces the oldest of its stream', () => {
        const fixture = createStageFixture({
            limits: { maxStreams: 2, maxStagedValues: 2, maxStagedBytes: 2 * VALUE_BYTES }
        });
        const first = stageValue(fixture, 'v1', { resourceId: 'entity-1' });
        stageValue(fixture, 'v2', { resourceId: 'entity-2' });

        const replacing = stageValue(fixture, 'v3', { resourceId: 'entity-1' });

        expect(replacing).toMatchObject({ kind: 'staged', displacedMsgId: first.msgId });
        expect(fixture.stage.readReport()).toMatchObject({ streams: 2, staged: 2, stagedBytes: 2 * VALUE_BYTES });
    });

    it.each([
        {
            limits: { maxStreams: 1, maxStagedValues: 1, maxStagedBytes: VALUE_BYTES },
            limit: 'streams',
            detail: 'Staging the value would open stream 2, past the stage\'s limit of 1.'
        },
        {
            limits: { maxStreams: 2, maxStagedValues: 1, maxStagedBytes: VALUE_BYTES },
            limit: 'staged-values',
            detail: 'Staging the value would hold 2 values, past the stage\'s limit of 1.'
        },
        {
            limits: { maxStreams: 2, maxStagedValues: 2, maxStagedBytes: VALUE_BYTES + 50 },
            limit: 'staged-bytes',
            detail: `Staging the value would hold ${2 * VALUE_BYTES} bytes, past the stage's limit of ${VALUE_BYTES + 50}.`
        }
    ])('refuses a value on a new stream at the first limit it passes: $limit', ({ limits, limit, detail }) => {
        const fixture = createStageFixture({ limits });
        stageValue(fixture, 'v1', { resourceId: 'entity-1' });

        const refused = stageValue(fixture, 'v2', { resourceId: 'entity-2' });

        expect(refused).toMatchObject({ kind: 'refused', reason: 'capacity', limit, detail });
        expect(fixture.stage.readReport()).toMatchObject({ streams: 1, staged: 1, counters: { staged: 1, refused: 1 } });
    });

    it('gives a refused stream the place of the holding stream whose turn is last, once its own turn comes first', async () => {
        const fixture = createStageFixture({ limits: { maxStreams: 2 } });
        const policy: ALPublicationPolicy = { ...LATEST_POLICY, drain: { messages: 1, bytes: 65_536 } };
        stageValue(fixture, 'a1', { resourceId: 'entity-a', policy });
        stageValue(fixture, 'b1', { resourceId: 'entity-b', policy });
        const early = stageValue(fixture, 'c1', { resourceId: 'entity-c', policy });
        await runEnginePass(fixture.engine);
        const last = stageValue(fixture, 'a2', { resourceId: 'entity-a', policy });
        fixture.diagnostics.length = 0;

        const taking = stageValue(fixture, 'c2', { resourceId: 'entity-c', policy });

        expect(early).toMatchObject({ kind: 'refused', reason: 'capacity', limit: 'streams' });
        expect(taking).toMatchObject({ kind: 'staged', displacedMsgId: undefined });
        const detail = 'A stream whose turn comes first took the place, at the stage\'s limit of 2 streams.';
        expect(fixture.settlements.slice(-2)).toEqual([
            expect.objectContaining({ kind: 'staged', msgId: taking.msgId }),
            expect.objectContaining({
                kind: 'admission',
                msgId: last.msgId,
                traceId: last.traceId,
                verdict: { kind: 'refused', reason: 'capacity', limit: 'streams', detail }
            })
        ]);
        expect(stagingDiagnosticsOf(fixture.diagnostics)).toEqual([
            expect.objectContaining({ msgId: taking.msgId, outcome: 'staged' }),
            expect.objectContaining({ msgId: last.msgId, outcome: 'refused', limit: 'streams' })
        ]);
        expect(fixture.stage.readReport()).toMatchObject({ streams: 2, staged: 2, counters: { staged: 4, refused: 2 } });
    });

    it('takes no place for a value that would pass another limit of the stage in it', async () => {
        const fixture = createStageFixture({ limits: { maxStreams: 1, maxStagedBytes: 2 * VALUE_BYTES } });
        const policy: ALPublicationPolicy = { ...LATEST_POLICY, drain: { messages: 1, bytes: 65_536 } };
        stageValue(fixture, 'a1', { resourceId: 'entity-a', policy });
        stageValue(fixture, 'b1', { resourceId: 'entity-b', policy });
        await runEnginePass(fixture.engine);
        stageValue(fixture, 'a2', { resourceId: 'entity-a', policy });

        const heavy = stageValue(fixture, 'b2', { resourceId: 'entity-b', policy, bytes: 3 * VALUE_BYTES });

        expect(heavy).toMatchObject({ kind: 'refused', reason: 'capacity', limit: 'staged-bytes' });
        expect(fixture.stage.readReport()).toMatchObject({ streams: 1, staged: 1, stagedBytes: VALUE_BYTES });
        fixture.clock.atMs += policy.cadenceMs;
        await runEnginePass(fixture.engine);
        expect(fixture.submitted).toEqual([['a1'], ['a2']]);
    });

    it('settles once a value whose place was taken when its sender stages again from inside that settlement', async () => {
        const fixture = createStageFixture({ limits: { maxStreams: 1 } });
        stageValue(fixture, 'a1', { resourceId: 'entity-a' });
        stageValue(fixture, 'b1', { resourceId: 'entity-b' });
        await runEnginePass(fixture.engine);
        const last = stageValue(fixture, 'a2', { resourceId: 'entity-a' });
        const again: string[] = [];
        fixture.settlementListeners.push((settlement) => {
            if (settlement.kind === 'admission') {
                again.push(stageValue(fixture, 'a3', { resourceId: 'entity-a' }).kind);
            }
        });

        stageValue(fixture, 'b2', { resourceId: 'entity-b' });

        expect(again).toEqual(['refused']);
        expect(fixture.settlements.filter(({ msgId }) => msgId === last.msgId).map(({ kind }) => kind))
            .toEqual(['staged', 'admission']);
        expect(fixture.stage.readReport()).toMatchObject({ streams: 1, staged: 1, stagedBytes: VALUE_BYTES });
        fixture.clock.atMs += LATEST_POLICY.cadenceMs;
        await runEnginePass(fixture.engine);
        expect(fixture.submitted).toEqual([['a1'], ['b2']]);
    });

    it('refuses a value heavier than the drain budget before it reads the stage\'s limits', () => {
        const fixture = createStageFixture({ limits: { maxStreams: 1 } });
        stageValue(fixture, 'v1', { resourceId: 'entity-1' });

        const refused = stageValue(fixture, 'v2', { resourceId: 'entity-2', bytes: LATEST_POLICY.drain.bytes + 1 });

        expect(refused).toMatchObject({ kind: 'refused', reason: 'oversized' });
    });

    it('keeps the value a staged-settlement listener stages on the same stream from inside that settlement', async () => {
        const fixture = createStageFixture();
        let reentered = false;
        let reentrantMsgId: string | undefined;
        fixture.settlementListeners.push((settlement) => {
            if (settlement.kind === 'staged' && !reentered) {
                reentered = true;
                reentrantMsgId = stageValue(fixture, 'reentrant').msgId;
            }
        });

        const outer = stageValue(fixture, 'outer');

        expect(fixture.settlements.map((settlement) => [settlement.kind, settlement.msgId])).toEqual([
            ['staged', outer.msgId],
            ['staged', reentrantMsgId],
            ['superseded', outer.msgId]
        ]);
        expect(fixture.stage.readReport()).toMatchObject({ streams: 1, staged: 1, stagedBytes: VALUE_BYTES });

        await runEnginePass(fixture.engine);

        expect(fixture.submitted).toEqual([['reentrant']]);
    });

    it('reports its totals, limits and every outcome it settled across a stage, displace, expire and opportunity', async () => {
        const limits = { maxStreams: 8, maxStagedValues: 16, maxStagedBytes: 65_536 };
        const fixture = createStageFixture({ limits });
        const policy: ALPublicationPolicy = { cadenceMs: 500, retainNewest: 2, drain: { messages: 1, bytes: 65_536 } };
        ['a1', 'a2', 'a3'].forEach((context) => stageValue(fixture, context, { policy }));
        stageValue(fixture, 'b1', { resourceId: 'entity-2', policy, ttlMs: 0 });
        stageValue(fixture, 'c1', { resourceId: 'entity-3', policy, bytes: policy.drain.bytes + 1 });
        expect(fixture.stage.readReport()).toEqual({
            lanes: 1,
            streams: 2,
            staged: 3,
            stagedBytes: 3 * VALUE_BYTES,
            limits,
            counters: { staged: 4, superseded: 1, expired: 0, refused: 1, cancelled: 0, admitted: 0, deferred: 0 },
            figures: toIdleALOutboundPublicationFigures()
        });

        await runEnginePass(fixture.engine);

        expect(fixture.submitted).toEqual([['a2']]);
        expect(fixture.stage.readReport()).toEqual({
            lanes: 1,
            streams: 1,
            staged: 1,
            stagedBytes: VALUE_BYTES,
            limits,
            counters: { staged: 4, superseded: 1, expired: 1, refused: 1, cancelled: 0, admitted: 1, deferred: 1 },
            figures: computeALOutboundPublicationFiguresAfterSubmission(
                computeALOutboundPublicationFiguresAfterSelection(toIdleALOutboundPublicationFigures(), {
                    atMs: START_MS,
                    stagedAtMs: [START_MS],
                    missedOpportunities: 0
                }),
                { atMs: START_MS, settledAtMs: START_MS, selected: 1, selectedBytes: VALUE_BYTES, drain: policy.drain }
            )
        });
    });

    it('reports each opportunity with the counts it selected, deferred and expired', async () => {
        const fixture = createStageFixture();
        const policy: ALPublicationPolicy = { cadenceMs: 500, retainNewest: 3, drain: { messages: 2, bytes: 65_536 } };
        stageValue(fixture, 'v1', { policy });
        await runEnginePass(fixture.engine);
        ['v2', 'v3', 'v4', 'v5'].forEach((context) => {
            fixture.clock.atMs += 10;
            stageValue(fixture, context, { policy });
        });

        fixture.clock.atMs = START_MS + policy.cadenceMs;
        await runEnginePass(fixture.engine);

        expect(fixture.submitted).toEqual([['v1'], ['v3', 'v4']]);
        expect(opportunitiesOf(fixture.diagnostics)).toEqual([
            {
                kind: 'publication-opportunity',
                laneKey: 'arena/arena.pose.v1',
                atMs: START_MS,
                selected: 1,
                deferred: 0,
                expired: 0,
                bytes: VALUE_BYTES
            },
            {
                kind: 'publication-opportunity',
                laneKey: 'arena/arena.pose.v1',
                atMs: START_MS + policy.cadenceMs,
                selected: 2,
                deferred: 1,
                expired: 0,
                bytes: 2 * VALUE_BYTES
            }
        ]);
        expect(fixture.stage.readLane('arena/arena.pose.v1')).toMatchObject({ staged: 1, streams: 1 });

        fixture.clock.atMs = START_MS + 2 * policy.cadenceMs;
        await runEnginePass(fixture.engine);
        expect(fixture.submitted).toEqual([['v1'], ['v3', 'v4'], ['v5']]);
        expect(opportunitiesOf(fixture.diagnostics).at(-1)).toMatchObject({
            selected: 1,
            deferred: 0,
            bytes: VALUE_BYTES
        });
    });

    it('settles each selected value failed when submit throws and keeps the engine task healthy', async () => {
        const fixture = createStageFixture({ submit: () => Promise.reject(new Error('leg write failed')) });
        const staged = stageValue(fixture, 'v1');

        await runEnginePass(fixture.engine);

        expect(fixture.settlements.at(-1)).toMatchObject({
            kind: 'admission',
            msgId: staged.msgId,
            verdict: { kind: 'failed', detail: 'leg write failed' },
            trackedReceiptAlgo: 'none'
        });
        expect(fixture.stage.readReport()).toMatchObject({
            streams: 0,
            staged: 0,
            stagedBytes: 0,
            counters: { admitted: 1 }
        });
        expect(fixture.taskFailures).toEqual([]);
    });

    it('writes no opportunity report for a submit that resolves after dispose', async () => {
        let releaseSubmit: () => void = () => undefined;
        const submitHeld = new Promise<void>((resolve) => {
            releaseSubmit = resolve;
        });
        const submitted: string[][] = [];
        const fixture = createStageFixture({
            submit: async (selected) => {
                submitted.push(selected.map((publication) => publication.context));
                await submitHeld;
            }
        });
        stageValue(fixture, 'v1');
        const pass = fixture.engine.runOnce();
        await vi.waitFor(() => expect(submitted).toEqual([['v1']]));

        fixture.stage.dispose();
        releaseSubmit();
        await pass;
        await fixture.engine.stop();

        expect(opportunitiesOf(fixture.diagnostics)).toEqual([]);
    });

    it('settles every staged value skipped on dispose and leaves the engine', async () => {
        const fixture = createStageFixture();
        const excludeTask = vi.spyOn(fixture.engine, 'excludeTask');
        const first = stageValue(fixture, 'v1', { resourceId: 'entity-1' });
        const second = stageValue(fixture, 'v2', { resourceId: 'entity-2' });

        fixture.stage.dispose();
        await runEnginePass(fixture.engine);

        expect(excludeTask).toHaveBeenCalledWith(TASK_ID);
        expect(fixture.submitted).toEqual([]);
        const disposed = fixture.settlements.filter((settlement) => settlement.kind === 'admission');
        expect(disposed.map((settlement) => settlement.msgId)).toEqual([first.msgId, second.msgId]);
        expect(disposed.map((settlement) => settlement.verdict)).toEqual([
            expect.objectContaining({ kind: 'skipped', reason: 'disposed' }),
            expect.objectContaining({ kind: 'skipped', reason: 'disposed' })
        ]);
        expect(fixture.stage.readReport()).toMatchObject({ lanes: 0, streams: 0, staged: 0, stagedBytes: 0 });
        expect(() => stageValue(fixture, 'v3')).toThrow('The publication stage is disposed.');
    });

    it('serves the streams of a lane in turn when its drain takes one value per opportunity', async () => {
        const fixture = createStageFixture();
        const policy: ALPublicationPolicy = { cadenceMs: 100, retainNewest: 2, drain: { messages: 1, bytes: 65_536 } };
        ['a1', 'a2'].forEach((context) => stageValue(fixture, context, { resourceId: 'entity-a', policy }));
        ['b1', 'b2'].forEach((context) => stageValue(fixture, context, { resourceId: 'entity-b', policy }));

        for (const opportunity of [0, 1, 2, 3]) {
            fixture.clock.atMs = START_MS + opportunity * policy.cadenceMs;
            await runEnginePass(fixture.engine);
        }

        expect(fixture.submitted).toEqual([['a1'], ['b1'], ['a2'], ['b2']]);
    });

    it('keeps its turn on the next stream when the stream it served empties', async () => {
        const fixture = createStageFixture();
        const policy: ALPublicationPolicy = { cadenceMs: 100, retainNewest: 2, drain: { messages: 1, bytes: 65_536 } };
        stageValue(fixture, 'a1', { resourceId: 'entity-a', policy });
        ['b1', 'b2'].forEach((context) => stageValue(fixture, context, { resourceId: 'entity-b', policy }));
        ['c1', 'c2'].forEach((context) => stageValue(fixture, context, { resourceId: 'entity-c', policy }));

        for (const opportunity of [0, 1, 2, 3, 4]) {
            fixture.clock.atMs = START_MS + opportunity * policy.cadenceMs;
            await runEnginePass(fixture.engine);
        }

        expect(fixture.submitted).toEqual([['a1'], ['b1'], ['c1'], ['b2'], ['c2']]);
    });

    it('forgets the longest-waiting place once 5,000 streams were staged and cancelled at once', async () => {
        const fixture = createStageFixture();
        const policy: ALPublicationPolicy = { ...LATEST_POLICY, drain: { messages: 1, bytes: 65_536 } };
        for (let index = 0; index < 5_000; index++) {
            const streamKey = `stream-${index}`;
            fixture.stage.cancel(stageValue(fixture, streamKey, { streamKey, policy }).msgId);
        }
        stageValue(fixture, 'new', { streamKey: 'new', policy });
        stageValue(fixture, 'waited-longest', { streamKey: 'stream-0', policy });

        await runEnginePass(fixture.engine);

        expect(fixture.submitted).toEqual([['new']]);
    });

    it('gives no place back to a served stream whose place was forgotten while its submit was held', async () => {
        const fixture = createHeldSubmitFixture();
        const policy: ALPublicationPolicy = { ...LATEST_POLICY, drain: { messages: 1, bytes: 65_536 } };
        stageValue(fixture, 'served', { streamKey: 'served', policy });
        await settleStagedPasses();
        for (let index = 0; index < 1_024; index++) {
            const streamKey = `stream-${index}`;
            fixture.stage.cancel(stageValue(fixture, streamKey, { streamKey, policy }).msgId);
        }
        fixture.release('resolve');
        await settleStagedPasses();

        stageValue(fixture, 'new', { streamKey: 'new', policy });
        stageValue(fixture, 'served again', { streamKey: 'served', policy });
        fixture.clock.atMs += policy.cadenceMs;
        await runEnginePass(fixture.engine);

        expect(fixture.submitted).toEqual([['served'], ['new']]);
    });

    it('cancels a staged value: it settles cancelled, is never submitted, and is counted', async () => {
        const fixture = createStageFixture();
        const staged = stageValue(fixture, 'v1');

        expect(fixture.stage.cancel(staged.msgId)).toBe(true);
        expect(fixture.stage.cancel(staged.msgId)).toBe(false);
        await runEnginePass(fixture.engine);

        expect(fixture.submitted).toEqual([]);
        expect(fixture.settlements).toEqual([
            expect.objectContaining({ kind: 'staged', msgId: staged.msgId }),
            expect.objectContaining({ kind: 'cancelled', msgId: staged.msgId, carrier: 'rtc', atMs: START_MS })
        ]);
        expect(fixture.stage.readReport()).toMatchObject({
            streams: 0,
            staged: 0,
            stagedBytes: 0,
            counters: { staged: 1, cancelled: 1, admitted: 0 }
        });
    });

    it('keeps the turn of a stream whose value was cancelled before it came', async () => {
        const fixture = createStageFixture();
        const policy: ALPublicationPolicy = { ...LATEST_POLICY, drain: { messages: 1, bytes: 65_536 } };
        const cancelled = stageValue(fixture, 'a1', { resourceId: 'entity-a', policy });
        stageValue(fixture, 'b1', { resourceId: 'entity-b', policy });
        fixture.stage.cancel(cancelled.msgId);
        stageValue(fixture, 'a2', { resourceId: 'entity-a', policy });

        await runEnginePass(fixture.engine);

        expect(fixture.submitted).toEqual([['a2']]);
    });

    it('leaves a lane idle once its streams all hold nothing', async () => {
        const fixture = createStageFixture();
        stageValue(fixture, 'v1');
        await runEnginePass(fixture.engine);
        const cancelled = stageValue(fixture, 'v2');
        fixture.stage.cancel(cancelled.msgId);
        fixture.clock.atMs += LATEST_POLICY.cadenceMs;

        await runEnginePass(fixture.engine);

        expect(fixture.stage.readLane('arena/arena.pose.v1')).toMatchObject({ nextOpportunityAtMs: undefined, streams: 0 });
    });

    it('answers a cancel of a value it does not hold, or one an opportunity already selected, false', async () => {
        let releaseSubmit: () => void = () => undefined;
        const submitHeld = new Promise<void>((resolve) => {
            releaseSubmit = resolve;
        });
        const submitted: string[][] = [];
        const fixture = createStageFixture({
            submit: async (selected) => {
                submitted.push(selected.map((publication) => publication.context));
                await submitHeld;
            }
        });
        expect(fixture.stage.cancel('unknown-msg')).toBe(false);
        const staged = stageValue(fixture, 'v1');
        const pass = fixture.engine.runOnce();
        await vi.waitFor(() => expect(submitted).toEqual([['v1']]));

        expect(fixture.stage.cancel(staged.msgId)).toBe(false);
        releaseSubmit();
        await pass;
        await fixture.engine.stop();

        expect(fixture.settlements.map((settlement) => settlement.kind)).toEqual(['staged']);
        expect(fixture.stage.readReport().counters).toMatchObject({ cancelled: 0, admitted: 1 });
    });

    it('supersedes the oldest values of each stream by its newest when a send shrinks the lane\'s retention', () => {
        const fixture = createStageFixture();
        const wide: ALPublicationPolicy = { ...LATEST_POLICY, retainNewest: 3 };
        const [first, second, third] = ['v1', 'v2', 'v3'].map((context) => stageValue(fixture, context, { policy: wide }));

        stageValue(fixture, 'w1', { resourceId: 'entity-2', policy: LATEST_POLICY });

        const superseded = fixture.settlements.filter((settlement) => settlement.kind === 'superseded');
        expect(superseded.map((settlement) => [settlement.msgId, settlement.replacementMsgId, settlement.detail])).toEqual(
            [first, second].map((displaced) => [
                displaced?.msgId,
                third?.msgId,
                'The live channel\'s retention shrank, and newer values of the stream displaced it.'
            ])
        );
        expect(fixture.stage.readLane('arena/arena.pose.v1')).toMatchObject({
            policy: LATEST_POLICY,
            staged: 2,
            streams: 2
        });
        expect(fixture.stage.readReport().counters).toMatchObject({ staged: 4, superseded: 2 });
    });

    it('keeps every staged value when a send grows the lane\'s retention', () => {
        const fixture = createStageFixture();
        const wide: ALPublicationPolicy = { ...LATEST_POLICY, retainNewest: 3 };
        stageValue(fixture, 'v1');

        const grown = stageValue(fixture, 'v2', { policy: wide });

        expect(grown).toMatchObject({ kind: 'staged', displacedMsgId: undefined });
        expect(fixture.settlements.map((settlement) => settlement.kind)).toEqual(['staged', 'staged']);
        expect(fixture.stage.readLane('arena/arena.pose.v1')).toMatchObject({ policy: wide, staged: 2, streams: 1 });
    });

    it('refuses a staged value heavier than the lane\'s new drain budget oversized', () => {
        const fixture = createStageFixture();
        const narrow: ALPublicationPolicy = { ...LATEST_POLICY, drain: { messages: 8, bytes: 200 } };
        const heavy = stageValue(fixture, 'heavy', { bytes: 500 });

        stageValue(fixture, 'light', { resourceId: 'entity-2', policy: narrow });

        expect(fixture.settlements.filter((settlement) => settlement.msgId === heavy.msgId)).toEqual([
            expect.objectContaining({ kind: 'staged' }),
            expect.objectContaining({
                kind: 'admission',
                atMs: START_MS,
                verdict: {
                    kind: 'refused',
                    reason: 'oversized',
                    detail: 'A live value of 500 bytes exceeds the drain budget of 200.'
                },
                trackedReceiptAlgo: 'none'
            })
        ]);
        expect(fixture.stage.readReport()).toMatchObject({ staged: 1, stagedBytes: VALUE_BYTES, counters: { refused: 1 } });
    });

    it('moves the next boundary earlier when a send shrinks the cadence, and runs one opportunity there', async () => {
        const fixture = createStageFixture();
        const slow: ALPublicationPolicy = { ...LATEST_POLICY, cadenceMs: 500 };
        const fast: ALPublicationPolicy = { ...LATEST_POLICY, cadenceMs: 200 };
        stageValue(fixture, 'v1', { policy: slow });
        await runEnginePass(fixture.engine);
        fixture.clock.atMs = START_MS + 100;
        stageValue(fixture, 'v2', { policy: slow });

        fixture.clock.atMs = START_MS + 150;
        stageValue(fixture, 'v3', { policy: fast });

        expect(fixture.stage.readLane('arena/arena.pose.v1')?.nextOpportunityAtMs).toBe(START_MS + 200);
        fixture.clock.atMs = START_MS + 200;
        await runEnginePass(fixture.engine);
        fixture.clock.atMs = START_MS + 500;
        await runEnginePass(fixture.engine);

        expect(fixture.submitted).toEqual([['v1'], ['v3']]);
        expect(opportunitiesOf(fixture.diagnostics)).toHaveLength(2);
    });
    it('writes one payload-free staging diagnostic per outcome a value meets on the stage, naming a capacity limit', async () => {
        const fixture = createStageFixture({ limits: { maxStagedValues: 2 } });
        const first = stageValue(fixture, 'v1', { resourceId: 'entity-1' });
        const second = stageValue(fixture, 'v2', { resourceId: 'entity-1' });
        const third = stageValue(fixture, 'v3', { resourceId: 'entity-2' });
        const refused = stageValue(fixture, 'v4', { resourceId: 'entity-3' });
        const oversized = stageValue(fixture, 'v5', { resourceId: 'entity-3', bytes: LATEST_POLICY.drain.bytes + 1 });
        fixture.stage.cancel(third.msgId);
        const expiring = stageValue(fixture, 'v6', { resourceId: 'entity-4', ttlMs: 0 });

        fixture.clock.atMs += 1;
        await runEnginePass(fixture.engine);

        const laneKey = 'arena/arena.pose.v1';
        const fact = (value: { msgId: string; traceId: string; }, outcome: StagingDiagnostic['outcome'], atMs: number) => ({
            kind: 'publication-staging',
            laneKey,
            msgId: value.msgId,
            traceId: value.traceId,
            atMs,
            outcome
        });
        expect(fixture.submitted).toEqual([['v2']]);
        expect(stagingDiagnosticsOf(fixture.diagnostics)).toEqual([
            fact(first, 'staged', START_MS),
            fact(second, 'staged', START_MS),
            fact(first, 'superseded', START_MS),
            fact(third, 'staged', START_MS),
            { ...fact(refused, 'refused', START_MS), limit: 'staged-values' },
            fact(oversized, 'refused', START_MS),
            fact(third, 'cancelled', START_MS),
            fact(expiring, 'staged', START_MS),
            fact(expiring, 'expired', START_MS + 1)
        ]);
    });

    it('writes the staging diagnostics a reconfiguration settles: superseded by retention, refused oversized', () => {
        const fixture = createStageFixture();
        const wide: ALPublicationPolicy = { ...LATEST_POLICY, retainNewest: 2 };
        const narrow: ALPublicationPolicy = { ...LATEST_POLICY, drain: { messages: 8, bytes: 200 } };
        const older = stageValue(fixture, 'v1', { policy: wide });
        stageValue(fixture, 'v2', { policy: wide });
        const heavy = stageValue(fixture, 'heavy', { resourceId: 'entity-2', policy: wide, bytes: 500 });

        stageValue(fixture, 'light', { resourceId: 'entity-3', policy: narrow });

        expect(stagingDiagnosticsOf(fixture.diagnostics).slice(3, 5)).toEqual([
            expect.objectContaining({ msgId: older.msgId, traceId: older.traceId, outcome: 'superseded' }),
            expect.objectContaining({ msgId: heavy.msgId, traceId: heavy.traceId, outcome: 'refused' })
        ]);
        expect(stagingDiagnosticsOf(fixture.diagnostics)[4]).not.toHaveProperty('limit');
    });
});

interface HeldSubmitFixture extends StageFixture {
    /** Settles the held submit: it resolves, or rejects as a carrier that admitted none of the selection. */
    readonly release: (outcome: 'resolve' | 'reject') => void;
}

/** A stage whose first submit is held until `release`, entered once `submitted` holds its selection. */
function createHeldSubmitFixture(): HeldSubmitFixture {
    const held = Promise.withResolvers<void>();
    const submitted: string[][] = [];
    const fixture = createStageFixture({
        submit: async (selected) => {
            submitted.push(selected.map((publication) => publication.context));
            await held.promise;
        }
    });
    return {
        ...fixture,
        submitted,
        release: (outcome) => outcome === 'resolve' ? held.resolve() : held.reject(new Error('leg write failed'))
    };
}

describe('ALOutboundPublicationStage figures', () => {
    it('records each selected value\'s age from its staging to its opportunity', async () => {
        const fixture = createStageFixture();
        stageValue(fixture, 'v1');

        fixture.clock.atMs = START_MS + 150;
        await runEnginePass(fixture.engine);

        expect(fixture.submitted).toEqual([['v1']]);
        expect(fixture.stage.readReport().figures.selectionAgeMs).toMatchObject({
            count: 1,
            sum: 150,
            min: 150,
            max: 150
        });
    });

    it('counts the boundaries a lane missed when its opportunity runs late, and sends one window', async () => {
        const fixture = createStageFixture();
        stageValue(fixture, 'v1');
        await runEnginePass(fixture.engine);
        fixture.clock.atMs += 10;
        stageValue(fixture, 'v2');

        fixture.clock.atMs = START_MS + 10 * LATEST_POLICY.cadenceMs;
        await runEnginePass(fixture.engine);
        await runEnginePass(fixture.engine);

        // v2's opportunity was due at START + 100 and runs at START + 1000: it serves the boundary at START + 100,
        // and the nine boundaries START + 200 … START + 1000 passed without one.
        expect(fixture.submitted).toEqual([['v1'], ['v2']]);
        expect(opportunitiesOf(fixture.diagnostics)).toHaveLength(2);
        expect(fixture.stage.readLane('arena/arena.pose.v1')?.nextOpportunityAtMs).toBe(
            START_MS + 11 * LATEST_POLICY.cadenceMs
        );
        expect(fixture.stage.readReport().figures).toMatchObject({
            missedOpportunities: 9,
            submittedOpportunities: 2,
            unrecordedSamples: 0
        });
    });

    it('charges no boundary that passed while the lane held nothing', async () => {
        const fixture = createStageFixture();
        stageValue(fixture, 'v1');
        await runEnginePass(fixture.engine);
        const emptiedAtMs = START_MS;

        fixture.clock.atMs = emptiedAtMs + 950;
        stageValue(fixture, 'v2');
        fixture.clock.atMs = emptiedAtMs + 1050;
        await runEnginePass(fixture.engine);

        // The emptied lane stayed scheduled at T + 100, but it held nothing until v2 at T + 950: the opportunity at
        // T + 1050 is charged from T + 950, floor((1050 − 950) / 100) = 1, not from T + 100 (which would read 9).
        expect(fixture.submitted).toEqual([['v1'], ['v2']]);
        expect(fixture.stage.readReport().figures).toMatchObject({
            missedOpportunities: 1,
            selectionAgeMs: { count: 2, sum: 100, max: 100 }
        });
    });

    it('counts nothing for an idle lane, however late its wake', async () => {
        const fixture = createStageFixture();
        stageValue(fixture, 'v1');
        await runEnginePass(fixture.engine);
        const afterSend = fixture.stage.readReport().figures;

        fixture.clock.atMs = START_MS + 10 * LATEST_POLICY.cadenceMs;
        await runEnginePass(fixture.engine);

        expect(fixture.stage.readLane('arena/arena.pose.v1')?.nextOpportunityAtMs).toBeUndefined();
        expect(fixture.stage.readReport().figures).toEqual(afterSend);
        expect(afterSend).toMatchObject({ missedOpportunities: 0, submittedOpportunities: 1 });
    });

    it('records the time to admission and the drain usage once per opportunity, after its submit settles', async () => {
        const fixture = createHeldSubmitFixture();
        stageValue(fixture, 'v1', { resourceId: 'entity-1' });
        stageValue(fixture, 'v2', { resourceId: 'entity-2' });
        const pass = fixture.engine.runOnce();
        await vi.waitFor(() => expect(fixture.submitted).toEqual([['v1', 'v2']]));

        fixture.clock.atMs += 40;
        fixture.release('resolve');
        await pass;
        await fixture.engine.stop();

        expect(fixture.stage.readReport().figures).toMatchObject({
            selectionToAdmissionMs: { count: 1, sum: 40 },
            drainMessagesPercent: { count: 1, sum: 25 },
            drainBytesPercent: { count: 1, sum: (100 * 2 * VALUE_BYTES) / LATEST_POLICY.drain.bytes },
            submittedOpportunities: 1,
            unrecordedSamples: 0
        });
    });

    it('records the time to admission of a submit that rejects, as its values settle failed', async () => {
        const fixture = createHeldSubmitFixture();
        stageValue(fixture, 'v1');
        const pass = fixture.engine.runOnce();
        await vi.waitFor(() => expect(fixture.submitted).toEqual([['v1']]));

        fixture.clock.atMs += 30;
        fixture.release('reject');
        await pass;
        await fixture.engine.stop();

        expect(fixture.settlements.at(-1)).toMatchObject({ kind: 'admission', verdict: { kind: 'failed' } });
        expect(fixture.stage.readReport().figures).toMatchObject({
            selectionToAdmissionMs: { count: 1, sum: 30 },
            submittedOpportunities: 1
        });
    });

    it('records no submission figures for a submit that settles after dispose', async () => {
        const fixture = createHeldSubmitFixture();
        stageValue(fixture, 'v1');
        const pass = fixture.engine.runOnce();
        await vi.waitFor(() => expect(fixture.submitted).toEqual([['v1']]));

        fixture.stage.dispose();
        fixture.clock.atMs += 40;
        fixture.release('resolve');
        await pass;
        await fixture.engine.stop();

        expect(fixture.stage.readReport().figures).toMatchObject({
            selectionAgeMs: { count: 1 },
            selectionToAdmissionMs: { count: 0 },
            drainMessagesPercent: { count: 0 },
            drainBytesPercent: { count: 0 },
            submittedOpportunities: 0
        });
    });

    it('keeps the selection ages equal to the admitted count, and the submission figures equal to the submitted opportunities, while a submit is in flight', async () => {
        const fixture = createHeldSubmitFixture();
        stageValue(fixture, 'v1', { resourceId: 'entity-1' });
        stageValue(fixture, 'v2', { resourceId: 'entity-2' });
        const pass = fixture.engine.runOnce();
        await vi.waitFor(() => expect(fixture.submitted).toEqual([['v1', 'v2']]));

        const inFlight = fixture.stage.readReport();
        fixture.release('resolve');
        await pass;
        await fixture.engine.stop();
        const settled = fixture.stage.readReport();

        expect(inFlight.counters.admitted).toBe(2);
        expect(inFlight.figures).toMatchObject({
            selectionAgeMs: { count: 2 },
            selectionToAdmissionMs: { count: 0 },
            drainMessagesPercent: { count: 0 },
            drainBytesPercent: { count: 0 },
            submittedOpportunities: 0,
            unrecordedSamples: 0
        });
        expect(settled.figures).toMatchObject({
            selectionAgeMs: { count: settled.counters.admitted },
            selectionToAdmissionMs: { count: 1 },
            drainMessagesPercent: { count: 1 },
            drainBytesPercent: { count: 1 },
            submittedOpportunities: 1,
            unrecordedSamples: 0
        });
    });
});

describe('toIdleALOutboundPublicationStageReport', () => {
    const limits: ALPublicationStageLimits = { maxStreams: 3, maxStagedValues: 5, maxStagedBytes: 7 };

    it('reports a ledger that holds nothing and settled nothing under the given limits', () => {
        expect(toIdleALOutboundPublicationLedgerReport(limits)).toEqual({
            streams: 0,
            staged: 0,
            stagedBytes: 0,
            limits,
            counters: { staged: 0, superseded: 0, expired: 0, refused: 0, cancelled: 0, admitted: 0, deferred: 0 },
            figures: toIdleALOutboundPublicationFigures()
        });
    });

    it('reports what a stage under the same limits reads before it stages anything', () => {
        const fixture = createStageFixture({ limits });

        expect(toIdleALOutboundPublicationStageReport(limits)).toEqual(fixture.stage.readReport());
    });
});
