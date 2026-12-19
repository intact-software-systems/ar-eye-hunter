import { AppTopics } from '../../../../shared/api/api-config.ts';
import { isApiJsonObject, type ApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import {
    RTC_NATIVE_SIGNAL_DISPOSITIONS,
    RTC_SERVICE_SIGNAL_DISPOSITIONS,
    RTC_SIGNAL_CALLER_RELEASES
} from '../../../../shared/webrtc/rtc-signaling-diagnostics.ts';
import { ALM_ADMISSION_VERDICTS } from '../../alm/decode-alm-runtime-record.ts';
import { isNonnegativeInteger } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import type { ParsedDistributedArtifactJsonlRow } from '../../distributed-artifact-pipeline.ts';
import { isFiniteNumber, isNonEmptyText, isOneOf } from '../artifact-json-value-guards.ts';
import { decodeJsonlControlEventEnvelope } from '../decode-jsonl-control-envelopes.ts';
import { toMessageKey, type Observation } from './join-rtc-api-timing.ts';

export interface BrowserSample {
    readonly layoutVersion: number | null;
    readonly lifecycleSession: string | null;
    readonly connection: string | null;
    readonly agentId: string;
    readonly topic: string;
    readonly atEpochMs: number;
    readonly data: ApiJsonObject;
}

// null denotes an unrelated event. Invalid JSON must not hide the remaining observations.
export function decodeBrowserSample(
    line: ParsedDistributedArtifactJsonlRow,
    runId: string
): BrowserSample | null | undefined {
    const row = line.value;
    if (!isApiJsonObject(row) || (row.runId !== undefined && row.runId !== runId)) {
        return undefined;
    }
    if (row.kind === 'step-result') {
        return null;
    }
    const event = decodeJsonlControlEventEnvelope(row, runId).right;
    if (!event) {
        return undefined;
    }
    const value = event.payload;
    if (
        (event.kind !== 'event' && event.kind !== 'diagnostic') || !isApiJsonObject(value) ||
        (value.kind !== 'diagnostic' && !(value.kind === 'event' && value.topic === 'rallar.browser.closed')) ||
        !isNonEmptyText(value.topic) ||
        !isApiJsonObject(value.payload) || !isApiJsonObject(value.payload.data)
    ) {
        return null;
    }
    const { status, kind, identity } = value.payload.data;
    return {
        layoutVersion: value.topic === 'rallar.browser.formation.layout' && kind === 'layoutAccepted' &&
                isApiJsonObject(identity) && isNonnegativeInteger(identity.version)
            ? identity.version
            : null,
        lifecycleSession: value.topic === 'rallar.browser.rtc.lifecycle' && isApiJsonObject(status) &&
                isNonEmptyText(status.sessionId)
            ? status.sessionId
            : null,
        connection: isNonEmptyText(value.connection) ? value.connection : null,
        agentId: event.agentId,
        topic: value.topic,
        atEpochMs: value.topic === 'rallar.browser.rtc.signaling_diagnostics' &&
                isNonnegativeInteger(value.payload.data.atEpochMs)
            ? value.payload.data.atEpochMs
            : isFiniteNumber(value.atEpochMs)
            ? value.atEpochMs
            : event.atEpochMs,
        data: value.payload.data
    };
}

interface SignalDecision {
    readonly source: string;
    readonly stage: string;
}

export function resolveSignalDecision(data: ApiJsonObject): SignalDecision | undefined {
    const { kind, disposition } = data;
    if (kind === 'service-signal-route' && isOneOf(disposition, RTC_SERVICE_SIGNAL_DISPOSITIONS)) {
        return { source: kind, stage: disposition };
    }
    if (kind === 'native-signal-decision' && isOneOf(disposition, RTC_NATIVE_SIGNAL_DISPOSITIONS)) {
        return { source: kind, stage: disposition };
    }
    if (kind === 'signal-caller-release' && isOneOf(disposition, RTC_SIGNAL_CALLER_RELEASES)) {
        return { source: kind, stage: disposition };
    }
    return undefined;
}
export interface SignalTransport {
    readonly observation: Observation;
    readonly generation: number;
    readonly key: string;
}
export function decodeTransport(
    { data, atEpochMs }: BrowserSample,
    source: string,
    layoutVersion: number | undefined
): SignalTransport | undefined {
    const key = toMessageKey(data);
    const stage = resolveTransportStage(data);
    const generation = data.connectionGeneration;
    if (!stage || !key || data.senderId !== source || !isNonnegativeInteger(generation)) {
        return;
    }
    return {
        key,
        generation,
        observation: { source: 'signal-transport', stage, atEpochMs, layoutVersion, generation }
    };
}

function resolveTransportStage({ disposition, admission }: ApiJsonObject): string | undefined {
    if (disposition === 'admission') {
        return isOneOf(admission, ALM_ADMISSION_VERDICTS) ? admission : undefined;
    }
    return isOneOf(disposition, ['submission', 'receipt', 'submission-error']) ? disposition : undefined;
}

export function isAnswerDescription(data: ApiJsonObject): boolean {
    return data.kind === 'native-signal-decision' && (
        (data.signalType === 'Offer' && data.disposition === 'local-answer-description-returned') ||
        (data.signalType === 'Answer' && data.disposition === 'remote-description-returned')
    );
}

type InboundObservation = { readonly route: string; readonly kind: 'returned'; } | {
    readonly route: string;
    readonly kind: 'admitted' | 'expired';
    readonly message: string | undefined;
};

export function decodeInboundObservation(agentId: string, data: ApiJsonObject): InboundObservation | undefined {
    const { msgId, traceId, fromPeerId } = data;
    if (
        data.carrier !== 'ws' || data.typeId !== AppTopics.rtcSignaling || !isNonEmptyText(msgId) ||
        !isNonEmptyText(traceId)
    ) {
        return;
    }
    const route = JSON.stringify([agentId, msgId, traceId]);
    if (data.kind === 'consumer-invocation' && data.outcome === 'returned') {
        return { route, kind: 'returned' };
    }
    if (data.kind !== 'admission-outcome') {
        return;
    }
    const message = toMessageKey({ senderId: fromPeerId, msgId, traceId });
    if (data.outcome === 'committed' && data.reason === 'admitted') {
        return { route, kind: 'admitted', message };
    }
    if (data.outcome === 'rejected' && data.reason === 'expired') {
        return { route, kind: 'expired', message };
    }
}
