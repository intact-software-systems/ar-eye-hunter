import type { RallarServerAppInbox } from '@shared-server/rallar-server/rallar-server-app-inbox.ts';
import { PSqlRoomDocumentRepository } from '@shared-server/rallar-system/crdt/persistence/psql-room-document-repository.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { GroupRetentionService } from '@shared-server/rallar-system/group-state/retention/group-retention-service.ts';
import type { RoomPlayerCommand, RoomPlayerRequest } from '@shared-server/rallar-system/room-players/room-player-command.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { GROUP_RETENTION_METADATA_KEY } from '@shared/api/group-retention.ts';
import type { GroupMember, GroupPresenceSession } from '@shared/api/group-types.ts';
import { decodeViewInvalidationMessage, type ViewInvalidation } from '@shared/api/views/view-invalidation.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createAuditStampFixture, createGroupSnapshotFixture } from '../../../shared-web/authoritative-group-fixtures.ts';
import type { ResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { createSqlServerAppInbox, type SqlServerAppInboxTestRuntime } from '../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';

export const PLAYERS_ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };

/** One stored room. Principals join in the given order; each has one live session of the same name. */
export class RoomPlayersFixture {
    readonly storage: ResourceInboxTestStorage;
    readonly runtime: PSqlRuntimeStateRepository;
    readonly groups: GroupStateRepository;
    readonly queue: SqlServerAppInboxTestRuntime;
    private requests = 0;

    constructor(storage: ResourceInboxTestStorage) {
        this.storage = storage;
        this.runtime = new PSqlRuntimeStateRepository(storage.sql);
        this.groups = new GroupStateRepository(this.runtime, new PSqlGroupStateEventRepository(storage.sql));
        this.queue = createSqlServerAppInbox({ database: storage.sql, nowEpochMs: Date.now });
    }

    async seedRoom(roles: Readonly<Record<string, GroupMember['role']>>): Promise<void> {
        const principalIds = Object.keys(roles);
        const snapshot = createGroupSnapshotFixture({ ...PLAYERS_ROOM, sessionIds: principalIds });
        await this.groups.putGroup(snapshot.group);
        for (const [index, member] of snapshot.members.entries()) {
            await this.groups.putMember({
                ...member,
                role: roles[member.principalId],
                joined: createAuditStampFixture(index + 1, member.principalId)
            } as GroupMember);
        }
        for (const session of snapshot.activeSessions) {
            await this.admit(session);
        }
    }

    /** Puts the stored session of this principal back, or ends it. */
    async setPresent(sessionId: string, present: boolean): Promise<void> {
        const session = await this.groups.findPresenceSession({ ...PLAYERS_ROOM, sessionId });
        await this.groups.putPresenceSession({ ...session!, expiresAtEpochMs: Date.now() + (present ? 60_000 : -1) });
    }

    private async admit(session: GroupPresenceSession): Promise<void> {
        const { sessionId, generationId, generationVersion, connectedAtEpochMs, principalId } = session;
        await this.groups.putPresenceSession({ ...session, expiresAtEpochMs: Date.now() + 60_000 });
        await this.groups.insertPresenceAdmission({
            ...PLAYERS_ROOM,
            principalId,
            admittedSessions: [{ sessionId, generationId, generationVersion, connectedAtEpochMs }],
            updatedAtEpochMs: 1
        });
    }

    async leave(principalId: string): Promise<void> {
        const [group, member] = await Promise.all([
            this.groups.findGroup(PLAYERS_ROOM),
            this.groups.findMember({ ...PLAYERS_ROOM, principalId })
        ]);
        await this.groups.putGroup({ ...group!, activeMemberCount: group!.activeMemberCount - 1, rosterVersion: group!.rosterVersion + 1 });
        await this.groups.putMember({ ...member!, status: 'left', left: createAuditStampFixture(9, principalId) } as GroupMember);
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
        const rows = await this.storage.sql<{ resource: string; }[]>`
            select ri_resource as resource from resource_inbox where ri_type_id = ${EnqueuedType.WS_OUTBOX}`;
        return rows.map(({ resource }) => decodeViewInvalidationMessage(decodePersistedALMessage(resource)));
    }

    command<const Change>(principalId: string, change: Change, requestId = `room-player-request-${++this.requests}`): RoomPlayerCommand<Change> {
        return { roomRef: PLAYERS_ROOM, principalId, sessionId: principalId, requestId, change };
    }

    /** Admits and delivers until the command has its committed outcome, so a lost race is redelivered. */
    async run<Command extends RoomPlayerRequest, Outcome>(
        operation: RallarServerAppInbox.Operation<Command, Outcome>,
        command: Command
    ): Promise<Outcome> {
        const admitted = await operation.enqueue({ command, traceId: command.requestId });
        if (admitted.right === undefined) {
            throw new Error(`Room command refused at admission: ${admitted.left!.code}`);
        }
        for (let delivery = 0; delivery < 3; delivery++) {
            await this.queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        }
        const outcome = await admitted.right.wait();
        if (outcome.right === undefined) {
            throw new Error(`Room command failed: ${outcome.left!.code}`);
        }
        return outcome.right;
    }
}
