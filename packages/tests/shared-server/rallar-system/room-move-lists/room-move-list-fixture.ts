import type { RallarServerAppInbox } from '@shared-server/rallar-server/rallar-server-app-inbox.ts';
import { PSqlRoomDocumentRepository } from '@shared-server/rallar-system/crdt/persistence/psql-room-document-repository.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { GroupRetentionService } from '@shared-server/rallar-system/group-state/retention/group-retention-service.ts';
import type { RoomMoveListCommand } from '@shared-server/rallar-system/room-move-lists/room-move-list-command.ts';
import { RoomMoveListRepository } from '@shared-server/rallar-system/room-move-lists/room-move-list-repository.ts';
import { RoomMoveListService } from '@shared-server/rallar-system/room-move-lists/room-move-list-service.ts';
import { RoomTurnAlertRepository } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-repository.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { GROUP_RETENTION_METADATA_KEY } from '@shared/api/group-retention.ts';
import type { GroupMember, GroupPresenceSession, GroupSnapshot } from '@shared/api/group-types.ts';
import type { RoomDeal, RoomTake } from '@shared/api/room-move-lists/room-deal.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { drawForDeal } from '@shared/random/draw-for-deal.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { expect } from 'vitest';

import { createAuditStampFixture, createGroupSnapshotFixture } from '../../../shared-web/authoritative-group-fixtures.ts';
import { toCourtRoomSnapshot } from '../../../shared/to-court-room-snapshot.ts';
import { createResourceInboxTestStorage, type ResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { createSqlServerAppInbox, type SqlServerAppInboxTestRuntime } from '../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { storeCourtEvent } from '../room-events/store-court-event.ts';

export const MOVE_LIST_ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };

export const SESSION_LEASE_MS = 60_000;

/** One stored room. Principals join in the given order; each has one live session of the same name. */
export class RoomMoveListFixture {
    readonly storage: ResourceInboxTestStorage;
    readonly runtime: PSqlRuntimeStateRepository;
    readonly groups: GroupStateRepository;
    readonly moveLists: RoomMoveListRepository;
    readonly turnAlerts: RoomTurnAlertRepository;
    readonly queue: SqlServerAppInboxTestRuntime;
    readonly service: RoomMoveListService;
    /** Every draw, of a shuffle and of dice. */
    readonly draws: number[] = [];
    private requests = 0;

    constructor(storage: ResourceInboxTestStorage) {
        this.storage = storage;
        this.runtime = new PSqlRuntimeStateRepository(storage.sql);
        this.groups = new GroupStateRepository(this.runtime, new PSqlGroupStateEventRepository(storage.sql));
        this.moveLists = new RoomMoveListRepository(this.runtime);
        this.turnAlerts = new RoomTurnAlertRepository(this.runtime);
        this.queue = createSqlServerAppInbox({ database: storage.sql, nowEpochMs: Date.now });
        this.service = new RoomMoveListService({
            appInbox: this.queue.inbox,
            groups: this.groups,
            moveLists: this.moveLists,
            turnAlerts: this.turnAlerts,
            nowEpochMs: Date.now,
            random: () => this.draw()
        }, { serviceId: 'move-list-test', finishedRetentionMs: 60_000 });
    }

    private draw(): number {
        const drawn = drawForDeal();
        this.draws.push(drawn);
        return drawn;
    }

    async seedRoom(roles: Readonly<Record<string, GroupMember['role']>>): Promise<void> {
        const snapshot = createGroupSnapshotFixture({ ...MOVE_LIST_ROOM, sessionIds: Object.keys(roles) });
        await this.putRoom({ ...snapshot, members: snapshot.members.map((member) => ({ ...member, role: roles[member.principalId] })) });
    }

    /** Makes the seeded room the court room of an event, with a seat for each of its members. */
    async seedCourt(): Promise<void> {
        const court = toCourtRoomSnapshot((await this.groups.readSnapshot(MOVE_LIST_ROOM))!);
        await storeCourtEvent(this, court.group);
        await this.putRoom({ ...court, activeSessions: [] });
    }

    private async putRoom(snapshot: GroupSnapshot): Promise<void> {
        await this.groups.putGroup(snapshot.group);
        for (const [index, member] of snapshot.members.entries()) {
            await this.groups.putMember({ ...member, joined: createAuditStampFixture(index + 1, member.principalId) } as GroupMember);
        }
        for (const session of snapshot.activeSessions) {
            await this.admitSession(session);
        }
    }

    /** Renews the stored session of this principal as a heartbeat does, or ends it. */
    async setPresent(sessionId: string, present: boolean): Promise<void> {
        const session = (await this.groups.findPresenceSession({ ...MOVE_LIST_ROOM, sessionId }))!;
        const now = Date.now();
        await this.groups.putPresenceSession(
            present
                ? { ...session, lastHeartbeatAtEpochMs: now, expiresAtEpochMs: now + SESSION_LEASE_MS }
                : { ...session, expiresAtEpochMs: now - 1 }
        );
    }

    /** The player's browser comes back as another session, and nothing ends the earlier one. */
    async reconnect(principalId: string, sessionId: string): Promise<void> {
        const session = (await this.groups.findPresenceSession({ ...MOVE_LIST_ROOM, sessionId: principalId }))!;
        const { entry, value: admission } = (await this.groups.findPresenceAdmissionEntry({ ...MOVE_LIST_ROOM, principalId }))!;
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
        await this.groups.insertPresenceAdmission({
            ...MOVE_LIST_ROOM,
            principalId,
            admittedSessions: [{ sessionId, generationId, generationVersion, connectedAtEpochMs }],
            updatedAtEpochMs: 1
        });
    }

    async leave(principalId: string): Promise<void> {
        const [group, member] = await Promise.all([
            this.groups.findGroup(MOVE_LIST_ROOM),
            this.groups.findMember({ ...MOVE_LIST_ROOM, principalId })
        ]);
        await this.groups.putGroup({ ...group!, activeMemberCount: group!.activeMemberCount - 1, rosterVersion: group!.rosterVersion + 1 });
        await this.groups.putMember({ ...member!, status: 'left', left: createAuditStampFixture(9, principalId) } as GroupMember);
    }

    /** Stores the room as a temporary room archived long ago, then lets retention delete it. */
    async retire(): Promise<void> {
        const group = (await this.groups.findGroup(MOVE_LIST_ROOM))!;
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
        const ingress = retention.capture({ groupRef: MOVE_LIST_ROOM, requestId: 'delete-room', observedAtEpochMs: Date.now() });
        const computed = retention.compute(await retention.read(ingress, { attemptCount: 1, traceId: 'delete-room' }));
        expect(computed.outcome).toBe('write');
        await this.storage.sql.begin((transaction) => retention.write(transaction, computed));
    }

    command(principalId: string, change: RoomMoveListChange, requestId = `move-list-request-number-${++this.requests}`): RoomMoveListCommand {
        return { roomRef: MOVE_LIST_ROOM, principalId, sessionId: principalId, requestId, change };
    }

    /** Admits and delivers until the command has its committed outcome, so a lost race is redelivered. */
    async run(command: RoomMoveListCommand): Promise<RoomMoveListChange.Outcome> {
        const admission = await this.admit(command);
        for (let delivery = 0; delivery < 3; delivery++) {
            await this.deliver();
        }
        return await this.readOutcome(admission);
    }

    async admit(command: RoomMoveListCommand): Promise<RallarServerAppInbox.Admission<RoomMoveListChange.Outcome>> {
        const admitted = await this.service.change.enqueue({ command, traceId: command.requestId });
        if (admitted.right === undefined) {
            throw new Error(`Move list command refused at admission: ${admitted.left!.code}`);
        }
        return admitted.right;
    }

    /** One pass of a worker over the queued commands. */
    async deliver(): Promise<void> {
        await this.queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
    }

    async readOutcome(admission: RallarServerAppInbox.Admission<RoomMoveListChange.Outcome>): Promise<RoomMoveListChange.Outcome> {
        const outcome = await admission.wait();
        if (outcome.right === undefined) {
            throw new Error(`Move list command failed: ${outcome.left!.code}`);
        }
        return outcome.right;
    }

    open(principalId: string, listId = 'list-1', rulesId = 'rules@1') {
        return this.run(this.command(principalId, { action: 'open', listId, rulesId }));
    }

    append(principalId: string, expectedNumber: number, value: ApiJsonValue = { step: expectedNumber }) {
        return this.run(this.command(principalId, { action: 'append', listId: 'list-1', expectedNumber, value }));
    }

    deal(principalId: string, expectedNumber: number, deal: RoomDeal) {
        return this.run(this.command(principalId, { action: 'deal', listId: 'list-1', expectedNumber, ...deal }));
    }

    pass(principalId: string, deal: number, values: readonly string[]) {
        return this.run(this.command(principalId, { action: 'pass', listId: 'list-1', deal, values }));
    }

    take(principalId: string, expectedNumber: number, take: RoomTake) {
        return this.run(this.command(principalId, { action: 'append', listId: 'list-1', expectedNumber, value: 'take', take }));
    }

    report(principalId: string, lastNumber: number, value: ApiJsonValue) {
        return this.run(this.command(principalId, { action: 'report', listId: 'list-1', lastNumber, value }));
    }
}

export async function createRoomMoveListFixture(roles: Readonly<Record<string, GroupMember['role']>>): Promise<RoomMoveListFixture> {
    const fixture = new RoomMoveListFixture(await createResourceInboxTestStorage('room_move_list', 4));
    await fixture.seedRoom(roles);
    fixture.queue.inbox.start();
    return fixture;
}
