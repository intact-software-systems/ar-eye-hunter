import { describe, expect, it } from 'vitest';

import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { RtcTopologyRepositoryInvariantCorruptionError } from '@shared-server/rallar-system/topology/persistence/rtc-topology-errors.ts';
import type { RtcDeadLinkReportInForce } from '@shared-server/rallar-system/topology/planning/dead-link/rtc-dead-link-report.ts';
import {
    computeRtcTopologyInputFingerprint,
    computeRtcTopologyInputFingerprintWrite,
    RTC_TOPOLOGY_INPUT_FINGERPRINTS_NAMESPACE,
    RtcTopologyInputFingerprintRepository,
    type RtcTopologyInputFingerprintFacts
} from '@shared-server/rallar-system/topology/replay/work/rtc-topology-input-fingerprint.ts';
import type { EffectiveGroupTopologyConfig } from '@shared/api/graph-topology-management-types.ts';
import type { Group, GroupSnapshot } from '@shared/api/group-types.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import { createTestGroup } from '../../../../../create-test-group.ts';
import { RFC_7517_PUBLICATION_KEY } from '../../../../../shared/api/group-presence/group-presence-publication-key-fixtures.ts';
import { FakeRuntimeStateRepository } from '../../../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { GroupBarrierRepository } from '../../../group-state/group-barrier-repository.ts';
import {
    applyPublicationMutation,
    GRANT_ROOM,
    seedGrantRoom
} from '../../../group-state/mutation/group-publication-grant-test-runtime.ts';
import { requireSnapshot } from '../../../group-state/presence/group-presence-test-runtime.ts';
import {
    createRtcTopologyGroupSnapshot,
    toDrainingGroupSnapshot,
    toRtcTopologyGroupWithDirector
} from '../../rtc-topology-test-fixtures.ts';

const GROUP_REF = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    groupId: 'room-1'
} as const;
const FINGERPRINT = `sha256:${'a'.repeat(64)}`;
const REPORT: RtcDeadLinkReportInForce = {
    reporterSessionId: 'peer-1',
    reporterPrincipalId: 'user-1',
    reportedSessionId: 'peer-2',
    acceptedAtEpochMs: 1_000,
    answered: false,
    ended: false
};

describe('RTC topology input fingerprint persistence', () => {
    it('reads back what the work transaction writes', async () => {
        const runtime = new FakeRuntimeStateRepository();
        const repository = new RtcTopologyInputFingerprintRepository(runtime);

        await runtime.upsert(computeRtcTopologyInputFingerprintWrite(GROUP_REF, FINGERPRINT, null));

        await expect(repository.findRow(GROUP_REF)).resolves.toEqual({ fingerprint: FINGERPRINT, revision: 0 });
        await expect(repository.findFingerprint(GROUP_REF)).resolves.toBe(FINGERPRINT);
    });

    it('keeps the exact fields that a process from before reports accepts', () => {
        const write = computeRtcTopologyInputFingerprintWrite(GROUP_REF, FINGERPRINT, null);

        expect(write.value).toBe(JSON.stringify({ groupRef: GROUP_REF, fingerprint: FINGERPRINT }));
    });

    it('replaces the row only at the revision that was read', () => {
        expect(computeRtcTopologyInputFingerprintWrite(GROUP_REF, FINGERPRINT, null)).toMatchObject({ operation: 'insert' });
        expect(computeRtcTopologyInputFingerprintWrite(GROUP_REF, FINGERPRINT, 4)).toMatchObject({ operation: 'update', expectedRevision: 4 });
    });

    it.each([
        {
            label: 'an extra field',
            value: { groupRef: GROUP_REF, fingerprint: FINGERPRINT, unexpected: true }
        },
        {
            label: 'a foreign group identity',
            value: {
                groupRef: { ...GROUP_REF, groupId: 'another-room' },
                fingerprint: FINGERPRINT
            }
        },
        {
            label: 'an invalid digest',
            value: { groupRef: GROUP_REF, fingerprint: 'not-a-digest' }
        }
    ])('rejects $label at the current fingerprint corruption boundary', async ({ value }) => {
        const runtime = new FakeRuntimeStateRepository();
        const repository = new RtcTopologyInputFingerprintRepository(runtime);
        const key = groupStateGroupStorageKey(GROUP_REF);
        await runtime.upsert(
            { namespace: RTC_TOPOLOGY_INPUT_FINGERPRINTS_NAMESPACE, key, value: JSON.stringify(value), expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }
        );

        await expect(repository.findFingerprint(GROUP_REF)).rejects.toBeInstanceOf(
            RtcTopologyRepositoryInvariantCorruptionError
        );
        await expect(
            runtime.findEntry(RTC_TOPOLOGY_INPUT_FINGERPRINTS_NAMESPACE, key)
        ).resolves.toBeDefined();
    });

    it('rejects malformed stored JSON at the current fingerprint corruption boundary', async () => {
        const runtime = new FakeRuntimeStateRepository();
        const repository = new RtcTopologyInputFingerprintRepository(runtime);
        const key = groupStateGroupStorageKey(GROUP_REF);
        await runtime.upsert(
            { namespace: RTC_TOPOLOGY_INPUT_FINGERPRINTS_NAMESPACE, key, value: '{', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }
        );

        await expect(repository.findFingerprint(GROUP_REF)).rejects.toBeInstanceOf(
            RtcTopologyRepositoryInvariantCorruptionError
        );
    });

    it('rejects an invalid fingerprint before computing its write', () => {
        expect(() => computeRtcTopologyInputFingerprintWrite(GROUP_REF, 'not-a-digest', null)).toThrow(
            'RTC topology input fingerprint is invalid'
        );
    });
});

describe('RTC topology input fingerprint inputs', () => {
    // The valve bumps the group's snapshot version, which the planner would
    // otherwise read as a fresh authority. The digest hashes the planning
    // inputs alone, so a pause leaves change suppression latched and an
    // outstanding connect fence still names the stored plan (decision 25).
    it('is unchanged by a transport halt and its snapshot version bump', () => {
        const flowing = computeRtcTopologyInputFingerprint(
            fingerprintFacts({ transportState: 'flowing', snapshotVersion: 4 })
        );
        const halted = computeRtcTopologyInputFingerprint(
            fingerprintFacts({ transportState: 'halted', snapshotVersion: 5 })
        );

        expect(halted).toBe(flowing);
    });

    // D493: a grant write enqueues presence-summary work, so the planner sees a
    // fresh snapshot version; grants are no planning input, so that work is a no-op.
    it('a grant-only write leaves the topology input fingerprint unchanged', async () => {
        const runtime = new GroupBarrierRepository();
        await seedGrantRoom(runtime);
        const before = await requireSnapshot(runtime, GRANT_ROOM);
        await applyPublicationMutation(runtime, {
            operation: 'grantGroupPublication',
            actorPrincipalId: 'alice',
            targetPrincipalId: 'bob',
            topicId: 'room.feed',
            publish: true,
            subscribe: true,
            requestId: 'grant-bob-feed'
        });
        const after = await requireSnapshot(runtime, GRANT_ROOM);

        expect(after.group.snapshotVersion).toBe(before.group.snapshotVersion + 1);
        expect(after.publicationGrants.map((grant) => grant.principalId)).toEqual(['bob']);
        expect(computeRtcTopologyInputFingerprint({ ...fingerprintFacts({}), group: after })).toBe(
            computeRtcTopologyInputFingerprint({ ...fingerprintFacts({}), group: before })
        );
    });

    it('a snapshot differing only in publicationGrants has the same topology input fingerprint', () => {
        const facts = fingerprintFacts({});
        const granted = {
            ...facts.group,
            publicationGrants: [{
                ...GROUP_REF,
                principalId: 'peer-1',
                topics: { 'room.feed': { publish: true, subscribe: true } },
                updated: facts.group.group.updated
            }]
        };

        expect(computeRtcTopologyInputFingerprint({ ...facts, group: granted })).toBe(computeRtcTopologyInputFingerprint(facts));
    });

    // A heartbeat that rotates a publication key enqueues presence-summary work, so the planner sees a fresh
    // presence revision; the key is no planning input, so that work is a no-op.
    it('a snapshot differing only in a session publication key has the same topology input fingerprint', () => {
        const group = createRtcTopologyGroupSnapshot('room-1', ['peer-1', 'peer-2']);
        const rotated = {
            ...group,
            activeSessions: group.activeSessions.map((session) =>
                session.sessionId === 'peer-2' ? { ...session, publicationKey: RFC_7517_PUBLICATION_KEY } : session
            )
        };
        const fingerprintOf = (snapshot: GroupSnapshot) => computeRtcTopologyInputFingerprint({ ...fingerprintFacts({}), group: snapshot });

        expect(rotated.activeSessions.map((session) => session.publicationKey)).toEqual([null, RFC_7517_PUBLICATION_KEY]);
        expect(fingerprintOf(rotated)).toBe(fingerprintOf(group));
    });

    // A drain is no duplicate of the input it leaves: the planner drops the session, so the digest drops it too.
    it('changes when a session starts draining, to the digest of the room without that session', () => {
        const group = createRtcTopologyGroupSnapshot('room-1', ['peer-1', 'peer-2', 'peer-3']);
        const draining = toDrainingGroupSnapshot(group, 'peer-2', 5_000);
        const withoutPeer2 = {
            ...group,
            activeSessions: group.activeSessions.filter((session) => session.sessionId !== 'peer-2')
        };
        const fingerprintOf = (snapshot: GroupSnapshot) => computeRtcTopologyInputFingerprint({ ...fingerprintFacts({}), group: snapshot });

        expect(fingerprintOf(draining)).not.toBe(fingerprintOf(group));
        expect(fingerprintOf(draining)).toBe(fingerprintOf(withoutPeer2));
    });

    it('changes when a planning input changes', () => {
        const narrow = computeRtcTopologyInputFingerprint(fingerprintFacts({}));
        const wide = computeRtcTopologyInputFingerprint({
            ...fingerprintFacts({}),
            effectiveConfig: { ...EFFECTIVE_CONFIG, degreeLimit: EFFECTIVE_CONFIG.degreeLimit + 1 }
        });

        expect(wide).not.toBe(narrow);
    });

    it('keeps the digest a leaderless group stored before directors moved the fingerprint', () => {
        expect(computeRtcTopologyInputFingerprint(fingerprintFacts({}))).toBe(
            'sha256:7a299894c9bbd72d36d512270cc5aabe4ebe3fd619aef70e4f9a35a314fa9ae2'
        );
    });

    it('changes when the present appointed director changes', () => {
        const group = createRtcTopologyGroupSnapshot('room-1', ['peer-1', 'peer-2', 'peer-3']);
        const fingerprintOf = (snapshot: GroupSnapshot) => computeRtcTopologyInputFingerprint({ ...fingerprintFacts({}), group: snapshot });

        const leaderless = fingerprintOf(group);
        const firstDirector = fingerprintOf(toRtcTopologyGroupWithDirector(group, 'peer-2'));
        const secondDirector = fingerprintOf(toRtcTopologyGroupWithDirector(group, 'peer-3'));
        const absentDirector = fingerprintOf(toRtcTopologyGroupWithDirector(group, 'peer-4'));

        expect(new Set([leaderless, firstDirector, secondDirector]).size).toBe(3);
        expect(absentDirector).toBe(leaderless);
    });

    it.each([
        { field: 'reporter', changed: { reporterSessionId: 'peer-3' } },
        { field: 'reporter\'s user', changed: { reporterPrincipalId: 'user-3' } },
        { field: 'reported player', changed: { reportedSessionId: 'peer-3' } },
        { field: 'time', changed: { acceptedAtEpochMs: 1_001 } },
        { field: 'answer', changed: { answered: true } }
    ])('changes when a dead-link report starts, ends, or has another $field', ({ changed }) => {
        const digestOf = (deadLinkReports: readonly RtcDeadLinkReportInForce[]) =>
            computeRtcTopologyInputFingerprint({ ...fingerprintFacts({}), deadLinkReports });

        expect(new Set([digestOf([]), digestOf([REPORT]), digestOf([{ ...REPORT, ...changed }])]).size).toBe(3);
    });

    it.each([
        { reports: 'two players', second: { ...REPORT, reporterSessionId: 'peer-3', reporterPrincipalId: 'user-3' } },
        { reports: 'one player at two times', second: { ...REPORT, acceptedAtEpochMs: 2_000 } }
    ])('is the same whatever order the dead-link reports of $reports are read in', ({ second }) => {
        const digestOf = (deadLinkReports: readonly RtcDeadLinkReportInForce[]) =>
            computeRtcTopologyInputFingerprint({ ...fingerprintFacts({}), deadLinkReports });

        expect(digestOf([REPORT, second])).toBe(digestOf([second, REPORT]));
    });

    it('leaves out a report that has ended, whose last moment brings no plan', () => {
        const withEnded = computeRtcTopologyInputFingerprint({ ...fingerprintFacts({}), deadLinkReports: [{ ...REPORT, ended: true }] });

        expect(withEnded).toBe(computeRtcTopologyInputFingerprint(fingerprintFacts({})));
    });

    it('keeps the digest that a room with an unanswered report stored before answers entered it', () => {
        expect(computeRtcTopologyInputFingerprint({ ...fingerprintFacts({}), deadLinkReports: [REPORT] })).toBe(
            'sha256:f5d84c6d1f62f55e97515de395024d360fa46d0ee1420e717744c8475adc1b1d'
        );
    });

    it('changes when the RTT reporting limit changes', () => {
        const narrow = computeRtcTopologyInputFingerprint(fingerprintFacts({}));
        const wide = computeRtcTopologyInputFingerprint({
            ...fingerprintFacts({}),
            rttReportingDegreeLimit: 6
        });

        expect(wide).not.toBe(narrow);
    });
});

const EFFECTIVE_CONFIG: EffectiveGroupTopologyConfig = {
    topologyKind: 'auto',
    degreeLimit: 4,
    treeMinSize: 3,
    meshMinSize: 2,
    meshParamK: 2
};

function fingerprintFacts(groupOverrides: Partial<Group>): RtcTopologyInputFingerprintFacts {
    return {
        group: {
            causalRevision: { groupRevision: 1, presenceRevision: 0 },
            group: createTestGroup({ ...GROUP_REF, ...groupOverrides }),
            members: [],
            activeSessions: [],
            memberCount: 0,
            onlineMemberCount: 0,
            publicationGrants: []
        },
        effectiveConfig: EFFECTIVE_CONFIG,
        kindHysteresisWidths: { meshExitWidth: 1, treeExitWidth: 1 },
        rttReportingDegreeLimit: 5,
        deadLinkReports: []
    };
}
