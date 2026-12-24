import { isApiJsonObject, type ApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import {
    TOPOLOGY_RESHAPE_REASONS,
    type TopologyPlanChange,
    type TopologyReshapeReason
} from '../../../../shared/api/topology-plan/topology-plan-change.ts';
import {
    isNonnegativeInteger,
    isNonnegativeNumber
} from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isOneOf } from '../artifact-json-value-guards.ts';
import { isApiTimingIdentity } from './decode-rtc-timing.ts';

const WORK_KINDS = ['group-revision', 'rtt-refresh', 'reshape-due', 'dead-link-report'] as const;
const DECISIONS = [
    'accepted',
    'skipped-fingerprint',
    'skipped-unchanged',
    'skipped-frozen',
    'held-young-layout',
    'skipped-reshape-settled'
] as const;
const OUTCOMES = ['write', 'superseded', 'publish-superseded'] as const;
const REASONS = [
    'layout-younger-than-minimum-age',
    'layout-at-minimum-age',
    'topology-inputs-changed',
    'presence-advanced',
    'no-active-layout'
] as const;
const PLAN_CHANGES: readonly TopologyPlanChange['kind'][] = ['attach', 'repair', 'reshape'];

export interface RtcTopologyWorkDetails {
    readonly workKind: typeof WORK_KINDS[number];
    readonly decision: typeof DECISIONS[number];
    readonly outcome?: typeof OUTCOMES[number];
    readonly reason?: typeof REASONS[number];
    readonly layoutAgeMs?: number;
    readonly planChange?: TopologyPlanChange['kind'];
    readonly reshapeReason?: TopologyReshapeReason;
    readonly groupRevision: number;
    readonly presenceRevision: number;
    readonly overlayVersion?: number;
}

export interface RtcTopologyWorkTiming extends ApiJsonObject {
    readonly type: 'rallar.timing';
    readonly component: 'rtc-topology-work';
    readonly operation: 'recompute';
    readonly status: 'ok';
    readonly traceId: string;
    readonly applicationId: string;
    readonly workspaceId: string;
    readonly groupId: string;
    readonly atEpochMs: number;
    readonly durationMs: number;
    readonly details: RtcTopologyWorkDetails & ApiJsonObject;
}

export function decodeRtcTopologyWork(row: ApiJsonObject): RtcTopologyWorkTiming | undefined {
    const { type, component, operation, status, traceId, applicationId, workspaceId, groupId, atEpochMs, durationMs } =
        row;
    if (
        type !== 'rallar.timing' || component !== 'rtc-topology-work' || operation !== 'recompute' || status !== 'ok' ||
        !isApiTimingIdentity(traceId) || !isApiTimingIdentity(applicationId) || !isApiTimingIdentity(workspaceId) ||
        !isApiTimingIdentity(groupId) ||
        !isNonnegativeInteger(atEpochMs) || !isNonnegativeNumber(durationMs) || !isApiJsonObject(row.details)
    ) {
        return undefined;
    }
    const details = decodeDecision(row.details);
    return details
        ? {
            type,
            component,
            operation,
            status,
            traceId,
            applicationId,
            workspaceId,
            groupId,
            atEpochMs,
            durationMs,
            details
        }
        : undefined;
}

function decodeDecision(data: ApiJsonObject): RtcTopologyWorkTiming['details'] | undefined {
    const {
        workKind,
        decision,
        groupRevision,
        presenceRevision,
        outcome,
        reason,
        layoutAgeMs,
        overlayVersion,
        planChange,
        reshapeReason
    } = data;
    if (
        !isOneOf(workKind, WORK_KINDS) || !isOneOf(decision, DECISIONS) || !isNonnegativeInteger(groupRevision) ||
        !isNonnegativeInteger(presenceRevision) ||
        (outcome !== undefined && !isOneOf(outcome, OUTCOMES)) || (reason !== undefined && !isOneOf(reason, REASONS)) ||
        (overlayVersion !== undefined && !isNonnegativeInteger(overlayVersion)) ||
        (layoutAgeMs !== undefined && !Number.isSafeInteger(layoutAgeMs)) ||
        (planChange !== undefined && !isOneOf(planChange, PLAN_CHANGES)) ||
        (reshapeReason !== undefined && !isOneOf(reshapeReason, TOPOLOGY_RESHAPE_REASONS))
    ) {
        return undefined;
    }
    const judgedRtt = workKind === 'rtt-refresh' && (decision === 'accepted' || decision === 'held-young-layout');
    // Clock skew can give a young layout a negative age, but it cannot meet a nonnegative minimum.
    if (
        (decision === 'accepted') !== (outcome !== undefined) ||
        ((outcome === 'write' || outcome === 'publish-superseded') && overlayVersion === undefined) ||
        (decision !== 'accepted' && planChange !== undefined) ||
        judgedRtt !== (reason !== undefined) ||
        (reason === 'layout-at-minimum-age' && typeof layoutAgeMs === 'number' && layoutAgeMs < 0) ||
        (decision === 'held-young-layout') !== (reason === 'layout-younger-than-minimum-age') ||
        (planChange === 'reshape') !== (reshapeReason !== undefined) ||
        (reason !== undefined && reason !== 'no-active-layout') !== (layoutAgeMs !== undefined)
    ) {
        return undefined;
    }
    return {
        workKind,
        decision,
        groupRevision,
        presenceRevision,
        ...(outcome === undefined ? {} : { outcome }),
        ...(reason === undefined ? {} : { reason }),
        ...(typeof layoutAgeMs === 'number' ? { layoutAgeMs } : {}),
        ...(overlayVersion === undefined ? {} : { overlayVersion }),
        ...(planChange === undefined ? {} : { planChange }),
        ...(reshapeReason === undefined ? {} : { reshapeReason })
    };
}
