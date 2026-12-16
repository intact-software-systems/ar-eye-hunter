import type { ApiJsonObject } from '../../../packages/shared/api/api-json-value.ts';
import {
    isAllowedApiTimingString,
    isApiTimingRecord,
    isSafeApiTimingIdentity
} from './to-safe-api-ws-receipt-observation.ts';

export function decodeSafeApiRtcRelayFields(record: ApiJsonObject): ApiJsonObject | undefined {
    const { operation, status, details, traceId, sessionId } = record;
    if (
        !isAllowedApiTimingString(operation, ['local-send', 'cluster-notice', 'undelivered']) ||
        !isSafeApiTimingIdentity(traceId) || !isSafeApiTimingIdentity(sessionId) || !isApiTimingRecord(details)
    ) {
        return undefined;
    }
    const { senderId, msgId, recipientCount, sentCount } = details;
    // A stale local socket can receive a signal before publication to the other replicas.
    if (
        !isSafeApiTimingIdentity(senderId) || !isSafeApiTimingIdentity(msgId) ||
        (recipientCount !== 0 && recipientCount !== 1) || (sentCount !== 0 && sentCount !== 1) ||
        sentCount > recipientCount || (operation === 'local-send' && sentCount !== 1) ||
        (operation === 'undelivered' && sentCount !== 0) || (status === 'error' && operation !== 'cluster-notice')
    ) {
        return undefined;
    }
    return { sessionId, traceId, details: { senderId, msgId, recipientCount, sentCount } };
}
