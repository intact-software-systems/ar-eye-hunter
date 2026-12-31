import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type {
    Group,
    GroupEvent,
    GroupMember,
    GroupPresenceAdmission,
    GroupPresenceSession,
    GroupPresenceSummary,
    GroupRef
} from '@shared/api/group-types.ts';
import { activeCourtLaunch } from '@shared/api/room-events/court-destination.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import type { StateEventPage } from '@shared/api/state-event-types.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import { createTransactionBoundPSqlRuntimeStateRepository } from '../../../runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type {
    RuntimeStateConditionalDeleteResult,
    RuntimeStateConditionalWriteResult,
    RuntimeStateRepositoryLike
} from '../../../runtime-state/runtime-state-repository.ts';
import { ROOM_EVENTS_NAMESPACE } from '../../room-events/room-event-repository.ts';
import type { GroupStateEventStore } from '../../state-events/group-state-event-store.ts';
import { PSqlGroupStateEventRepository } from '../../state-events/postgres/p-sql-group-state-event-repository.ts';
import type { StateEventListQuery } from '../../state-events/state-event-listing.ts';
import { GroupAggregateRepository } from './aggregate/group-aggregate-repository.ts';
import { GroupLifecyclePolicyRepository, type GroupLifecyclePolicyRead } from './group-lifecycle-policy-repository.ts';
import type { GroupStateAuthorityGuard } from './group-state-persistence-contracts.ts';
import { GroupStateRepositoryReads } from './group-state-repository-reads.ts';
import { GroupMembershipRepository } from './membership/group-membership-repository.ts';
import { GroupPresenceRepository } from './presence/group-presence-repository.ts';

import { RuntimeStateWriteConflictError } from '../../../runtime-state/optimistic-runtime-state-write.ts';
import { readRoomEventLifetime } from '../../room-events/read-room-event-lifetime.ts';
import { RoomEventRepository } from '../../room-events/room-event-repository.ts';
import { TournamentResultRepository } from '../../tournaments/tournament-result-repository.ts';
import { computeEmptyGroupLifetime, readArrivalRetention } from '../retention/compute-empty-group-lifetime.ts';

export function createTransactionBoundGroupStateRepository(
    transaction: PSqlSql
): GroupStateRepository {
    return new GroupStateRepository(
        createTransactionBoundPSqlRuntimeStateRepository(transaction),
        new PSqlGroupStateEventRepository(transaction)
    );
}

interface TemporaryGroupObservation {
    readonly group: Group;
    readonly now: number;
    readonly expectedRevision: number | undefined;
    readonly event: RoomEvent | undefined;
}

export class GroupStateRepository extends GroupStateRepositoryReads {
    private readonly aggregate: GroupAggregateRepository;
    private readonly membership: GroupMembershipRepository;
    private readonly presence: GroupPresenceRepository;

    constructor(repository: RuntimeStateRepositoryLike, events: GroupStateEventStore) {
        super(repository);
        this.aggregate = new GroupAggregateRepository(repository, events);
        this.membership = new GroupMembershipRepository(repository);
        this.presence = new GroupPresenceRepository(repository);
    }

    async readCourtDestinationAccess(
        group: Group,
        now: number,
        requester: 'deadline' | { readonly sessionId: string; readonly clientId: string; }
    ) {
        const destination = group.eventRoom?.destination;
        if (group.temporaryPlayerRoom || !destination || !isSameGroupRef(group, destination.room)) {
            return null;
        }
        const stored = await new RoomEventRepository(this.repository).read(destination.lobby);
        if (
            !stored ||
            requester !== 'deadline' &&
                !activeCourtLaunch(stored.value, destination)?.grants.some((grant) =>
                    grant.sessionId === requester.sessionId && grant.clientId === requester.clientId
                )
        ) {
            return null;
        }
        const deadline = await this.readTemporaryGroupDeadline({
            group,
            now,
            event: stored.value,
            expectedRevision: undefined
        });
        if (!deadline) {
            return null;
        }
        return {
            deadline,
            observations: [{ namespace: ROOM_EVENTS_NAMESPACE, key: stored.entry.key, entry: stored.entry }]
        };
    }

    async isTemporaryGroupAvailable(group: Group, now: number, expectedRevision?: number): Promise<boolean> {
        return await this.readTemporaryGroupDeadline({ group, now, expectedRevision, event: undefined }) !== null;
    }

    /** Exclusive validity of this observation. The first idle window avoids a roster read until its boundary. */
    async readTemporaryGroupDeadline(input: TemporaryGroupObservation): Promise<number | null> {
        const { group, now, expectedRevision } = input;
        const limit = group.expiresAtEpochMs ?? NEVER_EXPIRE_AT_TIMESTAMP;
        if (group.status !== 'active' || now >= limit) {
            return null;
        }
        if (group.temporaryPlayerRoom) {
            const policy = readArrivalRetention(group);
            if (!policy) {
                return null;
            }
            const firstWindow = group.created.atEpochMs + policy.reconnectGraceMs;
            if (now < firstWindow) {
                return Math.min(limit, firstWindow);
            }
            const authority = await this.readPresenceSummaryEntries(group);
            if (expectedRevision !== undefined && authority.group?.entry.revision !== expectedRevision) {
                throw new RuntimeStateWriteConflictError();
            }
            const current = authority.group?.value;
            const currentPolicy = current?.temporaryPlayerRoom ? readArrivalRetention(current) : null;
            if (!currentPolicy) {
                return null;
            }
            const empty = computeEmptyGroupLifetime(authority, currentPolicy, now);
            if (empty === 'expired') {
                return null;
            }
            // Even if the last connected player leaves now, the room retains its full return window.
            return Math.min(limit, (empty.atEpochMs ?? now) + currentPolicy.reconnectGraceMs);
        }
        if (!group.eventRoom) {
            return limit;
        }
        const destination = group.eventRoom.destination;
        const lobby = destination?.lobby ?? {
            applicationId: group.applicationId,
            workspaceId: group.workspaceId,
            groupId: group.eventRoom.lobbyGroupId
        };
        const event = input.event ?? (await new RoomEventRepository(this.repository).read(lobby))?.value;
        if (
            !event || !isSameGroupRef(lobby, event.lobby) || event.closed || event.closesAt <= now ||
            (destination
                ? !isSameGroupRef(group, destination.room) || !activeCourtLaunch(event, destination)
                : group.groupId !== lobby.groupId && !event.courts.some((court) => court.groupId === group.groupId))
        ) {
            return null;
        }
        const firstWindow = event.createdAt + event.emptyReturnWindowMs;
        if (now < firstWindow) {
            return Math.min(limit, event.closesAt, firstWindow);
        }
        const { dueAt } = await readRoomEventLifetime(this, event);
        return now < dueAt ? Math.min(limit, dueAt) : null;
    }

    /** Both competitors of the tournament match being played in the room, or null when it holds none. */
    async readPlayingCompetitors(ref: GroupRef): Promise<readonly string[] | null> {
        const match = await new TournamentResultRepository(this.repository).readRoom(ref);
        return match?.attempt?.status === 'playing' ? match.binding.principalIds : null;
    }

    async readLifecyclePolicy(ref: GroupRef): Promise<GroupLifecyclePolicyRead> {
        return await new GroupLifecyclePolicyRepository(this.repository).readPolicy(ref);
    }

    async insertGroup(group: Group): Promise<RuntimeStateConditionalWriteResult> {
        return await this.aggregate.insertGroup(group);
    }

    async updateGroup(
        group: Group,
        expectedRevision: number
    ): Promise<RuntimeStateConditionalWriteResult> {
        return await this.aggregate.updateGroup(group, expectedRevision);
    }

    async advanceAuthorityFence(
        guard: GroupStateAuthorityGuard
    ): Promise<RuntimeStateConditionalWriteResult> {
        return await this.aggregate.advanceAuthorityFence(guard);
    }

    async putGroup(group: Group): Promise<void> {
        await this.aggregate.putGroup(group);
    }

    async removeGroup(ref: GroupRef): Promise<void> {
        await this.aggregate.removeGroup(ref);
    }

    async putMember(member: GroupMember): Promise<void> {
        await this.membership.putMember(member);
    }

    async removeMember(ref: GroupRef & Readonly<{ principalId: string; }>): Promise<void> {
        await this.membership.removeMember(ref);
    }

    async putPresenceSession(session: GroupPresenceSession): Promise<void> {
        await this.presence.putPresenceSession(session);
    }

    async insertPresence(session: GroupPresenceSession): Promise<RuntimeStateConditionalWriteResult> {
        return await this.presence.insertPresence(session);
    }

    async updatePresence(
        session: GroupPresenceSession,
        expectedRevision: number
    ): Promise<RuntimeStateConditionalWriteResult> {
        return await this.presence.updatePresence(session, expectedRevision);
    }

    async deletePresence(
        ref: GroupRef & Readonly<{ sessionId: string; }>,
        expectedRevision: number
    ): Promise<RuntimeStateConditionalDeleteResult> {
        return await this.presence.deletePresence(ref, expectedRevision);
    }

    async insertPresenceAdmission(
        admission: GroupPresenceAdmission
    ): Promise<RuntimeStateConditionalWriteResult> {
        return await this.presence.insertPresenceAdmission(admission);
    }

    async updatePresenceAdmission(
        admission: GroupPresenceAdmission,
        expectedRevision: number
    ): Promise<RuntimeStateConditionalWriteResult> {
        return await this.presence.updatePresenceAdmission(admission, expectedRevision);
    }

    async removePresenceSession(ref: GroupRef & Readonly<{ sessionId: string; }>): Promise<void> {
        await this.presence.removePresenceSession(ref);
    }

    async insertPresenceSummary(
        summary: GroupPresenceSummary
    ): Promise<RuntimeStateConditionalWriteResult> {
        return await this.presence.insertPresenceSummary(summary);
    }

    async updatePresenceSummary(
        summary: GroupPresenceSummary,
        expectedRevision: number
    ): Promise<RuntimeStateConditionalWriteResult> {
        return await this.presence.updatePresenceSummary(summary, expectedRevision);
    }

    async appendEvent(event: GroupEvent): Promise<void> {
        await this.aggregate.appendEvent(event);
    }

    async listEvents(ref: GroupRef): Promise<readonly GroupEvent[]> {
        return await this.aggregate.listEvents(ref);
    }

    async readEvent(ref: GroupRef, eventId: string): Promise<GroupEvent | undefined> {
        return await this.aggregate.readEvent(ref, eventId);
    }

    async listRecentEvents(
        ref: GroupRef,
        query: StateEventListQuery = {}
    ): Promise<readonly GroupEvent[]> {
        return await this.aggregate.listRecentEvents(ref, query);
    }

    async listEventPage(
        ref: GroupRef,
        query: StateEventListQuery = {}
    ): Promise<StateEventPage<GroupEvent>> {
        return await this.aggregate.listEventPage(ref, query);
    }
}
