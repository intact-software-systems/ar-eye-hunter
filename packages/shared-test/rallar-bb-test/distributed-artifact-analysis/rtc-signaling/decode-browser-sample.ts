import { isApiJsonObject, type ApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import {
    RTC_NATIVE_SIGNAL_DISPOSITIONS,
    RTC_SERVICE_SIGNAL_DISPOSITIONS,
    RTC_SIGNAL_CALLER_RELEASES
} from '../../../../shared/webrtc/rtc-signaling-diagnostics.ts';
import type { ParsedDistributedArtifactJsonlRow } from '../../distributed-artifact-pipeline.ts';
import { isFiniteNumber, isNonEmptyText, isOneOf } from '../artifact-json-value-guards.ts';
import { decodeJsonlControlEventEnvelope } from '../decode-jsonl-control-envelopes.ts';

export interface BrowserSample {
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
        value.kind !== 'diagnostic' ||
        !isNonEmptyText(value.topic) ||
        !isApiJsonObject(value.payload) || !isApiJsonObject(value.payload.data)
    ) {
        return null;
    }
    return {
        agentId: event.agentId,
        topic: value.topic,
        atEpochMs: isFiniteNumber(value.atEpochMs) ? value.atEpochMs : event.atEpochMs,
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
