import { isGroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import { Either } from '@shared/resilience/Either.ts';

import { isIdentity, isIdentityList } from '../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { RALLAR_BLACK_BOX_CONTROL_PROTOCOL_VERSION, type ControlClientIdentity } from '../control-protocol.ts';
import type {
    LayoutAgreement,
    LayoutObservation
} from '../distributed-artifact-analysis/mixed-rtc/qualification/compute-layout-agreement.ts';
import type {
    RallarBlackBoxTestBarrierCommand,
    RallarBlackBoxTestRecord,
    RallarBlackBoxTestRuntimeEventInput
} from '../rallar-black-box-test-contracts.ts';
import { decodeRecord } from '../runtime/decode-runtime-result-values.ts';
import { isJsonRecordValue } from '../schema/json-schema-validation.ts';

export const RALLAR_BLACK_BOX_BARRIER_ARRIVED_TOPIC = 'rallar.bb.barrier.arrived';
export const RALLAR_BLACK_BOX_BARRIER_RESOLVED_TOPIC = 'rallar.bb.barrier.resolved';

export const CONTROL_BARRIER_FAILURE_REASONS = [
    'timed-out',
    'participant-failed',
    'not-a-participant',
    'conflicting-arrival',
    'unknown-participant-role',
    'no-distributed-run'
] as const;

export type ControlBarrierFailureReason = typeof CONTROL_BARRIER_FAILURE_REASONS[number];

/** What an agent reports on reaching a barrier; the control server keys it by the envelope's agent. */
export interface RallarBlackBoxBarrierArrival {
    /** This agent has finished its recipe body and can no longer reach an earlier barrier. */
    readonly terminal?: true;
    readonly barrierId: string;
    readonly timeoutMs: number;
    /** Undefined: every target agent the distributed run started takes part. */
    readonly participants: readonly string[] | undefined;
    /** The session in the RTC graph, distinct from the control envelope's agent. */
    readonly layout?: LayoutObservation;
}

export type ControlBarrierResolution =
    | Readonly<{
        outcome: 'released';
        arrivedAgentIds: readonly string[];
        /** A released observation round authorizes a send only when its layout is ready. */
        layoutStatus?: LayoutAgreement['status'];
    }>
    | Readonly<{
        outcome: 'failed';
        reason: ControlBarrierFailureReason;
        arrivedAgentIds: readonly string[];
        missingAgentIds: readonly string[];
    }>;

/** The one server-to-agent frame that is not a command: it resolves a barrier the agent is waiting at. */
export type ControlBarrierEnvelope = Readonly<{
    kind: 'barrier';
    protocolVersion: 1;
    runId: string;
    agentId: string;
    barrierId: string;
    resolution: ControlBarrierResolution;
}>;

export function toBarrierArrivedEvent(
    command: RallarBlackBoxTestBarrierCommand & Readonly<{ commandId: string; }>,
    layout?: LayoutObservation
): RallarBlackBoxTestRuntimeEventInput {
    return {
        kind: 'event',
        topic: RALLAR_BLACK_BOX_BARRIER_ARRIVED_TOPIC,
        commandId: command.commandId,
        severity: 'info',
        payload: {
            barrierId: command.barrierId,
            timeoutMs: command.timeoutMs,
            ...(command.runOnFailure === true ? { terminal: true } : {}),
            ...(layout === undefined ? {} : { layout }),
            ...(command.participants === undefined ? {} : { participants: [...command.participants] })
        }
    };
}

export function toBarrierResolvedEvent(envelope: ControlBarrierEnvelope): RallarBlackBoxTestRuntimeEventInput {
    return {
        kind: 'event',
        topic: RALLAR_BLACK_BOX_BARRIER_RESOLVED_TOPIC,
        severity: envelope.resolution.outcome === 'released' ? 'info' : 'error',
        payload: { barrierId: envelope.barrierId, resolution: envelope.resolution }
    };
}

/** Reads a forwarded runtime event; anything but a well-formed arrival is Left. */
export function decodeBarrierArrival(event: unknown): Either<string, RallarBlackBoxBarrierArrival> {
    if (
        !isJsonRecordValue(event) || event.topic !== RALLAR_BLACK_BOX_BARRIER_ARRIVED_TOPIC ||
        !isJsonRecordValue(event.payload)
    ) {
        return Either.ofLeft('Not a barrier arrival.');
    }
    const { barrierId, timeoutMs, participants, layout, terminal } = event.payload;
    if (
        !isIdentity(barrierId) ||
        typeof timeoutMs !== 'number' || !Number.isInteger(timeoutMs) || timeoutMs < 1
    ) {
        return Either.ofLeft('A barrier arrival names its barrierId and a positive integer timeoutMs.');
    }
    if (participants !== undefined && !isTextList(participants)) {
        return Either.ofLeft('Barrier participants are role names.');
    }
    if (terminal !== undefined) {
        if (terminal !== true || layout !== undefined) {
            return Either.ofLeft('Only a terminal barrier may declare completion of the recipe body.');
        }
        return Either.ofRight({ barrierId, timeoutMs, participants, terminal });
    }
    if (layout === undefined) {
        return Either.ofRight({ barrierId, timeoutMs, participants });
    }
    if (participants !== undefined || !isLayoutObservation(layout)) {
        return Either.ofLeft('Layout rounds require a session observation from every started agent.');
    }
    return Either.ofRight({ barrierId, timeoutMs, participants, layout });
}

function isLayoutObservation(value: unknown): value is LayoutObservation {
    return isJsonRecordValue(value) && isIdentity(value.agentId) && isIdentity(value.state) &&
        (value.acceptedLayoutIdentity === undefined || isGroupLayoutIdentity(value.acceptedLayoutIdentity)) &&
        isIdentityList(value.desiredPeerIds) && isIdentityList(value.readyPeerIds);
}

export function decodeBarrierResolution(value: unknown): Either<string, ControlBarrierResolution> {
    if (!isJsonRecordValue(value) || !isTextList(value.arrivedAgentIds)) {
        return Either.ofLeft('A barrier resolution names the agents that arrived.');
    }
    const arrivedAgentIds = value.arrivedAgentIds;
    if (value.outcome === 'released') {
        const { layoutStatus } = value;
        if (layoutStatus === undefined) {
            return Either.ofRight({ outcome: 'released', arrivedAgentIds });
        }
        if (layoutStatus !== 'ready' && layoutStatus !== 'incomplete' && layoutStatus !== 'diverged') {
            return Either.ofLeft('Invalid layout round status.');
        }
        return Either.ofRight({ outcome: 'released', arrivedAgentIds, layoutStatus });
    }
    const reason = CONTROL_BARRIER_FAILURE_REASONS.find((candidate) => candidate === value.reason);
    if (value.outcome === 'failed' && reason !== undefined && isTextList(value.missingAgentIds)) {
        return Either.ofRight({
            outcome: 'failed',
            reason,
            arrivedAgentIds,
            missingAgentIds: value.missingAgentIds
        });
    }
    return Either.ofLeft(
        'A barrier resolution is released, or failed with a known reason and the agents still missing.'
    );
}

export function decodeControlBarrierEnvelope(
    message: unknown,
    expected: ControlClientIdentity
): Either<string, ControlBarrierEnvelope> {
    const record = decodeJsonRecord(message);
    if (record?.kind !== 'barrier' || record.protocolVersion !== RALLAR_BLACK_BOX_CONTROL_PROTOCOL_VERSION) {
        return Either.ofLeft('Not a control barrier envelope.');
    }
    const barrierId = record.barrierId;
    if (record.runId !== expected.runId || record.agentId !== expected.agentId || !isIdentity(barrierId)) {
        return Either.ofLeft('Control barrier envelope does not address this agent.');
    }
    return decodeBarrierResolution(record.resolution).mapRight((resolution) => ({
        kind: 'barrier' as const,
        protocolVersion: RALLAR_BLACK_BOX_CONTROL_PROTOCOL_VERSION,
        runId: expected.runId,
        agentId: expected.agentId,
        barrierId,
        resolution
    }));
}

function decodeJsonRecord(message: unknown): RallarBlackBoxTestRecord | undefined {
    try {
        return decodeRecord(typeof message === 'string' ? JSON.parse(message) : message);
    }
    catch {
        return undefined;
    }
}

function isTextList(value: unknown): value is readonly string[] {
    return Array.isArray(value) && value.every(isIdentity);
}
