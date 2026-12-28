import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../../shared/api/api-json-value.ts';
import {
    RTC_SIGNALING_STAGES,
    type RtcSignalingQueryDetails
} from '../../../../shared/webrtc/rtc-signaling-diagnostics.ts';
import {
    isNonnegativeInteger,
    isNonnegativeNumber
} from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isOneOf } from '../artifact-json-value-guards.ts';

export type RtcTiming = QueueTiming | DispatchTiming | RelayTiming | ReceiverTiming;

export interface RtcDispatchPhases {
    readonly ordinal: number;
    readonly startedAtEpochMs: number;
    readonly returnedAtEpochMs: number;
    readonly requestedMs: number;
    readonly heldMs: number;
}

/** The relay's own query figures leave out the queries of its room read, which has its own. */
export interface RtcRelayPhases extends Partial<RtcSignalingQueryDetails> {
    readonly socketSendMs?: number;
    readonly publicationMs?: number;
    readonly roomReadQueryCount?: number;
    /** The time from asking to completion that the room read's queries took together. */
    readonly roomReadMs?: number;
}

export interface VolatileDrain extends ApiJsonObject {
    readonly type: 'rallar.timing';
    readonly component: 'ws-volatile-worker';
    readonly operation: 'effect-drain';
    readonly status: 'ok';
    readonly durationMs: number;
    readonly atEpochMs: number;
    readonly details: {
        readonly publisherId: string;
        readonly claimedCount: number;
        readonly completedCount: number;
        readonly rescheduledCount: number;
        readonly rejectedCount: number;
        readonly deferredCount: number;
        readonly signalDispatches: number;
        readonly otherDispatches: number;
        readonly selectionDurationMs: number;
        readonly claimDurationMs: number;
        readonly runDurationMs: number;
        readonly releaseDurationMs: number;
        readonly queueWaitMs: number;
    };
}

export const API_TIMING_IDENTITY = /^[A-Za-z0-9_.:%|/@-]{1,512}$/;

interface EventLoopLagSample extends ApiJsonObject {
    readonly type: 'rallar.timing';
    readonly component: 'runtime';
    readonly operation: 'event-loop-lag';
    readonly status: 'ok';
    readonly durationMs: number;
    readonly atEpochMs: number;
    readonly details: {
        readonly sampleCount: number;
        readonly maxLagMs: number;
        readonly p50LagMs: number;
    };
}

interface TimingOperation {
    readonly operation: ApiJsonValue;
    readonly details: ApiJsonObject;
}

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
interface DispatchTiming extends Timing {
    readonly component: 'rtc-signaling-dispatch';
    readonly operation: 'deliver';
    readonly details: MessageKey & RtcDispatchPhases;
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
    readonly details: MessageKey & RtcRelayPhases & { readonly recipientCount: number; readonly sentCount: number; };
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

export function isApiTimingIdentity(value: ApiJsonValue): value is string {
    return typeof value === 'string' && API_TIMING_IDENTITY.test(value);
}

/** A process-wide sampling window carries no per-message identity. */
export function decodeEventLoopLagSample(row: ApiJsonObject): EventLoopLagSample | undefined {
    const { type, component, operation, status, durationMs, atEpochMs, details } = row;
    if (
        component !== 'runtime' || type !== 'rallar.timing' || operation !== 'event-loop-lag' ||
        status !== 'ok' || !isNonnegativeNumber(atEpochMs) || !isNonnegativeNumber(durationMs) ||
        !isApiJsonObject(details)
    ) {
        return undefined;
    }
    const { sampleCount, maxLagMs, p50LagMs } = details;
    if (
        !isNonnegativeInteger(sampleCount) || sampleCount === 0 || !isNonnegativeNumber(maxLagMs) ||
        !isNonnegativeNumber(p50LagMs) || p50LagMs > maxLagMs
    ) {
        return undefined;
    }
    return { type, component, operation, status, durationMs, atEpochMs, details: { sampleCount, maxLagMs, p50LagMs } };
}

/** Replica work spans messages and has no single trace id. Never retain worker or effect keys. */
export function decodeVolatileDrain(row: ApiJsonObject): VolatileDrain | undefined {
    const { type, component, operation, status, durationMs, atEpochMs, details } = row;
    if (
        component !== 'ws-volatile-worker' || type !== 'rallar.timing' || operation !== 'effect-drain' ||
        status !== 'ok' || !isNonnegativeNumber(atEpochMs) || !isNonnegativeNumber(durationMs) ||
        !isApiJsonObject(details)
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
        !isApiTimingIdentity(publisherId) || !isNonnegativeInteger(claimedCount) ||
        !isNonnegativeInteger(completedCount) ||
        !isNonnegativeInteger(rescheduledCount) || !isNonnegativeInteger(rejectedCount) ||
        !isNonnegativeInteger(deferredCount) ||
        !isNonnegativeInteger(signalDispatches) || !isNonnegativeInteger(otherDispatches) ||
        signalDispatches + otherDispatches > claimedCount || !isNonnegativeNumber(selectionDurationMs) ||
        !isNonnegativeNumber(claimDurationMs) ||
        !isNonnegativeNumber(runDurationMs) || !isNonnegativeNumber(releaseDurationMs) ||
        !isNonnegativeNumber(queueWaitMs)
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
    };
}

/** Rebuild from closed scalar fields. Never forward candidate, SDP, route or exception payloads. */
export function decodeRtcTiming(row: ApiJsonObject): RtcTiming | undefined {
    const { component, operation, sessionId, traceId, atEpochMs, durationMs, status, details, type } = row;
    if (
        type !== 'rallar.timing' || !isApiTimingIdentity(traceId) || !isNonnegativeNumber(atEpochMs) ||
        !isNonnegativeNumber(durationMs) ||
        !isOneOf(status, ['ok', 'error'] as const) || !isApiJsonObject(details)
    ) {
        return undefined;
    }
    const { senderId, msgId, sentCount } = details;
    if (!isApiTimingIdentity(senderId) || !isApiTimingIdentity(msgId)) {
        return undefined;
    }
    const common: Timing = { type, traceId, atEpochMs, durationMs, status };
    switch (component) {
        case 'rtc-signaling-queue':
            return decodeQueueTiming(common, { senderId, msgId }, { operation, details });
        case 'rtc-signaling-dispatch':
            return decodeDispatchTiming(common, { senderId, msgId }, { operation, details });
    }
    if (!isApiTimingIdentity(sessionId) || (sentCount !== 0 && sentCount !== 1)) {
        return undefined;
    }
    return decodeRecipientTiming({ ...common, sessionId }, { senderId, msgId, sentCount }, {
        component,
        operation,
        details
    });
}

function decodeQueueTiming(
    common: Timing,
    key: MessageKey,
    { operation, details }: TimingOperation
): QueueTiming | undefined {
    const { publisherId, queueAgeMs, expiresAtMs } = details;
    if (
        !isOneOf(operation, RTC_SIGNALING_STAGES.queue) || !isApiTimingIdentity(publisherId) ||
        !isNonnegativeNumber(queueAgeMs) ||
        !isNonnegativeNumber(expiresAtMs)
    ) {
        return undefined;
    }
    return {
        ...common,
        component: 'rtc-signaling-queue',
        operation,
        details: { ...key, publisherId, queueAgeMs, expiresAtMs }
    };
}

function decodeDispatchTiming(
    common: Timing,
    key: MessageKey,
    { operation, details }: TimingOperation
): DispatchTiming | undefined {
    const { ordinal, startedAtEpochMs, returnedAtEpochMs, requestedMs, heldMs } = details;
    if (
        operation !== 'deliver' || !isNonnegativeInteger(ordinal) || ordinal === 0 ||
        !isNonnegativeNumber(startedAtEpochMs) ||
        !isNonnegativeNumber(returnedAtEpochMs) || startedAtEpochMs > returnedAtEpochMs ||
        returnedAtEpochMs > common.atEpochMs || !isNonnegativeNumber(requestedMs) || !isNonnegativeNumber(heldMs) ||
        heldMs > common.durationMs
    ) {
        return undefined;
    }
    return {
        ...common,
        component: 'rtc-signaling-dispatch',
        operation,
        details: { ...key, ordinal, startedAtEpochMs, returnedAtEpochMs, requestedMs, heldMs }
    };
}

function decodeRecipientTiming(
    recipient: Timing & Pick<RelayTiming, 'sessionId'>,
    delivery: MessageKey & { readonly sentCount: number; },
    row: TimingOperation & { readonly component: ApiJsonValue; }
): RelayTiming | ReceiverTiming | undefined {
    const { component, operation, details } = row;
    const { sentCount } = delivery;
    const { status } = recipient;
    const { publisherId } = details;
    if (component === 'rtc-signaling-relay' && isOneOf(operation, RTC_SIGNALING_STAGES.relay)) {
        return decodeRelayTiming({ ...recipient, component, operation }, delivery, details);
    }
    const { receiverId, socketGenerationStartedAtEpochMs } = details;
    if (
        component !== 'rtc-signaling-receiver' || !isOneOf(operation, RTC_SIGNALING_STAGES.receiver) ||
        !isApiTimingIdentity(publisherId) || !isApiTimingIdentity(receiverId) ||
        (operation === 'local-send') !== (sentCount === 1) ||
        (operation === 'send-failed') !== (status === 'error') ||
        (socketGenerationStartedAtEpochMs !== undefined && !isNonnegativeNumber(socketGenerationStartedAtEpochMs))
    ) {
        return undefined;
    }
    return {
        ...recipient,
        component,
        operation,
        details: {
            ...delivery,
            publisherId,
            receiverId,
            ...(socketGenerationStartedAtEpochMs === undefined ? {} : { socketGenerationStartedAtEpochMs })
        }
    };
}

function decodeRelayTiming(
    relay: Timing & Pick<RelayTiming, 'sessionId' | 'component' | 'operation'>,
    delivery: MessageKey & { readonly sentCount: number; },
    details: ApiJsonObject
): RelayTiming | undefined {
    const { operation, status } = relay;
    const { sentCount } = delivery;
    const { recipientCount, socketSendMs, publicationMs } = details;
    const queries = decodeRelayQueries(details);
    const roomRead = decodeRoomReadQueries(details);
    // A local send returns once its socket took the signal: it has no failure of its own.
    if (
        !queries || !roomRead || (recipientCount !== 0 && recipientCount !== 1) || sentCount > recipientCount ||
        (operation === 'local-send' && (sentCount !== 1 || status === 'error')) ||
        (operation === 'undelivered' && sentCount !== 0) ||
        (operation === 'expired-before-dispatch' &&
            (recipientCount !== 0 || status === 'error' || socketSendMs !== undefined ||
                queries.queryCount !== undefined || roomRead.roomReadQueryCount !== undefined)) ||
        (socketSendMs !== undefined && !isNonnegativeNumber(socketSendMs)) ||
        (publicationMs !== undefined && (operation !== 'cluster-notice' || !isNonnegativeNumber(publicationMs))) ||
        (status === 'error' && operation === 'undelivered' && socketSendMs === undefined)
    ) {
        return undefined;
    }
    return {
        ...relay,
        details: {
            ...delivery,
            ...queries,
            ...roomRead,
            recipientCount,
            ...(socketSendMs === undefined ? {} : { socketSendMs }),
            ...(publicationMs === undefined ? {} : { publicationMs })
        }
    };
}

function decodeRelayQueries(details: ApiJsonObject): Partial<RtcSignalingQueryDetails> | undefined {
    const { queryCount, queryPreSendMs, queryResponseMs, queryCompletionMs } = details;
    if (
        queryCount === undefined && queryPreSendMs === undefined && queryResponseMs === undefined &&
        queryCompletionMs === undefined
    ) {
        return {};
    }
    if (
        !isNonnegativeInteger(queryCount) || queryCount === 0 ||
        !isNonnegativeNumber(queryPreSendMs) || !isNonnegativeNumber(queryResponseMs) ||
        !isNonnegativeNumber(queryCompletionMs)
    ) {
        return undefined;
    }
    return { queryCount, queryPreSendMs, queryResponseMs, queryCompletionMs };
}

function decodeRoomReadQueries(
    { roomReadQueryCount, roomReadMs }: ApiJsonObject
): Pick<RtcRelayPhases, 'roomReadQueryCount' | 'roomReadMs'> | undefined {
    if (roomReadQueryCount === undefined && roomReadMs === undefined) {
        return {};
    }
    return isNonnegativeInteger(roomReadQueryCount) && roomReadQueryCount > 0 && isNonnegativeNumber(roomReadMs)
        ? { roomReadQueryCount, roomReadMs }
        : undefined;
}
