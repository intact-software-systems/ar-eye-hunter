import { requireEpoch, requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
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
import type { RtcDeadLinkReport } from '../../planning/dead-link/rtc-dead-link-report.ts';
import type { GroupTopologyPlanningAuthority } from '../../planning/group-topology-planning-authority.ts';
import type { RtcTopologyKindHysteresisWidths } from '../../runtime/rallar-rtc-topology-service.ts';

export const RTC_TOPOLOGY_INPUT_FINGERPRINTS_NAMESPACE = 'rtc-topology:input-fingerprints';

const DEAD_LINK_REPORT_KEYS = [
    'reporterSessionId',
    'reporterPrincipalId',
    'reportedSessionId',
    'acceptedAtEpochMs'
] as const satisfies readonly (keyof RtcDeadLinkReport)[];

export interface RtcTopologyInputFingerprintFacts {
    readonly group: GroupSnapshot;
    readonly effectiveConfig: EffectiveGroupTopologyConfig;
    readonly kindHysteresisWidths: RtcTopologyKindHysteresisWidths;
    readonly rttReportingDegreeLimit: number;
    readonly deadLinkReports: readonly RtcDeadLinkReport[];
}

/** What the stored layout was planned from, as far as a later plan needs it. */
export interface RtcTopologyPlanInputs {
    readonly fingerprint: string;
    readonly deadLinkReports: readonly RtcDeadLinkReport[];
}

export interface StoredRtcTopologyPlanInputs extends RtcTopologyPlanInputs {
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
    /** Absent for a layout planned without reports. */
    readonly deadLinkReports?: readonly RtcDeadLinkReport[];
}

/** A null revision inserts where the room holds no row; otherwise the row is replaced only at that revision. */
export function computeRtcTopologyInputFingerprintWrite(
    ref: GroupRef,
    { fingerprint, deadLinkReports }: RtcTopologyPlanInputs,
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
        fingerprint,
        ...(deadLinkReports.length === 0 ? {} : { deadLinkReports: toCanonicalDeadLinkReports(deadLinkReports) })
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

/** One order and one key order, whatever the reports were read from. */
function toCanonicalDeadLinkReports(reports: readonly RtcDeadLinkReport[]): readonly RtcDeadLinkReport[] {
    return reports
        .map(({ reporterSessionId, reporterPrincipalId, reportedSessionId, acceptedAtEpochMs }) => ({
            reporterSessionId,
            reporterPrincipalId,
            reportedSessionId,
            acceptedAtEpochMs
        }))
        .sort((left, right) =>
            compareRtcTopologyIdentifiers(left.reportedSessionId, right.reportedSessionId) ||
            compareRtcTopologyIdentifiers(left.reporterSessionId, right.reporterSessionId) ||
            left.acceptedAtEpochMs - right.acceptedAtEpochMs
        );
}

export class RtcTopologyInputFingerprintRepository {
    readonly runtimeRepository: RuntimeStateRepositoryLike;

    constructor(runtimeRepository: RuntimeStateRepositoryLike) {
        this.runtimeRepository = runtimeRepository;
    }

    async findFingerprint(ref: GroupRef): Promise<string | null> {
        return (await this.findPlanInputs(ref))?.fingerprint ?? null;
    }

    async findPlanInputs(ref: GroupRef): Promise<StoredRtcTopologyPlanInputs | null> {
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
            const { fingerprint, deadLinkReports = [] } = decodeStoredRtcTopologyInputFingerprint(stored, ref);
            return { fingerprint, deadLinkReports, revision: entry.revision };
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
    const reportKeys = value !== null && typeof value === 'object' && 'deadLinkReports' in value
        ? ['deadLinkReports']
        : [];
    if (!isExactJsonWireObject(value, ['groupRef', 'fingerprint', ...reportKeys])) {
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
        fingerprint: value.fingerprint,
        ...(value.deadLinkReports === undefined
            ? {}
            : { deadLinkReports: decodeStoredDeadLinkReports(value.deadLinkReports) })
    };
}

function decodeStoredDeadLinkReports(value: JsonWireValue): readonly RtcDeadLinkReport[] {
    if (!Array.isArray(value) || value.length === 0) {
        throw new TypeError('Stored RTC topology input dead-link reports are invalid');
    }
    return value.map((entry) => {
        const label = 'Stored RTC topology input dead-link report';
        const report = requireRecord(entry, label);
        requireExactKeys(report, DEAD_LINK_REPORT_KEYS, label);
        requireString(report.reporterSessionId, `${label} reporterSessionId`);
        requireString(report.reporterPrincipalId, `${label} reporterPrincipalId`);
        requireString(report.reportedSessionId, `${label} reportedSessionId`);
        requireEpoch(report.acceptedAtEpochMs, `${label} acceptedAtEpochMs`);
        return {
            reporterSessionId: report.reporterSessionId,
            reporterPrincipalId: report.reporterPrincipalId,
            reportedSessionId: report.reportedSessionId,
            acceptedAtEpochMs: report.acceptedAtEpochMs
        };
    });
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
