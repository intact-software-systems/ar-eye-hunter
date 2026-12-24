import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import {
    readGroupCausalRevision,
    readGroupCreatedAtEpochMs,
    readGroupCreatedByPrincipalId,
    readGroupDisplayName,
    readGroupMemberSessionIds
} from '@shared/api/group-client-views.ts';
import { toCanonicalGroupRef, type GroupRef, type GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot, RallarRtcTopologyKind } from '@shared/api/overlay-topology.ts';
import type { HeldTopologyReshapeReason } from '@shared/api/topology-plan/topology-reshape-gate.ts';

import { compareRtcTopologyIdentifiers } from '../persistence/rtc-topology-identifiers.ts';
import { rtcTopologySemanticEqual } from '../persistence/rtc-topology-semantic-equal.ts';
import type { RallarRtcTopologyUpdateResult } from '../runtime/rallar-rtc-topology-service.ts';
import { isCredibleLayoutTime } from './dead-link/is-credible-layout-time.ts';
import type { RtcTopologyPlanDerivation } from './plan-record/rtc-topology-plan-derivation.ts';

export function planRallarRtcTopologySnapshot(
    input: Readonly<{
        group: GroupSnapshot;
        previous?: RallarOverlayTopologySnapshot;
        topology: RallarRtcTopologyKind;
        nextHopsBySessionId: Readonly<Record<string, readonly string[]>>;
        derivation: RtcTopologyPlanDerivation;
        heldReshapeReasons: readonly HeldTopologyReshapeReason[];
        degreeLimit: number;
        nowEpochMs: number;
    }>
): RallarRtcTopologyUpdateResult {
    const activeSessionIds = [...readGroupMemberSessionIds(input.group)].sort(
        compareRtcTopologyIdentifiers
    );
    const name = readGroupDisplayName(input.group);
    const changed = input.previous === undefined ||
        input.previous.state !== 'active' ||
        input.previous.topology !== input.topology ||
        input.previous.name !== name ||
        input.previous.degreeLimit !== input.degreeLimit ||
        !isSameNextHopMap(input.previous.nextHopsBySessionId, input.nextHopsBySessionId);
    const candidate: RallarOverlayTopologySnapshot = {
        sourceGroupStateCausalRevision: readGroupCausalRevision(input.group),
        state: 'active',
        overlayId: toScopedOverlayId(input.group.group),
        groupRef: toCanonicalGroupRef(input.group.group),
        name,
        topology: input.topology,
        activeSessionIds,
        nextHopsBySessionId: input.nextHopsBySessionId,
        degreeLimit: input.degreeLimit,
        version: changed ? (input.previous?.version ?? 0) + 1 : input.previous.version,
        createdByClientId: readGroupCreatedByPrincipalId(input.group),
        createdAtEpochMs: input.previous?.createdAtEpochMs ?? readGroupCreatedAtEpochMs(input.group),
        updatedAtEpochMs: changed
            ? computeLayoutTime(input.previous?.updatedAtEpochMs ?? 0, input.nowEpochMs)
            : input.previous.updatedAtEpochMs
    };
    const snapshot = input.previous && rtcTopologySemanticEqual(candidate, input.previous)
        ? input.previous
        : candidate;
    return {
        snapshot,
        changed,
        previous: input.previous ?? null,
        derivation: input.derivation,
        heldReshapeReasons: input.heldReshapeReasons
    };
}

/** Not before the replaced layout's time, so a dead-link report that ended for one plan stays ended for the next. */
function computeLayoutTime(replacedAtEpochMs: number, nowEpochMs: number): number {
    return isCredibleLayoutTime(replacedAtEpochMs, nowEpochMs) ? Math.max(nowEpochMs, replacedAtEpochMs) : nowEpochMs;
}

function isSameNextHopMap(
    left: Readonly<Record<string, readonly string[]>>,
    right: Readonly<Record<string, readonly string[]>>
): boolean {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    if (leftKeys.length !== rightKeys.length) {
        return false;
    }

    for (let i = 0; i < leftKeys.length; i++) {
        const key = leftKeys[i];
        if (key !== rightKeys[i]) {
            return false;
        }

        if (!sameStringArray(left[key], right[key])) {
            return false;
        }
    }

    return true;
}

function sameStringArray(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((value, index) => value === right[index]);
}
