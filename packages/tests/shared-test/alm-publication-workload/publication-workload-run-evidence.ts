import type { AlmReceivedSampleAgeClock } from '@shared-test/rallar-bb-test/alm/rallar-black-box-alm-result-values.ts';
import type { RallarBlackBoxClockOffset } from '@shared-test/rallar-bb-test/clock/compute-rallar-black-box-clock-offset.ts';
import type { PublicationWorkloadParameters } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';
import type {
    PublicationWorkloadVerdictInput
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-verdict.ts';
import { AL_PUBLICATION_STAGE_LIMITS } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import { AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS } from '@shared/alm/outbound/publication/al-outbound-publication-figures.ts';
import type { ALOutboundPublicationCounters } from '@shared/alm/outbound/publication/al-outbound-publication-ledger.ts';
import { toIdleALOutboundPublicationStageReport } from '@shared/alm/outbound/publication/al-outbound-publication-stage.ts';
import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { assertBoundedHistogram } from '@shared/measurement/assert-bounded-histogram.ts';
import { computeBoundedHistogramRecorded } from '@shared/measurement/bounded-histogram.ts';

import { toArrivalRow } from './publication-workload-arrival-rows.ts';
import { createRooms, POINT } from './publication-workload-test-point.ts';

export const PUBLISHER_ID = 'agent-1';
export const PUBLISHER_SESSION = 'session-publisher';

/** Frame `seq` leaves the publisher at this time on the API's clock, 500 ms after the one before. */
export function toSentAtApiEpochMs(seq: number): number {
    return 1_800_000_000_000 + seq * 500;
}

/** The point the evidence is of: one publisher and two subscribers on the API's clock, 60 frames below the cadence. */
export const VERDICT_POINT: PublicationWorkloadParameters = { ...POINT, clock: { kind: 'api-time' } };

/** The publisher's clock runs 400 ms behind the API's, so its own readings are 400 ms less. */
const PUBLISHER_CLOCK: RallarBlackBoxClockOffset = { reference: 'api-time', offsetMs: 400, uncertaintyMs: 3, measuredAtEpochMs: 1_799_999_990_000 };
const SUBSCRIBER_CLOCK: RallarBlackBoxClockOffset = { reference: 'api-time', offsetMs: -1_200, uncertaintyMs: 4, measuredAtEpochMs: 1_799_999_990_000 };

/** A removal is of a planned layout, as a page logs one when it accepts it. */
export interface LayoutEventInput {
    readonly agentId: string;
    readonly kind: 'layoutPlanned' | 'layoutAccepted' | 'layoutRemoved';
    readonly version: number;
    readonly atEpochMs: number;
}

export interface RunEvidenceInput {
    readonly parameters: PublicationWorkloadParameters;
    /** What the publisher's stage counted `admitted`; it superseded every other frame of the window. */
    readonly admitted: number;
    /** The stage's counters that say something else. */
    readonly stageCounters: Partial<ALOutboundPublicationCounters>;
    /** The publisher fault's `acted.drop`; `undefined` for a point with no loss. */
    readonly dropped: number | undefined;
    /** The copies each subscriber's page logged, by sequence number: one named twice is a duplicate. */
    readonly arrivedSeqs: Readonly<Record<string, readonly number[]>>;
    /** How long after its send, on the API's clock, each copy of a frame reached a subscriber's page. */
    readonly toArrivalAgeMs: (seq: number) => number;
    readonly layoutEvents: readonly LayoutEventInput[];
    /** The agents next to each agent in every layout of the run, as each page logs them; `undefined` where none does. */
    readonly nextHops: Readonly<Record<string, readonly string[]>> | undefined;
    /**
     * The frames each subscriber's page refused as superseded by the next, by sequence number: each page then logs the
     * admission of every copy it got too. `undefined` for a run whose pages connected without ALM diagnostics.
     */
    readonly refusedSeqs: Readonly<Record<string, readonly number[]>> | undefined;
    /** What a page logged beside all that. */
    readonly extraRows: Readonly<Record<string, readonly ApiJsonObject[]>>;
    /** The subscribers whose recipe stopped at its failed count gate, before the second clock reading and the `stats`. */
    readonly stoppedAgentIds: readonly string[];
    readonly sampleAgeClock: AlmReceivedSampleAgeClock;
    /** What a subscriber's count read as the age of each copy; 20 ms where it is not named. */
    readonly sampleAgesMs: Readonly<Record<string, number>>;
    /** Each agent's offset after the window, less the one before it. */
    readonly driftMs: Readonly<Record<string, number>>;
    readonly state: PublicationWorkloadVerdictInput['evidence']['distributedRun']['state'];
}

/** A run of the point, which has one publisher and no loss, whose every frame reached every subscriber once. */
export function toExactRun(parameters: PublicationWorkloadParameters): RunEvidenceInput {
    const seqs = toSeqs(parameters);
    return {
        parameters,
        admitted: seqs.length,
        stageCounters: {},
        dropped: undefined,
        arrivedSeqs: Object.fromEntries(toSubscriberIds(parameters).map((agentId) => [agentId, seqs])),
        toArrivalAgeMs: () => 20,
        layoutEvents: [],
        nextHops: undefined,
        refusedSeqs: undefined,
        extraRows: {},
        stoppedAgentIds: [],
        sampleAgeClock: { toleranceMs: 256, zeroedSamples: 0, lowestAgeMs: 19 },
        sampleAgesMs: {},
        driftMs: {},
        state: 'passed'
    };
}

export const EXACT_RUN: RunEvidenceInput = toExactRun(VERDICT_POINT);
export const ALL_SEQS: readonly number[] = toSeqs(VERDICT_POINT);

/** agent-1 publishes to agent-2, which refused frame 31 for the next one, and so did not relay it to agent-3. */
export const OVERTAKEN_RUN: RunEvidenceInput = {
    ...EXACT_RUN,
    layoutEvents: ['agent-1', 'agent-2', 'agent-3'].map((agentId) => ({
        agentId,
        kind: 'layoutAccepted',
        version: 4,
        atEpochMs: toSentAtApiEpochMs(0) - 10_000
    })),
    nextHops: { 'agent-1': ['agent-2'], 'agent-2': ['agent-1', 'agent-3'], 'agent-3': ['agent-2'] },
    refusedSeqs: { 'agent-2': [31] },
    arrivedSeqs: { 'agent-2': without(31), 'agent-3': without(31) }
};

export function without(...seqs: readonly number[]): readonly number[] {
    return ALL_SEQS.filter((seq) => !seqs.includes(seq));
}

function toSeqs({ windowMs, publishIntervalMs }: PublicationWorkloadParameters): readonly number[] {
    return Array.from({ length: windowMs / publishIntervalMs }, (_, index) => index + 1);
}

function toSubscriberIds({ participantCount }: PublicationWorkloadParameters): readonly string[] {
    return Array.from({ length: participantCount - 1 }, (_, index) => `agent-${index + 2}`);
}

/** The recorder's rows of the run, as a control server's `results.jsonl` and `events.jsonl` hold them. */
export function toVerdictInput(input: RunEvidenceInput): PublicationWorkloadVerdictInput {
    const rooms = createRooms(input.parameters);
    const [publisher, subscriber] = rooms[0].roles.map((role) => role.recipe.recipeId);
    const eventRows = [PUBLISHER_ID, ...toSubscriberIds(input.parameters)].flatMap((agentId) => toAgentEventRows(agentId, input));
    const starts = [
        { agentId: PUBLISHER_ID, recipeId: publisher, results: toPublisherResults(input) },
        ...toSubscriberIds(input.parameters).map((agentId) => ({ agentId, recipeId: subscriber, results: toSubscriberResults(agentId, input) }))
    ];
    return {
        parameters: input.parameters,
        rooms,
        evidence: {
            distributedRun: {
                state: input.state,
                commandLinks: starts.map(({ agentId, recipeId }) => ({
                    phase: 'start',
                    agentId,
                    recipeId,
                    commandId: `start-${agentId}`,
                    queuedAtEpochMs: toSentAtApiEpochMs(0)
                }))
            },
            resultRows: starts.map(({ agentId, results }) => ({
                agentId,
                commandId: `start-${agentId}`,
                fullResult: { value: { invocation: { eventHistory: { mode: 'full' } }, results: [...results] } }
            })),
            eventRows
        }
    };
}

const ROOM_ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'] as const;

/**
 * The rows of a run of several rooms, one `RunEvidenceInput` a room. Every room after the first has agents, sessions and
 * messages of its own: the second agent of the third room is `agent-of-third-2`.
 */
export function toSeveralRoomVerdictInput(runs: readonly RunEvidenceInput[]): PublicationWorkloadVerdictInput {
    const [first, ...further] = runs.map(toVerdictInput);
    const evidence = [
        first.evidence,
        ...further.map((room, index): typeof room.evidence =>
            JSON.parse(
                JSON.stringify(room.evidence)
                    .replaceAll(/\b(agent|session|msg)-/g, `$1-of-${ROOM_ORDINALS[index + 1]}-`)
                    .replaceAll('-room-1-', `-room-${index + 2}-`)
            )
        )
    ];
    return {
        ...first,
        evidence: {
            distributedRun: {
                ...first.evidence.distributedRun,
                commandLinks: evidence.flatMap(({ distributedRun }) => distributedRun.commandLinks)
            },
            resultRows: evidence.flatMap(({ resultRows }) => resultRows),
            eventRows: evidence.flatMap(({ eventRows }) => eventRows)
        }
    };
}

function toPublisherResults(input: RunEvidenceInput): readonly ApiJsonObject[] {
    const prefix = 'publication-workload-publisher';
    const seqs = toSeqs(input.parameters);
    return [
        ...toClockResults(PUBLISHER_ID, prefix, input),
        toResult(`${prefix}-connect`, 'rtc.connect', { sessionId: PUBLISHER_SESSION }),
        toResult(`${prefix}-frames`, 'loop', {
            childResultCount: seqs.length,
            passed: seqs.length,
            pacing: { completedIterations: seqs.length, elapsedMs: input.parameters.windowMs, achievedRateHz: 1.99 },
            results: seqs.map((seq) => ({
                iteration: seq,
                result: { startedAtEpochMs: toSentAtApiEpochMs(seq) - PUBLISHER_CLOCK.offsetMs, value: { msgId: `msg-${seq}` } }
            }))
        }),
        toStatsResult(PUBLISHER_ID, prefix, input),
        ...(input.dropped === undefined ? [] : [toResult(`${prefix}-loss-release`, 'fault.inject', {
            faultId: 'publication-workload-loss',
            injected: true,
            acted: { drop: input.dropped, delay: 0, rewrite: 0, 'not-ready': 0, backpressure: 0 }
        })])
    ];
}

function toSubscriberResults(agentId: string, input: RunEvidenceInput): readonly ApiJsonObject[] {
    const prefix = 'publication-workload-subscriber';
    const observed = new Set(input.arrivedSeqs[agentId]).size;
    const noAge = assertBoundedHistogram(AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS, 'AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS');
    const ageMs = input.sampleAgesMs[agentId] ?? 20;
    const { histogram } = computeBoundedHistogramRecorded(noAge, Array.from({ length: observed }, () => ageMs));
    const [clock, clockAfter] = toClockResults(agentId, prefix, input);
    const received = toResult(`${prefix}-received`, 'messages.received', {
        observed,
        sampleAge: { from: 'sentAtEpochMs', ageMs: toJsonObject(histogram), unrecordedSamples: 0, clock: { ...input.sampleAgeClock } }
    });
    return input.stoppedAgentIds.includes(agentId)
        ? [clock, { ...received, status: 'failed', ok: false }]
        : [clock, received, clockAfter, toStatsResult(agentId, prefix, input)];
}

function toClockResults(agentId: string, prefix: string, input: RunEvidenceInput): readonly ApiJsonObject[] {
    const before = agentId === PUBLISHER_ID ? PUBLISHER_CLOCK : SUBSCRIBER_CLOCK;
    const after = { ...before, offsetMs: before.offsetMs + (input.driftMs[agentId] ?? 0) };
    return [
        toResult(`${prefix}-clock`, 'clock.offset', { ...before }),
        toResult(`${prefix}-clock-after`, 'loop', { results: [{ result: { ok: true, value: { ...after } } }] })
    ];
}

function toStatsResult(agentId: string, prefix: string, input: RunEvidenceInput): ApiJsonObject {
    const stage = toIdleALOutboundPublicationStageReport(AL_PUBLICATION_STAGE_LIMITS);
    const staged = toSeqs(input.parameters).length;
    const counters = { ...stage.counters, staged, superseded: staged - input.admitted, admitted: input.admitted, ...input.stageCounters };
    const identity = { runtimeId: `runtime-${agentId}`, generation: 1 };
    return toResult(`${prefix}-stats`, 'stats', {
        eventHistory: {
            ...identity,
            policy: { mode: 'full' },
            totalEvents: toAgentEventRows(agentId, input).length,
            evictedEvents: 0,
            capture: { status: 'continuous', start: { ...identity, ordinal: 1 } }
        },
        rallar: { alm: { overloaded: false, publication: toJsonObject({ ...stage, counters }) } }
    });
}

/** The agent's own log in order, each row under its place in it. */
function toAgentEventRows(agentId: string, input: RunEvidenceInput): readonly ApiJsonValue[] {
    const rows: readonly ApiJsonObject[] = [
        toDiagnosticRow(agentId, 1, 'connect_completed', { sessionId: toSessionId(agentId), almDiagnostics: input.refusedSeqs !== undefined }),
        ...toRoutingRows(agentId, input),
        ...input.layoutEvents.filter((event) => event.agentId === agentId).map(toLayoutRow),
        ...(input.arrivedSeqs[agentId] ?? []).map((seq) =>
            toArrivalRow({
                agentId,
                senderId: PUBLISHER_SESSION,
                seq,
                sentAtEpochMs: toSentAtApiEpochMs(seq),
                atEpochMs: toSentAtApiEpochMs(seq) + input.toArrivalAgeMs(seq) - SUBSCRIBER_CLOCK.offsetMs
            })
        ),
        ...(input.extraRows[agentId] ?? [])
    ];
    // A page numbers its events as they happen.
    const inOrder = rows.toSorted((left, right) => Number(left.atEpochMs) - Number(right.atEpochMs));
    return inOrder.map((row, index) => ({
        ...row,
        value: {
            ...(isApiJsonObject(row.value) ? row.value : {}),
            history: { runtimeId: `runtime-${agentId}`, generation: 1, ordinal: index + 1 }
        }
    }));
}

function toSessionId(agentId: string): string {
    return agentId === PUBLISHER_ID ? PUBLISHER_SESSION : `session-${agentId}`;
}

/** Each layout the page accepted with its edges, and what its admission said of each frame. */
function toRoutingRows(
    agentId: string,
    { layoutEvents, nextHops, arrivedSeqs, refusedSeqs }: RunEvidenceInput
): readonly ApiJsonObject[] {
    const accepted = layoutEvents.filter((event) => event.agentId === agentId && event.kind === 'layoutAccepted');
    return [
        ...(nextHops === undefined ? [] : accepted.map(({ version, atEpochMs }) =>
            toDiagnosticRow(agentId, atEpochMs + 300, 'formation.changed', {
                accepted: {
                    identity: toLayoutIdentity(version),
                    overlay: {
                        nextHopsBySessionId: Object.fromEntries(
                            Object.entries(nextHops).map(([hop, hops]) => [toSessionId(hop), hops.map(toSessionId)])
                        )
                    }
                }
            })
        )),
        ...(refusedSeqs === undefined
            ? []
            : (arrivedSeqs[agentId] ?? []).map((seq) => toAdmissionRow({ agentId, seq, afterSendMs: 19, outcome: 'committed', reason: 'admitted' }))),
        ...(refusedSeqs?.[agentId] ?? []).map((seq) =>
            toAdmissionRow({ agentId, seq, afterSendMs: 900, outcome: 'rejected', reason: `Message superseded by msg-${seq + 1}` })
        )
    ];
}

export interface AdmissionRowInput {
    readonly agentId: string;
    readonly seq: number;
    readonly afterSendMs: number;
    readonly outcome: string;
    readonly reason: string;
    /** The session whose page sent the copy; the publisher's where absent. */
    readonly fromPeerId?: string;
}

/** A page's log of what its admission said of a copy of frame `seq`. */
export function toAdmissionRow({ agentId, seq, afterSendMs, outcome, reason, fromPeerId = PUBLISHER_SESSION }: AdmissionRowInput): ApiJsonObject {
    return toDiagnosticRow(agentId, toSentAtApiEpochMs(seq) + afterSendMs, 'alm.inbound_diagnostics', {
        kind: 'admission-outcome',
        msgId: `msg-${seq}`,
        carrier: 'rtc',
        fromPeerId,
        outcome,
        reason
    });
}

/** `atEpochMs` is the API's; the row carries the page's own clock. */
export function toDiagnosticRow(agentId: string, atEpochMs: number, name: string, detail: ApiJsonObject): ApiJsonObject {
    const { offsetMs } = agentId === PUBLISHER_ID ? PUBLISHER_CLOCK : SUBSCRIBER_CLOCK;
    return {
        kind: 'rtc-diagnostic',
        agentId,
        atEpochMs: atEpochMs - offsetMs,
        value: { topic: `rallar.browser.${name}`, payload: { data: detail } }
    };
}

/** The readings of a stats row beside its peers; its session is the agent's first where it names none. */
export interface StatsRowReadings {
    readonly sessionId?: string | undefined;
    readonly congestion?: ApiJsonObject;
    readonly alm?: ApiJsonObject;
}

/** What the control client's periodic stats leave in the journal; the page's clock is `at` seconds in. */
export function toStatsRow(agentId: string, at: number, peers: readonly ApiJsonObject[], readings: StatsRowReadings = {}): ApiJsonObject {
    const atEpochMs = toSentAtApiEpochMs(1) + at * 1_000;
    const { sessionId, ...others } = { sessionId: agentId === 'agent-1' ? 'session-publisher' : `session-${agentId}`, ...readings };
    const rallar = { rtcPaths: { ...(sessionId === undefined ? {} : { sessionId }), peers }, ...others };
    return {
        kind: 'event',
        name: `control-stats-${at}`,
        status: 'stats',
        agentId,
        atEpochMs,
        value: { kind: 'stats', topic: 'rallar.bb.stats', atEpochMs, payload: { atEpochMs, rallar } }
    };
}

function toLayoutIdentity(version: number): ApiJsonObject {
    return { groupRevision: 2, presenceRevision: 1, version, state: 'active' };
}

function toLayoutRow({ agentId, kind, version, atEpochMs }: LayoutEventInput): ApiJsonObject {
    const role = kind === 'layoutAccepted' ? 'accepted' : 'planned';
    return toDiagnosticRow(agentId, atEpochMs, 'formation.layout', { kind, role, identity: toLayoutIdentity(version) });
}

function toResult(commandId: string, kind: string, value: ApiJsonObject): ApiJsonObject {
    return { commandId, kind, status: 'ok', ok: true, startedAtEpochMs: 1, endedAtEpochMs: 2, durationMs: 1, value };
}

/** A typed report as the JSON a control connection carries. */
function toJsonObject(value: object): ApiJsonObject {
    return JSON.parse(JSON.stringify(value)) as ApiJsonObject;
}
