import type { EffectiveGroupTopologyConfig } from '@shared/api/graph-topology-management-types.ts';
import { readGroupDisplayName, readGroupMemberSessionIds } from '@shared/api/group-client-views.ts';
import { resolveRallarGroupLeaderSessionId } from '@shared/api/group-director.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    computeRuntimeStateConditionalWrite,
    type RuntimeStateConditionalWrite
} from '../../../../runtime-state/compute-runtime-state-conditional-write.ts';
import type { RuntimeStateRepositoryLike } from '../../../../runtime-state/runtime-state-repository.ts';
import { computeSha256CanonicalJson } from '../../../protocol/compute-sha256-canonical-json.ts';
import { decodeJsonWireValue, type JsonWireObject, type JsonWireValue } from '../../../protocol/json-wire-identity.ts';
import { RtcTopologyRepositoryInvariantCorruptionError } from '../../persistence/rtc-topology-errors.ts';
import { compareRtcTopologyIdentifiers } from '../../persistence/rtc-topology-identifiers.ts';
import { toTopologyPlanningGroup } from '../../planning/canonical-topology-planning-input.ts';
import type { RtcDeadLinkReportInForce } from '../../planning/dead-link/rtc-dead-link-report.ts';
import type { GroupTopologyPlanningAuthority } from '../../planning/group-topology-planning-authority.ts';
import type { RtcTopologyKindHysteresisWidths } from '../../runtime/rallar-rtc-topology-service.ts';

export const RTC_TOPOLOGY_INPUT_FINGERPRINTS_NAMESPACE = 'rtc-topology:input-fingerprints';

export interface RtcTopologyInputFingerprintFacts {
    readonly group: GroupSnapshot;
    readonly effectiveConfig: EffectiveGroupTopologyConfig;
    readonly kindHysteresisWidths: RtcTopologyKindHysteresisWidths;
    readonly rttReportingDegreeLimit: number;
    readonly deadLinkReports: readonly RtcDeadLinkReportInForce[];
}

export interface StoredRtcTopologyInputFingerprintRow {
    readonly fingerprint: string;
    readonly revision: number;
}

export function computeAuthorityTopologyInputFingerprint(
    authority: GroupTopologyPlanningAuthority
): string {
    return computeRtcTopologyInputFingerprint({
        group: authority.group,
        effectiveConfig: authority.config.effective,
        kindHysteresisWidths: authority.kindHysteresisWidths,
        rttReportingDegreeLimit: authority.rttReportingDegreeLimit,
        deadLinkReports: authority.deadLinkReports
    });
}

interface StoredRtcTopologyInputFingerprint {
    readonly groupRef: GroupRef;
    readonly fingerprint: string;
}

/** A null revision inserts where the room holds no row; otherwise the row is replaced only at that revision. */
export function computeRtcTopologyInputFingerprintWrite(
    ref: GroupRef,
    fingerprint: string,
    expectedRevision: number | null
): RuntimeStateConditionalWrite {
    if (!/^sha256:[0-9a-f]{64}$/u.test(fingerprint)) {
        throw new TypeError('RTC topology input fingerprint is invalid');
    }
    const stored: StoredRtcTopologyInputFingerprint = {
        groupRef: {
            applicationId: ref.applicationId,
            workspaceId: ref.workspaceId,
            groupId: ref.groupId
        },
        fingerprint
    };
    const row = {
        namespace: RTC_TOPOLOGY_INPUT_FINGERPRINTS_NAMESPACE,
        key: groupStateGroupStorageKey(ref),
        value: JSON.stringify(stored),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    };
    return computeRuntimeStateConditionalWrite(
        expectedRevision === null
            ? { ...row, operation: 'insert' }
            : { ...row, operation: 'update', expectedRevision }
    );
}

/**
 * A leaderless group omits the leader key and a room without dead-link reports omits theirs, so each digest equals the
 * one stored before directors and reports entered it. It hashes the planning group, so a session that starts draining
 * changes the digest as the plan changes.
 */
export function computeRtcTopologyInputFingerprint(
    facts: RtcTopologyInputFingerprintFacts
): string {
    const group = toTopologyPlanningGroup(facts.group);
    const leaderSessionId = resolveRallarGroupLeaderSessionId(group);
    const digest = computeSha256CanonicalJson({
        activeSessionIds: [...readGroupMemberSessionIds(group)].sort(
            compareRtcTopologyIdentifiers
        ),
        displayName: readGroupDisplayName(group),
        ...(leaderSessionId === undefined ? {} : { leaderSessionId }),
        effectiveConfig: {
            topologyKind: facts.effectiveConfig.topologyKind,
            degreeLimit: facts.effectiveConfig.degreeLimit,
            treeMinSize: facts.effectiveConfig.treeMinSize,
            meshMinSize: facts.effectiveConfig.meshMinSize,
            meshParamK: facts.effectiveConfig.meshParamK
        },
        kindHysteresisWidths: {
            meshExitWidth: facts.kindHysteresisWidths.meshExitWidth,
            treeExitWidth: facts.kindHysteresisWidths.treeExitWidth
        },
        rttReportingDegreeLimit: facts.rttReportingDegreeLimit,
        ...(facts.deadLinkReports.length === 0
            ? {}
            : { deadLinkReports: toCanonicalDeadLinkReports(facts.deadLinkReports) })
    });
    return `sha256:${digest}`;
}

/**
 * One order and one key order, whatever the reports were read from. A report omits `answered` and `ended` while they are
 * false, so its digest equals the one stored before they entered it.
 */
function toCanonicalDeadLinkReports(reports: readonly RtcDeadLinkReportInForce[]): readonly JsonWireObject[] {
    return reports
        .toSorted((left, right) =>
            compareRtcTopologyIdentifiers(left.reportedSessionId, right.reportedSessionId) ||
            compareRtcTopologyIdentifiers(left.reporterSessionId, right.reporterSessionId) ||
            left.acceptedAtEpochMs - right.acceptedAtEpochMs
        )
        .map(({ reporterSessionId, reporterPrincipalId, reportedSessionId, acceptedAtEpochMs, answered, ended }) => ({
            reporterSessionId,
            reporterPrincipalId,
            reportedSessionId,
            acceptedAtEpochMs,
            ...(answered ? { answered } : {}),
            ...(ended ? { ended } : {})
        }));
}

export class RtcTopologyInputFingerprintRepository {
    readonly runtimeRepository: RuntimeStateRepositoryLike;

    constructor(runtimeRepository: RuntimeStateRepositoryLike) {
        this.runtimeRepository = runtimeRepository;
    }

    async findFingerprint(ref: GroupRef): Promise<string | null> {
        return (await this.findRow(ref))?.fingerprint ?? null;
    }

    async findRow(ref: GroupRef): Promise<StoredRtcTopologyInputFingerprintRow | null> {
        const storageKey = groupStateGroupStorageKey(ref);
        const entry = await this.runtimeRepository.findEntry(
            RTC_TOPOLOGY_INPUT_FINGERPRINTS_NAMESPACE,
            storageKey
        );
        if (!entry || entry.expireAtTimestamp <= Date.now()) {
            return null;
        }
        try {
            const stored = decodeJsonWireValue(
                JSON.parse(entry.value),
                'Stored RTC topology input fingerprint'
            );
            const { fingerprint } = decodeStoredRtcTopologyInputFingerprint(stored, ref);
            return { fingerprint, revision: entry.revision };
        }
        catch (error) {
            throw new RtcTopologyRepositoryInvariantCorruptionError(
                storageKey,
                error instanceof Error
                    ? error.message
                    : 'Stored RTC topology input fingerprint is invalid'
            );
        }
    }
}

function decodeStoredRtcTopologyInputFingerprint(
    value: JsonWireValue,
    expectedRef: GroupRef
): StoredRtcTopologyInputFingerprint {
    if (!isExactJsonWireObject(value, ['groupRef', 'fingerprint'])) {
        throw new TypeError('Stored RTC topology input fingerprint fields are invalid');
    }
    if (!isExactJsonWireObject(value.groupRef, ['applicationId', 'workspaceId', 'groupId'])) {
        throw new TypeError('Stored RTC topology input fingerprint group identity is invalid');
    }
    if (
        value.groupRef.applicationId !== expectedRef.applicationId ||
        value.groupRef.workspaceId !== expectedRef.workspaceId ||
        value.groupRef.groupId !== expectedRef.groupId
    ) {
        throw new TypeError('Stored RTC topology input fingerprint group identity is inconsistent');
    }
    if (typeof value.fingerprint !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(value.fingerprint)) {
        throw new TypeError('Stored RTC topology input fingerprint digest is invalid');
    }
    return {
        groupRef: {
            applicationId: value.groupRef.applicationId,
            workspaceId: value.groupRef.workspaceId,
            groupId: value.groupRef.groupId
        },
        fingerprint: value.fingerprint
    };
}

function isExactJsonWireObject(
    value: JsonWireValue,
    keys: readonly string[]
): value is JsonWireObject {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return false;
    }
    const actualKeys = Object.keys(value).toSorted();
    const expectedKeys = keys.toSorted();
    return actualKeys.length === expectedKeys.length &&
        actualKeys.every((key, index) => key === expectedKeys[index]);
}
