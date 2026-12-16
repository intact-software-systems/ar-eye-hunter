import { AppTopics } from '../../../../shared/api/api-config.ts';
import { isApiJsonObject, type ApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import { isNonnegativeInteger } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isFiniteNumber, isNonEmptyText, isOneOf } from '../artifact-json-value-guards.ts';

export interface Observation {
    readonly atEpochMs: number;
    readonly stage: string;
    readonly source: string;
    readonly layoutVersion?: number;
    readonly generation?: number;
}

interface ServerObservation extends Observation {
    readonly status: string;
    readonly sentCount?: number;
}

export interface Message {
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

export function joinRtcApiTiming(joins: ReadonlyMap<string, ServerJoin | null>, rows: Iterable<ApiJsonObject>) {
    let availableServerRows = 0;
    let matchedServerRows = 0;
    for (const row of rows) {
        const match = recordTiming(joins, row);
        if (match === 'ignored') {
            continue;
        }
        availableServerRows++;
        if (match === 'matched') {
            matchedServerRows++;
        }
    }
    return { availableServerRows, matchedServerRows };
}
// Only the closed projection from the API timing adapter enters this join.
function recordTiming(
    joins: ReadonlyMap<string, ServerJoin | null>,
    row: ApiJsonObject
): 'ignored' | 'unmatched' | 'matched' {
    const { component, operation, status, atEpochMs, wsReceipt, details } = row;
    if (!isFiniteNumber(atEpochMs) || !isOneOf(status, ['ok', 'error'])) {
        return 'ignored';
    }
    if (
        component === 'ws-receipt' && operation === 'business-socket-decision' && isApiJsonObject(wsReceipt) &&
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
    if (
        component !== 'rtc-signaling-relay' || !isApiJsonObject(details) || !isNonnegativeInteger(details.sentCount) ||
        !isOneOf(operation, ['local-send', 'cluster-notice', 'undelivered'])
    ) {
        return 'ignored';
    }
    const join = joins.get(toMessageKey({ ...details, traceId: row.traceId }) ?? '');
    if (!join || join.target !== row.sessionId) {
        return 'unmatched';
    }
    join.message.server.push({ source: component, stage: operation, atEpochMs, status, sentCount: details.sentCount });
    return 'matched';
}
