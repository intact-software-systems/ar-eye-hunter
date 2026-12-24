import { AppTopics } from '../../../../shared/api/api-config.ts';
import { isApiJsonObject, type ApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import { isFiniteNumber, isNonEmptyText, isOneOf } from '../artifact-json-value-guards.ts';
import {
    decodeRtcTiming,
    decodeVolatileDrain,
    type RtcDispatchPhases,
    type RtcRelayPhases,
    type RtcTiming,
    type VolatileDrain
} from './decode-rtc-timing.ts';
import type { BrowserDelivery } from './receiver/rtc-browser-delivery.ts';

export interface Observation {
    readonly atEpochMs: number;
    readonly stage: string;
    readonly source: string;
    readonly layoutVersion?: number;
    readonly generation?: number;
}

interface ServerObservation extends Observation, RtcRelayPhases {
    readonly dispatch?: RtcDispatchPhases;
    readonly status: string;
    readonly sentCount?: number;
    readonly durationMs?: number;
    readonly queueSequence?: number;
    readonly queueAgeMs?: number;
    readonly expiresAtMs?: number;
    readonly publisher?: number;
    readonly receiver?: number;
    readonly socketGenerationStartedAtEpochMs?: number;
}

export interface Message {
    browser?: BrowserDelivery;
    readonly transport: Observation[];
    readonly server: ServerObservation[];
}

export function toMessageKey(record: ApiJsonObject): string | undefined {
    const { senderId, msgId, traceId } = record;
    return isNonEmptyText(senderId) && isNonEmptyText(msgId) && isNonEmptyText(traceId)
        ? JSON.stringify([senderId, msgId, traceId])
        : undefined;
}

export interface ServerJoin {
    readonly target: string;
    readonly message: Message;
}

interface JournalPosition {
    readonly replicas: Map<string, number>;
    readonly queueSequence: number;
}

interface ServerCoverage {
    readonly availableServerRows: number;
    readonly matchedServerRows: number;
    readonly drains: Map<number, VolatileDrain[]>;
}

export function joinRtcApiTiming(
    joins: ReadonlyMap<string, ServerJoin | null>,
    rows: Iterable<ApiJsonObject>
): ServerCoverage {
    const replicas = new Map<string, number>();
    const drains: ServerCoverage['drains'] = new Map();
    let availableServerRows = 0;
    let matchedServerRows = 0;
    for (const row of rows) {
        const drain = decodeVolatileDrain(row);
        if (drain) {
            const publisher = replicaIndex(replicas, drain.details.publisherId);
            const batches = drains.get(publisher) ?? [];
            batches.push(drain);
            drains.set(publisher, batches);
            continue;
        }
        const match = recordTiming(joins, row, { replicas, queueSequence: availableServerRows });
        if (match === 'ignored') {
            continue;
        }
        availableServerRows++;
        if (match === 'matched') {
            matchedServerRows++;
        }
    }
    return { availableServerRows, matchedServerRows, drains };
}

// Only the closed projection from the API timing adapter enters this join.
function recordTiming(
    joins: ReadonlyMap<string, ServerJoin | null>,
    row: ApiJsonObject,
    position: JournalPosition
): 'ignored' | 'unmatched' | 'matched' {
    const { component, operation, status, atEpochMs, wsReceipt } = row;
    if (
        component === 'ws-receipt' && isFiniteNumber(atEpochMs) && isOneOf(status, ['ok', 'error']) &&
        operation === 'business-socket-decision' && isApiJsonObject(wsReceipt) &&
        wsReceipt.topicId === AppTopics.rtcSignaling && wsReceipt.typeId === AppTopics.rtcSignaling &&
        wsReceipt.traceId === row.traceId && isNonEmptyText(wsReceipt.outcome)
    ) {
        const join = joins.get(toMessageKey(wsReceipt) ?? '');
        if (!join) {
            return 'unmatched';
        }
        join.message.server.push({ source: component, stage: wsReceipt.outcome, atEpochMs, status });
        return 'matched';
    }

    const timing = decodeRtcTiming(row);
    if (!timing) {
        return 'ignored';
    }
    const key = toMessageKey({ ...timing.details, traceId: timing.traceId });
    const join = joins.get(key ?? '');
    if (!join || ('sessionId' in timing && join.target !== timing.sessionId)) {
        return 'unmatched';
    }
    join.message.server.push(toServerObservation(timing, position));
    return 'matched';
}

function toServerObservation(timing: RtcTiming, { replicas, queueSequence }: JournalPosition): ServerObservation {
    const common = {
        source: timing.component,
        stage: timing.operation,
        atEpochMs: timing.atEpochMs,
        status: timing.status,
        durationMs: timing.durationMs
    };
    if (timing.component === 'rtc-signaling-dispatch') {
        const { ordinal, startedAtEpochMs, returnedAtEpochMs, requestedMs, heldMs } = timing.details;
        return { ...common, dispatch: { ordinal, startedAtEpochMs, returnedAtEpochMs, requestedMs, heldMs } };
    }
    if (timing.component === 'rtc-signaling-queue') {
        const { publisherId, queueAgeMs, expiresAtMs } = timing.details;
        return { ...common, publisher: replicaIndex(replicas, publisherId), queueSequence, queueAgeMs, expiresAtMs };
    }
    if (timing.component === 'rtc-signaling-receiver') {
        const { publisherId, receiverId, socketGenerationStartedAtEpochMs, sentCount } = timing.details;
        return {
            ...common,
            publisher: replicaIndex(replicas, publisherId),
            receiver: replicaIndex(replicas, receiverId),
            socketGenerationStartedAtEpochMs,
            sentCount
        };
    }
    const { details } = timing;
    return {
        ...common,
        sentCount: details.sentCount,
        socketSendMs: details.socketSendMs,
        publicationMs: details.publicationMs,
        queryCount: details.queryCount,
        queryPreSendMs: details.queryPreSendMs,
        queryResponseMs: details.queryResponseMs,
        queryCompletionMs: details.queryCompletionMs,
        roomReadQueryCount: details.roomReadQueryCount,
        roomReadMs: details.roomReadMs
    };
}

function replicaIndex(replicas: Map<string, number>, id: string): number {
    const index = replicas.get(id) ?? replicas.size + 1;
    replicas.set(id, index);
    return index;
}

export interface TracedMessage extends Message {
    readonly outcome: string;
}

// Only a destination observation proves browser receipt. Ineligible sibling replicas are expected during fan-out.
export function summarizeSignal(message: Message): TracedMessage {
    return { ...message, outcome: resolveOutcome(message) };
}

function resolveOutcome({ transport, server }: Message): string {
    if (transport.some((event) => event.stage === 'receipt')) {
        return 'received';
    }
    if (server.some((event) => event.stage === 'local-send' && event.sentCount === 1 && event.status === 'ok')) {
        return 'socket-sent';
    }
    const relay = server.find((event) => event.source === 'rtc-signaling-relay');
    if (relay?.status === 'error') {
        return 'relay-error';
    }
    if (server.some((event) => event.stage === 'send-failed')) {
        return 'send-failed';
    }
    // A subscriber observed expiry. Other replicas may have no captured result.
    if (server.some((event) => event.source === 'rtc-signaling-receiver' && event.stage === 'expired-on-receipt')) {
        return 'expired-on-receipt';
    }
    if (relay) {
        return relay.stage;
    }
    const queue = server.filter((event) => event.source === 'rtc-signaling-queue');
    const last = queue.at(-1);
    if (last) {
        return last.stage;
    }
    const decision = server.find((event) => event.source === 'ws-receipt');
    if (decision) {
        return decision.stage === 'admitted' ? 'admitted-without-dispatch' : decision.stage;
    }
    return transport.at(-1)?.stage ?? 'unknown';
}
