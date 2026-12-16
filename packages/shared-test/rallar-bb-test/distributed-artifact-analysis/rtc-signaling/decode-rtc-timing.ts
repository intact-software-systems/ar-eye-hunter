import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../../../../shared/api/api-json-value.ts';
import { RTC_SIGNALING_STAGES } from '../../../../shared/webrtc/rtc-signaling-diagnostics.ts';
import { isNonnegativeInteger } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isFiniteNumber, isOneOf } from '../artifact-json-value-guards.ts';

interface Timing extends ApiJsonObject {
    readonly type: 'rallar.timing';
    readonly traceId: string;
    readonly atEpochMs: number;
    readonly durationMs: number;
    readonly status: 'ok' | 'error';
}
interface MessageKey extends ApiJsonObject {
    readonly senderId: string;
    readonly msgId: string;
}
interface QueueTiming extends Timing {
    readonly component: 'rtc-signaling-queue';
    readonly operation: typeof RTC_SIGNALING_STAGES.queue[number];
    readonly details: MessageKey & {
        readonly publisherId: string;
        readonly queueAgeMs: number;
        readonly expiresAtMs: number;
    };
}
interface RelayTiming extends Timing {
    readonly component: 'rtc-signaling-relay';
    readonly operation: typeof RTC_SIGNALING_STAGES.relay[number];
    readonly sessionId: string;
    readonly details: MessageKey & { readonly recipientCount: number; readonly sentCount: number; };
}
interface ReceiverTiming extends Timing {
    readonly component: 'rtc-signaling-receiver';
    readonly operation: typeof RTC_SIGNALING_STAGES.receiver[number];
    readonly sessionId: string;
    readonly details: MessageKey & {
        readonly receiverId: string;
        readonly publisherId: string;
        readonly sentCount: number;
        readonly socketGenerationStartedAtEpochMs?: number;
    };
}

export const API_TIMING_IDENTITY = /^[A-Za-z0-9_.:%|/@-]{1,512}$/;
function isIdentity(value: ApiJsonValue): value is string {
    return typeof value === 'string' && API_TIMING_IDENTITY.test(value);
}
function isTime(value: ApiJsonValue): value is number {
    return isFiniteNumber(value) && value >= 0;
}

/** Replica work spans messages and has no single trace id. Never retain worker or effect keys. */
export function decodeVolatileDrain(row: ApiJsonObject) {
    const { type, component, operation, status, durationMs, atEpochMs, details } = row;
    if (
        component !== 'ws-volatile-worker' || type !== 'rallar.timing' || operation !== 'effect-drain' ||
        status !== 'ok' || !isTime(atEpochMs) || !isTime(durationMs) || !isApiJsonObject(details)
    ) {
        return undefined;
    }
    const {
        publisherId,
        claimedCount,
        completedCount,
        rescheduledCount,
        rejectedCount,
        deferredCount,
        signalDispatches,
        otherDispatches,
        selectionDurationMs,
        claimDurationMs,
        runDurationMs,
        releaseDurationMs,
        queueWaitMs
    } = details;
    if (
        !isIdentity(publisherId) || !isNonnegativeInteger(claimedCount) || !isNonnegativeInteger(completedCount) ||
        !isNonnegativeInteger(rescheduledCount) || !isNonnegativeInteger(rejectedCount) ||
        !isNonnegativeInteger(deferredCount) ||
        !isNonnegativeInteger(signalDispatches) || !isNonnegativeInteger(otherDispatches) ||
        signalDispatches + otherDispatches > claimedCount || !isTime(selectionDurationMs) || !isTime(claimDurationMs) ||
        !isTime(runDurationMs) || !isTime(releaseDurationMs) || !isTime(queueWaitMs)
    ) {
        return undefined;
    }
    return {
        type,
        component,
        operation,
        status,
        durationMs,
        atEpochMs,
        details: {
            publisherId,
            claimedCount,
            completedCount,
            rescheduledCount,
            rejectedCount,
            deferredCount,
            signalDispatches,
            otherDispatches,
            selectionDurationMs,
            claimDurationMs,
            runDurationMs,
            releaseDurationMs,
            queueWaitMs
        }
    } as const;
}

/** Rebuild from closed scalar fields. Never forward candidate, SDP, route or exception payloads. */
export function decodeRtcTiming(row: ApiJsonObject): QueueTiming | RelayTiming | ReceiverTiming | undefined {
    const { component, operation, sessionId, traceId, atEpochMs, durationMs, status, details, type } = row;
    if (
        type !== 'rallar.timing' || !isIdentity(traceId) || !isTime(atEpochMs) || !isTime(durationMs) ||
        !isOneOf(status, ['ok', 'error'] as const) || !isApiJsonObject(details)
    ) {
        return undefined;
    }
    const { senderId, msgId, publisherId, sentCount } = details;
    if (!isIdentity(senderId) || !isIdentity(msgId)) {
        return undefined;
    }
    const common: Timing = { type, traceId, atEpochMs, durationMs, status };
    if (component === 'rtc-signaling-queue') {
        const { queueAgeMs, expiresAtMs } = details;
        if (
            !isOneOf(operation, RTC_SIGNALING_STAGES.queue) || !isIdentity(publisherId) || !isTime(queueAgeMs) ||
            !isTime(expiresAtMs)
        ) {
            return undefined;
        }
        return { ...common, component, operation, details: { senderId, msgId, publisherId, queueAgeMs, expiresAtMs } };
    }
    if (!isIdentity(sessionId) || (sentCount !== 0 && sentCount !== 1)) {
        return undefined;
    }
    if (component === 'rtc-signaling-receiver') {
        const { receiverId, socketGenerationStartedAtEpochMs } = details;
        if (
            !isOneOf(operation, RTC_SIGNALING_STAGES.receiver) || !isIdentity(publisherId) || !isIdentity(receiverId) ||
            (operation === 'local-send') !== (sentCount === 1) ||
            (operation === 'send-failed') !== (status === 'error') ||
            (socketGenerationStartedAtEpochMs !== undefined && !isTime(socketGenerationStartedAtEpochMs))
        ) {
            return undefined;
        }
        return {
            ...common,
            component,
            operation,
            sessionId,
            details: {
                senderId,
                msgId,
                publisherId,
                receiverId,
                sentCount,
                ...(socketGenerationStartedAtEpochMs === undefined ? {} : { socketGenerationStartedAtEpochMs })
            }
        };
    }
    const { recipientCount } = details;
    // A stale local socket can receive the signal before a cluster publication.
    if (
        component !== 'rtc-signaling-relay' || !isOneOf(operation, RTC_SIGNALING_STAGES.relay) ||
        (recipientCount !== 0 && recipientCount !== 1) || sentCount > recipientCount ||
        (operation === 'local-send' && sentCount !== 1) || (operation === 'undelivered' && sentCount !== 0) ||
        (operation === 'expired-before-dispatch' && recipientCount !== 0) ||
        (status === 'error' && operation !== 'cluster-notice')
    ) {
        return undefined;
    }
    return { ...common, component, operation, sessionId, details: { senderId, msgId, recipientCount, sentCount } };
}
