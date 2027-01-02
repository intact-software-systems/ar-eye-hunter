import type { RallarServerAppInbox } from '@shared-server/rallar-server/rallar-server-app-inbox.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { PSqlRoomDocumentRepository } from '@shared-server/rallar-system/crdt/persistence/psql-room-document-repository.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import type { GroupStateService } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import { createGroupStateService } from '@shared-server/rallar-system/group-state/group-state-service.ts';
import { toGroupMutationAttemptFacts } from '@shared-server/rallar-system/group-state/mutation/to-group-mutation-attempt-facts.ts';
import { GroupLifecyclePolicyRepository } from '@shared-server/rallar-system/group-state/persistence/group-lifecycle-policy-repository.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { PRESENCE_ADMISSIONS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { groupStatePresenceAdmissionStorageKey } from '@shared-server/rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import { GroupRetentionService } from '@shared-server/rallar-system/group-state/retention/group-retention-service.ts';
import type { RoomPlayerCommand, RoomPlayerRequest } from '@shared-server/rallar-system/room-players/room-player-command.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { createDefaultGroupLifecyclePolicy } from '@shared/api/group-lifecycle/group-lifecycle-policy-presets.ts';
import { GROUP_RETENTION_METADATA_KEY } from '@shared/api/group-retention.ts';
import { GROUP_SPECTATOR_CAPACITY_METADATA_KEY } from '@shared/api/group-spectating.ts';
import type { GroupMember, GroupPresenceSession } from '@shared/api/group-types.ts';
import { decodeViewInvalidationMessage, type ViewInvalidation } from '@shared/api/views/view-invalidation.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createAuditStampFixture, createGroupSnapshotFixture } from '../../../shared-web/authoritative-group-fixtures.ts';
import { toCourtRoomSnapshot } from '../../../shared/to-court-room-snapshot.ts';
import type { ResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { createSqlServerAppInbox, type SqlServerAppInboxTestRuntime } from '../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { createTestAuthSession } from '../group-state/group-state-test-runtime.ts';
import { storeCourtEvent } from '../room-events/store-court-event.ts';

export const PLAYERS_ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };

export const SESSION_LEASE_MS = 60_000;

/** One stored room. Principals join in the given order; each has one live session of the same name. */
export class RoomPlayersFixture {
    readonly storage: ResourceInboxTestStorage;
    readonly runtime: PSqlRuntimeStateRepository;
    readonly groups: GroupStateRepository;
    readonly queue: SqlServerAppInboxTestRuntime;
    private readonly memberships: GroupStateService;
    private requests = 0;

    constructor(storage: ResourceInboxTestStorage) {
        this.storage = storage;
        this.runtime = new PSqlRuntimeStateRepository(storage.sql);
        const events = new PSqlGroupStateEventRepository(storage.sql);
        this.groups = new GroupStateRepository(this.runtime, events);
        this.memberships = createGroupStateService({
            runtimeRepository: this.runtime,
            groupStateEventStore: events,
            readPlannedLayoutRow: async () => null,
            readAcceptedLayoutRow: async () => null,
            serviceId: 'room-players-test',
            finishedRetentionMs: 60_000,
            now: Date.now
        });
        this.queue = createSqlServerAppInbox({ database: storage.sql, nowEpochMs: Date.now });
    }

    async seedRoom(roles: Readonly<Record<string, GroupMember['role']>>): Promise<void> {
        const principalIds = Object.keys(roles);
        const snapshot = createGroupSnapshotFixture({ ...PLAYERS_ROOM, sessionIds: principalIds });
        await this.groups.putGroup({ ...snapshot.group, metadata: { [GROUP_SPECTATOR_CAPACITY_METADATA_KEY]: 2 } });
        await new GroupLifecyclePolicyRepository(this.runtime).writePolicy(PLAYERS_ROOM, createDefaultGroupLifecyclePolicy());
        for (const [index, member] of snapshot.members.entries()) {
            await this.groups.putMember({
                ...member,
                role: roles[member.principalId],
                joined: createAuditStampFixture(index + 1, member.principalId)
            } as GroupMember);
        }
        for (const session of snapshot.activeSessions) {
            await this.admitSession(session);
        }
    }

    /** Makes the seeded room the court room of an event, with a seat for each of its members. */
    async seedCourt(): Promise<void> {
        const court = toCourtRoomSnapshot((await this.groups.readSnapshot(PLAYERS_ROOM))!);
        await storeCourtEvent(this, court.group);
        await this.groups.putGroup(court.group);
        for (const [index, member] of court.members.entries()) {
            await this.groups.putMember({ ...member, joined: createAuditStampFixture(index + 1, member.principalId) } as GroupMember);
        }
    }

    /** Renews the stored session of this principal as a heartbeat does, or ends it. */
    async setPresent(sessionId: string, present: boolean): Promise<void> {
        const session = (await this.groups.findPresenceSession({ ...PLAYERS_ROOM, sessionId }))!;
        const now = Date.now();
        await this.groups.putPresenceSession(
            present
                ? { ...session, lastHeartbeatAtEpochMs: now, expiresAtEpochMs: now + SESSION_LEASE_MS }
                : { ...session, expiresAtEpochMs: now - 1 }
        );
    }

    /** The player's browser comes back as another session, and nothing ends the earlier one. */
    async reconnect(principalId: string, sessionId: string): Promise<void> {
        const session = (await this.groups.findPresenceSession({ ...PLAYERS_ROOM, sessionId: principalId }))!;
        const { entry, value: admission } = (await this.groups.findPresenceAdmissionEntry({ ...PLAYERS_ROOM, principalId }))!;
        const now = Date.now();
        const generation = { sessionId, generationId: `generation-${sessionId}`, generationVersion: now, connectedAtEpochMs: now };
        await this.groups.putPresenceSession({ ...session, ...generation, lastHeartbeatAtEpochMs: now, expiresAtEpochMs: now + SESSION_LEASE_MS });
        await this.groups.updatePresenceAdmission(
            { ...admission, admittedSessions: [...admission.admittedSessions, generation], updatedAtEpochMs: now },
            entry.revision
        );
    }

    private async admitSession(session: GroupPresenceSession): Promise<void> {
        const { sessionId, generationId, generationVersion, connectedAtEpochMs, principalId } = session;
        await this.groups.putPresenceSession({ ...session, lastHeartbeatAtEpochMs: Date.now(), expiresAtEpochMs: Date.now() + SESSION_LEASE_MS });
        const admission = {
            ...PLAYERS_ROOM,
            principalId,
            admittedSessions: [{ sessionId, generationId, generationVersion, connectedAtEpochMs }],
            updatedAtEpochMs: 1
        };
        const key = groupStatePresenceAdmissionStorageKey(admission);
        const stored = (await this.runtime.findAllEntries(PRESENCE_ADMISSIONS_NAMESPACE)).find((entry) => entry.key === key);
        await (stored ? this.groups.updatePresenceAdmission(admission, stored.revision) : this.groups.insertPresenceAdmission(admission));
    }

    /** Leaves, and comes back as a member whose session of before is live again. */
    async leaveAndReturn(principalId: string): Promise<void> {
        const session = (await this.groups.findPresenceSession({ ...PLAYERS_ROOM, sessionId: principalId }))!;
        await this.leave(principalId);
        await this.changeMember(principalId, { status: 'active' });
        await this.admitSession(session);
    }

    leave(principalId: string): Promise<void> {
        return this.changeMember(principalId, { status: 'left' });
    }

    /** Commits a membership change as the group service writes it. A role is for the owner `ada` to change. */
    async changeMember(principalId: string, change: Pick<GroupMember, 'status'> & Partial<Pick<GroupMember, 'role'>>): Promise<void> {
        const session = createTestAuthSession(change.role === undefined ? principalId : 'ada');
        await new AuthSessionRepository(this.runtime).putSession(session);
        const descriptor = mutationDescriptor({
            operation: 'upsertMember',
            scope: PLAYERS_ROOM,
            groupId: PLAYERS_ROOM.groupId,
            targetPrincipalId: principalId,
            request: { ...change, actorPrincipalId: session.clientId, requestId: `membership-request-${++this.requests}` }
        });
        const ingress = await this.memberships.captureMutationIngress(descriptor, session);
        const facts = toGroupMutationAttemptFacts({ ingressFacts: ingress.facts, attemptCount: 1, laneNowEpochMs: Date.now(), traceId: 'membership' });
        const command = { ...ingress, facts };
        const computed = this.memberships.compute(command, await this.memberships.read(command));
        if (computed.outcome !== 'write') {
            throw new Error(`The membership of ${principalId} did not change: ${computed.outcome}`);
        }
        await this.storage.sql.begin((transaction) => this.memberships.write(transaction, computed));
    }

    /** Stores the room as a temporary room archived long ago, then lets retention delete it. */
    async deleteRoom(): Promise<void> {
        const group = (await this.groups.findGroup(PLAYERS_ROOM))!;
        await this.groups.putGroup({
            ...group,
            status: 'archived',
            archived: createAuditStampFixture(1, 'ada'),
            deleted: null,
            metadata: { [GROUP_RETENTION_METADATA_KEY]: { mode: 'temporary', reconnectGraceMs: 1_000, emptyPresenceFingerprint: null } }
        });
        const retention = new GroupRetentionService({
            runtime: this.runtime,
            repository: this.groups,
            groupOwnedAppData: { read: async () => [] },
            groupDocuments: new PSqlRoomDocumentRepository(this.storage.sql)
        }, { finishedRetentionMs: 60_000, serviceId: 'retention-test', now: Date.now });
        const ingress = retention.capture({ groupRef: PLAYERS_ROOM, requestId: 'delete-room', observedAtEpochMs: Date.now() });
        const computed = retention.compute(await retention.read(ingress, { attemptCount: 1, traceId: 'delete-room' }));
        if (computed.outcome !== 'write') {
            throw new Error('Retention did not delete the room');
        }
        await this.storage.sql.begin((transaction) => retention.write(transaction, computed));
    }

    async readNotices(): Promise<readonly ViewInvalidation[]> {
        return (await this.readOutboxMessages()).map(decodeViewInvalidationMessage);
    }

    async readOutboxMessages(): Promise<readonly ALMessage[]> {
        const rows = await this.storage.sql<{ resource: string; }[]>`
            select ri_resource as resource from resource_inbox where ri_type_id = ${EnqueuedType.WS_OUTBOX}`;
        return rows.map(({ resource }) => decodePersistedALMessage(resource));
    }

    command<const Change>(principalId: string, change: Change, requestId = `room-player-request-${++this.requests}`): RoomPlayerCommand<Change> {
        return { roomRef: PLAYERS_ROOM, principalId, sessionId: principalId, requestId, change };
    }

    /** One pass of a worker over the queued commands. */
    async deliver(): Promise<void> {
        await this.queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
    }

    /** Admits and delivers until the command has its committed outcome, so a lost race is redelivered. */
    async run<Command extends RoomPlayerRequest, Outcome>(
        operation: RallarServerAppInbox.Operation<Command, Outcome>,
        command: Command
    ): Promise<Outcome> {
        const admission = await this.admit(operation, command);
        for (let delivery = 0; delivery < 3; delivery++) {
            await this.deliver();
        }
        return await this.readOutcome(admission);
    }

    async admit<Command extends RoomPlayerRequest, Outcome>(
        operation: RallarServerAppInbox.Operation<Command, Outcome>,
        command: Command
    ): Promise<RallarServerAppInbox.Admission<Outcome>> {
        const admitted = await operation.enqueue({ command, traceId: command.requestId });
        if (admitted.right === undefined) {
            throw new Error(`Room command refused at admission: ${admitted.left!.code}`);
        }
        return admitted.right;
    }

    async readOutcome<Outcome>(admission: RallarServerAppInbox.Admission<Outcome>): Promise<Outcome> {
        const outcome = await admission.wait();
        if (outcome.right === undefined) {
            throw new Error(`Room command failed: ${outcome.left!.code}`);
        }
        return outcome.right;
    }
}
