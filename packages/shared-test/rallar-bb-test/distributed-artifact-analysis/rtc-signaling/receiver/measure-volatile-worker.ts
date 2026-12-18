import { AppTopics } from '../../../../../shared/api/api-config.ts';
import { isApiJsonObject, type ApiJsonObject } from '../../../../../shared/api/api-json-value.ts';
import { isNonnegativeNumber } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isNonEmptyText, isOneOf } from '../../artifact-json-value-guards.ts';
import { unique } from '../rtc-answer-timing.ts';

export interface VolatileSample {
    readonly at: number;
    readonly data: ApiJsonObject;
}

export function measureWorker(
    samples: readonly VolatileSample[],
    effectId: string | null,
    window: { at: number; until: number; }
) {
    const same = samples.filter((row) => effectId && row.at >= window.at && row.data.effectId === effectId);
    const decisions = same.filter((row) => row.data.kind === 'dispatch-decision');
    const settlements = same.filter((row) =>
        row.data.kind === 'claim-settled' && row.data.payloadKind === 'dispatch-local'
    );
    const decision = unique(decisions);
    const settlement = unique(settlements);
    const drains = samples.filter((row) => row.at >= window.at && row.data.kind === 'effect-drain');
    const claimedDrains =
        drains.filter(({ data }) =>
            effectId && Array.isArray(data.claimedEffectIds) && data.claimedEffectIds.includes(effectId)
        ).length;
    const disposition = decision?.data.disposition;
    const groupClaims = samples.filter(({ at, data }) =>
        at > window.at && at <= window.until && data.kind === 'claim-settled' &&
        data.payloadKind === 'dispatch-local' && isGroupState(samples, data)
    );
    return {
        claimObserved: decisions.length > 0 || settlements.length > 0 || claimedDrains > 0,
        decisionAtEpochMs: decision?.at ?? null,
        disposition: isOneOf(disposition, [
                'expired',
                'shutdown',
                'plan-retry',
                'plan-dropped',
                'local-disabled',
                'ordering-completed',
                'ordering-retry',
                'consumer-unavailable',
                'port-returned',
                'port-retry',
                'port-threw'
            ])
            ? disposition
            : null,
        settledAtEpochMs: settlement?.at ?? null,
        queueWaitMs: isNonnegativeNumber(settlement?.data.queueWaitMs) ? settlement.data.queueWaitMs : null,
        claimedDrains,
        deferredDrains: drains.filter(({ data }) =>
            effectId && Array.isArray(data.deferred) &&
            data.deferred.some((row) => isApiJsonObject(row) && row.effectId === effectId)
        ).length,
        groupStateClaims: groupClaims.length,
        groupStateClaimMs: groupClaims.reduce(
            (sum, { data }) => sum + (isNonnegativeNumber(data.durationMs) ? data.durationMs : 0),
            0
        )
    };
}

// Claim settlements omit message type. Join only a single decision for the same worker attempt.
function isGroupState(samples: readonly VolatileSample[], claim: ApiJsonObject): boolean {
    if (!isNonEmptyText(claim.workerId) || !isNonEmptyText(claim.effectId) || !isNonnegativeNumber(claim.attempts)) {
        return false;
    }
    const decision = unique(
        samples.filter(({ data }) =>
            data.kind === 'dispatch-decision' && data.workerId === claim.workerId && data.effectId === claim.effectId &&
            data.attempts === claim.attempts
        )
    );
    return decision?.data.typeId === AppTopics.groupStateEvent;
}
