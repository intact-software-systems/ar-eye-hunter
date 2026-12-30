import { describe, expect, it } from 'vitest';

import { AppOutboxType } from '@shared-server/rallar-system/app-outbox/app-outbox-type.ts';
import { GroupMutationAuthorizationError } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import type { RtcRttAppInboxDependencies } from '@shared-server/rallar-system/rtc-rtt/inbox/rtc-rtt-app-inbox-contracts.ts';
import { RtcRttInboxService } from '@shared-server/rallar-system/rtc-rtt/inbox/rtc-rtt-inbox-service.ts';
import { toRtcRttMutationReceiptId } from '@shared-server/rallar-system/rtc-rtt/mutation/rtc-rtt-mutation-identifiers.ts';
import { RtcRttRepository } from '@shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-repository.ts';
import { RtcTopologyOutboxWriter } from '@shared-server/rallar-system/topology/mutation/rtc-topology-outbox-writer.ts';
import { readRtcTopologyWorkEnvelope } from '@shared-server/rallar-system/topology/replay/work/rtc-topology-work-codec.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { AuditStamp, GroupMember, GroupPresenceSession, GroupSnapshot } from '@shared/api/group-types.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createTestGroup } from '../../../create-test-group.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { createAuthorityHarness, createResilience, SCOPE, type AuthorityHarness } from '../group-state/inbox/group-state-inbox-test-runtime.ts';

describe('durable RTC RTT refinement work', () => {
    it('preserves the accepted RTT observation in final topology work', async () => {
        const harness = await createAuthorityHarness(['alice', 'bob']);
        const rtt = {
            sessionIdFrom: 'alice-session',
            sessionIdTo: 'bob-session',
            rttMs: 12,
            createdAtEpochMs: harness.nowEpochMs,
            version: 1
        };
        const service = createDefaultRttService(harness);

        await service.enqueue({
            rtt,
            alSenderId: rtt.sessionIdFrom,
            traceId: 'trace-rtc-rtt-app-inbox',
            capturedAtEpochMs: harness.nowEpochMs
        });
        await harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createResilience());

        expect(harness.database.outboxEntries.size).toBe(1);
        const entry = [...harness.database.outboxEntries.values()][0];
        if (!entry) {
            throw new Error('Expected durable RTC topology work');
        }
        const message = decodePersistedALMessage(entry.resource);
        const envelope = readRtcTopologyWorkEnvelope(message, AppOutboxType.RTC_TOPOLOGY_RECOMPUTE);
        expect(envelope.data).toMatchObject({
            kind: 'rtt-refresh',
            rtt,
            refinementObservationId: toRtcRttMutationReceiptId(rtt)
        });
    });

    it.each([
        { rejectedFrom: 'bob-session', first: 'rejected' },
        { rejectedFrom: 'bob-session', first: 'canonical' },
        { rejectedFrom: 'alice-session', first: 'rejected' },
        { rejectedFrom: 'alice-session', first: 'canonical' }
    ])('keeps the pair/version slot available when $rejectedFrom reports as bob, $first first', async ({ rejectedFrom, first }) => {
        const harness = await createAuthorityHarness(['alice', 'bob']);
        const service = createDefaultRttService(harness);
        const canonical = {
            rtt: {
                sessionIdFrom: 'alice-session',
                sessionIdTo: 'bob-session',
                rttMs: 12,
                createdAtEpochMs: harness.nowEpochMs,
                version: 1
            },
            alSenderId: 'alice-session',
            traceId: 'trace-rtc-rtt-app-inbox',
            capturedAtEpochMs: harness.nowEpochMs
        };
        const rejected = {
            ...canonical,
            alSenderId: 'bob-session',
            rtt: {
                ...canonical.rtt,
                sessionIdFrom: rejectedFrom,
                sessionIdTo: rejectedFrom === 'bob-session' ? 'alice-session' : 'bob-session'
            }
        };
        if (first === 'canonical') {
            await service.enqueue(canonical);
        }
        const before = await harness.queueEntries();

        await expect(service.enqueue(rejected)).rejects.toBeInstanceOf(GroupMutationAuthorizationError);
        expect(await harness.queueEntries()).toEqual(before);
        await service.enqueue(canonical);
        await service.enqueue(canonical);
        expect(await harness.queueEntries()).toHaveLength(1);

        await harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createResilience());
        expect(harness.database.outboxEntries.size).toBe(1);
        const entry = [...harness.database.outboxEntries.values()][0];
        if (!entry) {
            throw new Error('Expected accepted canonical RTT topology work');
        }
        const envelope = readRtcTopologyWorkEnvelope(
            decodePersistedALMessage(entry.resource),
            AppOutboxType.RTC_TOPOLOGY_RECOMPUTE
        );
        expect(envelope.data).toMatchObject({ kind: 'rtt-refresh', rtt: canonical.rtt });
    });

    it.each([
        { degreeLimit: 2, slots: 'a free slot' },
        { degreeLimit: 1, slots: 'only the slot of the ended lease' }
    ])('stores a measurement when the lease of another peer ends while it is written, with $slots', async ({ degreeLimit }) => {
        let nowEpochMs = 1_800_000_000_000;
        let policyReadMs = 0;
        const harness = await createAuthorityHarness(['alice', 'bob', 'carol'], { now: () => nowEpochMs });
        const repository = new RtcRttRepository(harness.runtimeRepository, { now: () => nowEpochMs, ttlMs: 1_000 });
        const service = createRttService(harness, {
            repository,
            nowEpochMs: () => nowEpochMs,
            readPolicyInputs: async ({ rtt }) => {
                nowEpochMs += policyReadMs;
                return {
                    candidateGroups: [createRttGroupSnapshot(harness.nowEpochMs, [rtt.sessionIdFrom, rtt.sessionIdTo])],
                    overlaySnapshotsByGroupKey: new Map(),
                    degreeLimit
                };
            }
        });
        const submit = async (sessionIdTo: string) => {
            const rtt = { sessionIdFrom: 'alice-session', sessionIdTo, rttMs: 12, createdAtEpochMs: nowEpochMs, version: 1 };
            await service.enqueue({
                rtt,
                alSenderId: rtt.sessionIdFrom,
                traceId: 'trace-rtc-rtt-app-inbox',
                capturedAtEpochMs: nowEpochMs
            });
            await harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createResilience());
            return rtt;
        };
        const toCarol = await submit('carol-session');
        expect(await repository.findMeasurement('alice-session', 'carol-session')).toEqual(toCarol);

        nowEpochMs += 999;
        policyReadMs = 1;
        const toBob = await submit('bob-session');

        expect(harness.results.allEntries().map((entry) => JSON.parse(entry.resource))).toMatchObject([
            { accepted: true, reason: 'accepted' },
            { accepted: true, reason: 'accepted' }
        ]);
        expect(await repository.findMeasurement('alice-session', 'bob-session')).toEqual(toBob);
        expect(await repository.findMeasurement('alice-session', 'carol-session')).toBeUndefined();
    });
});

interface RttServiceInputs extends Pick<RtcRttAppInboxDependencies, 'repository' | 'readPolicyInputs'> {
    readonly nowEpochMs: () => number;
}

function createDefaultRttService(harness: AuthorityHarness): RtcRttInboxService {
    const group = createRttGroupSnapshot(harness.nowEpochMs, ['alice-session', 'bob-session']);
    const nowEpochMs = () => harness.nowEpochMs;
    return createRttService(harness, {
        repository: new RtcRttRepository(harness.runtimeRepository, { now: nowEpochMs }),
        nowEpochMs,
        readPolicyInputs: async () => ({
            candidateGroups: [group],
            overlaySnapshotsByGroupKey: new Map(),
            degreeLimit: 2
        })
    });
}

function createRttService(harness: AuthorityHarness, inputs: RttServiceInputs): RtcRttInboxService {
    return new RtcRttInboxService(
        {
            inboxQueueReader: harness.reader,
            resourceInboxRepository: harness.queue,
            resourceInboxResultsRepository: harness.results,
            database: harness.database,
            groupStateService: harness.groupStateService,
            mutationDependencies: {
                repository: inputs.repository,
                outboxWriter: new RtcTopologyOutboxWriter({ recordWrite: () => undefined }),
                readPolicyInputs: inputs.readPolicyInputs
            }
        },
        {
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
            serviceId: 'rtc-rtt-app-inbox-test',
            options: { nowEpochMs: inputs.nowEpochMs }
        }
    );
}

function createRttGroupSnapshot(nowEpochMs: number, sessionIds: readonly string[]): GroupSnapshot {
    const groupRef = { ...SCOPE, groupId: 'rtc-room' };
    const audit: AuditStamp = {
        atEpochMs: nowEpochMs,
        actor: { kind: 'principal', principalId: 'alice' },
        reason: null,
        traceId: null,
        requestId: null
    };
    const members = sessionIds.map<GroupMember>((sessionId, index) => ({
        ...groupRef,
        principalId: sessionId.replace('-session', ''),
        role: index === 0 ? 'owner' : 'member',
        status: 'active',
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null,
        left: null,
        removed: null,
        banned: null,
        joined: audit,
        updated: audit
    }));
    const activeSessions = sessionIds.map<GroupPresenceSession>((sessionId, index) => ({
        ...groupRef,
        sessionId,
        principalId: members[index]!.principalId,
        generationId: `${sessionId}-generation`,
        connectionGenerationId: `${sessionId}-ws-generation`,
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: nowEpochMs - 1,
        connectedAtEpochMs: nowEpochMs - 1,
        lastHeartbeatAtEpochMs: nowEpochMs,
        expiresAtEpochMs: nowEpochMs + 60_000,
        status: 'active',
        disconnectedAtEpochMs: null,
        disconnectReason: null
    }));
    return {
        causalRevision: { groupRevision: 1, presenceRevision: 1 },
        group: createTestGroup({
            ...groupRef,
            displayName: 'RTC room',
            snapshotVersion: 1,
            metadataVersion: 1,
            rosterVersion: 1,
            presenceVersion: 1,
            activeMemberCount: members.length,
            ownerPrincipalId: 'alice',
            created: audit,
            updated: audit
        }),
        members,
        activeSessions,
        memberCount: members.length,
        onlineMemberCount: members.length,
        publicationGrants: []
    };
}
