import { decodeGroupLayoutLabel } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/decode-group-layout-label.ts';
import {
    decodeEventLoopLagSample,
    decodeRtcTiming,
    decodeVolatileDrain
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/decode-rtc-timing.ts';
import { decodeRtcTopologyWork } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/decode-rtc-topology-work.ts';
import { decodeALTraceId } from '../../../packages/shared/al-contracts/trace/al-trace-id.ts';
import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../packages/shared/api/api-json-value.ts';

import {
    API_TIMING_DEQUEUE_LANES,
    decodeSafeApiDequeuePassDetails
} from './decode-safe-api-dequeue-pass-details.ts';
import { decodeSafeApiTransactionDetails } from './decode-safe-api-transaction-details.ts';
import {
    isAllowedApiTimingString,
    isNonNegativeApiTimingNumber,
    isSafeApiTimingIdentity,
    toSafeApiWsReceiptObservation
} from './to-safe-api-ws-receipt-observation.ts';

interface ApiTimingEnvelope extends ApiJsonObject {
    readonly type: 'rallar.timing';
    readonly component: string;
    readonly operation: string;
    readonly status: 'ok' | 'error';
    readonly durationMs: number;
    readonly atEpochMs: number;
}

const IDENTITY_FIELDS = [
    'serviceId',
    'requestId',
    'traceId',
    'applicationId',
    'workspaceId',
    'groupId',
    'principalId',
    'sessionId'
];
const DETAIL_IDENTITIES = ['clientId', 'type', 'topicId', 'contextId', 'resourceId', 'senderId'];
const LOGIN_PHASES = [
    'ingressMs',
    'lookupMs',
    'admissionMs',
    'verificationMs',
    'sessionIssueMs',
    'responseMs',
    'otherMs'
];
const DETAIL_NUMBERS = [
    'attempt',
    'attempts',
    'maxAttempts',
    'reservationAttempt',
    'queueAgeMs',
    'dueAgeMs',
    'nextAttempt',
    'delayMsecs',
    'elapsedMsecs',
    'waitMaxElapsedMsecs'
];
/** Each detail kept only as one of its closed values. */
const DETAIL_CLOSED_STRINGS: Readonly<Record<string, readonly string[]>> = {
    queueObservation: [
        'missing',
        'NEW',
        'RESERVED',
        'RETRY',
        'COMPLETED',
        'FAILED',
        'NON_RETRYABLE',
        'other-status',
        'read-failure'
    ],
    selectedLane: API_TIMING_DEQUEUE_LANES,
    resultStatus: ['NEW', 'RETRY', 'RESERVED', 'COMPLETED', 'FAILED', 'ABORTED', 'NON_RETRYABLE'],
    classification: ['accepted', 'not-ready', 'retryable', 'non-retryable'],
    trigger: ['first', 'completion', 'tick', 'delay', 'closed'],
    readRow: ['result', 'status']
};
const COMPONENTS = [
    'auth',
    'http',
    'app-inbox',
    'app-inbox-phase',
    'app-inbox-handler',
    'group-state-service',
    'ws-receipt',
    'group-topology-publication'
];
const PROMOTION_OUTCOMES = [
    'promoted',
    'promoted-newer',
    'already-applied',
    'replay',
    'idempotency-conflict',
    'rejected'
];

export function toSafeApiTimingRecord(
    line: string
): ApiTimingEnvelope | undefined {
    let record: unknown;
    try {
        record = JSON.parse(line);
    }
    catch {
        return undefined;
    }
    if (!isApiJsonObject(record)) {
        return undefined;
    }
    if (record.component === 'ws-volatile-worker') {
        return decodeVolatileDrain(record);
    }
    if (typeof record.component === 'string' && record.component.startsWith('rtc-signaling-')) {
        return decodeRtcTiming(record);
    }
    if (record.component === 'rtc-topology-work') {
        return decodeRtcTopologyWork(record);
    }
    if (record.component === 'runtime') {
        return decodeEventLoopLagSample(record);
    }
    if (!isApiTimingEnvelope(record)) {
        return undefined;
    }
    if (record.component === 'group-topology-publication') {
        return toSafeTopologyPromotionRecord(record);
    }
    if (record.component === 'auth' && record.operation !== 'login') {
        return undefined;
    }
    const wsReceipt = record.component === 'ws-receipt' ? toSafeApiWsReceiptObservation(record.wsReceipt) : undefined;
    if (record.component === 'ws-receipt' && (wsReceipt === undefined || record.operation !== wsReceipt.kind)) {
        return undefined;
    }
    return {
        type: 'rallar.timing',
        component: record.component,
        operation: record.operation,
        status: record.status,
        durationMs: record.durationMs,
        atEpochMs: record.atEpochMs,
        ...toSafeTimingContext(record),
        ...(wsReceipt === undefined ? {} : { wsReceipt })
    };
}

function isApiTimingEnvelope(record: ApiJsonObject): record is ApiTimingEnvelope {
    return record.type === 'rallar.timing' && isAllowedApiTimingString(record.component, COMPONENTS) &&
        isSafeApiTimingIdentity(record.operation) && isAllowedApiTimingString(record.status, ['ok', 'error']) &&
        isNonNegativeApiTimingNumber(record.durationMs) && isNonNegativeApiTimingNumber(record.atEpochMs);
}

function toSafeTopologyPromotionRecord(record: ApiTimingEnvelope): ApiTimingEnvelope | undefined {
    if (
        record.operation !== 'promote' || record.status !== 'ok' ||
        !isSafeApiTimingIdentity(record.applicationId) ||
        !isSafeApiTimingIdentity(record.workspaceId) ||
        !isSafeApiTimingIdentity(record.groupId) ||
        !isApiJsonObject(record.details) ||
        !isAllowedApiTimingString(record.details.outcome, PROMOTION_OUTCOMES) ||
        decodeGroupLayoutLabel(record.details.expected) === undefined ||
        decodeGroupLayoutLabel(record.details.planned) === undefined ||
        ((record.details.outcome === 'promoted' || record.details.outcome === 'promoted-newer') &&
            record.details.planned === 'none')
    ) {
        return undefined;
    }

    return {
        type: 'rallar.timing',
        component: 'group-topology-publication',
        operation: 'promote',
        status: 'ok',
        durationMs: record.durationMs,
        atEpochMs: record.atEpochMs,
        ...(isSafeApiTimingIdentity(record.serviceId) ? { serviceId: record.serviceId } : {}),
        ...(isSafeApiTimingIdentity(record.traceId) ? { traceId: record.traceId } : {}),
        applicationId: record.applicationId,
        workspaceId: record.workspaceId,
        groupId: record.groupId,
        details: {
            expected: record.details.expected,
            planned: record.details.planned,
            outcome: record.details.outcome
        }
    };
}

function toLoginTimingContext(record: ApiTimingEnvelope): ApiJsonObject {
    const traceId = decodeALTraceId(record.traceId).right;
    return {
        ...(traceId === undefined ? {} : { traceId }),
        ...(isApiJsonObject(record.details) ? { details: toNumericDetails(record.details, LOGIN_PHASES) } : {})
    };
}

function toSafeTimingContext(record: ApiTimingEnvelope): ApiJsonObject {
    const safe: Record<string, ApiJsonValue> = {};
    if (
        isNonNegativeApiTimingNumber(record.httpStatus) && Number.isInteger(record.httpStatus) &&
        record.httpStatus <= 599
    ) {
        safe.httpStatus = record.httpStatus;
    }
    if (record.component === 'auth') {
        return { ...safe, ...toLoginTimingContext(record) };
    }
    for (const field of IDENTITY_FIELDS) {
        if (isSafeApiTimingIdentity(record[field])) {
            safe[field] = record[field];
        }
    }
    if (isAllowedApiTimingString(record.method, ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'])) {
        safe.method = record.method;
    }
    if (typeof record.path === 'string' && /^\/api\/[A-Za-z0-9_./%:-]{1,512}$/.test(record.path)) {
        safe.path = record.path;
    }
    if (isApiJsonObject(record.details)) {
        const details = toSafeTimingDetails(record.component, record.details);
        safe.details = record.component === 'app-inbox-phase'
            ? {
                ...details,
                ...decodeSafeApiDequeuePassDetails(record.operation, record.details),
                ...decodeSafeApiTransactionDetails(record.operation, record.details)
            }
            : details;
    }
    return safe;
}

function toNumericDetails(details: ApiJsonObject, fields: readonly string[]): Record<string, number> {
    const safe: Record<string, number> = {};
    for (const field of fields) {
        if (isNonNegativeApiTimingNumber(details[field])) {
            safe[field] = details[field];
        }
    }
    return safe;
}

function toSafeTimingDetails(
    component: string,
    details: ApiJsonObject
): Readonly<Record<string, string | number | boolean>> {
    const safe: Record<string, string | number | boolean> = toNumericDetails(details, DETAIL_NUMBERS);
    for (const field of DETAIL_IDENTITIES) {
        if (isSafeApiTimingIdentity(details[field])) {
            safe[field] = details[field];
        }
    }
    for (const [field, allowed] of Object.entries(DETAIL_CLOSED_STRINGS)) {
        if (isAllowedApiTimingString(details[field], allowed)) {
            safe[field] = details[field];
        }
    }
    if (typeof details.exhaustion === 'boolean') {
        safe.exhaustion = details.exhaustion;
    }
    if (component === 'ws-receipt' && isSafeApiTimingIdentity(details.publisherId)) {
        safe.publisherId = details.publisherId;
    }
    return safe;
}
