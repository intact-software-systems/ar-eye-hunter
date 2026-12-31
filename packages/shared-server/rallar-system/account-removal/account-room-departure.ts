import type { GroupMember, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { RuntimeStateRepositoryLike } from '../../runtime-state/runtime-state-repository.ts';
import { AppInboxType } from '../app-inbox/app-inbox-contracts.ts';
import type { AppInboxFailure } from '../app-inbox/app-inbox-failure.ts';
import type { IssuedAuthSession } from '../auth/persistence/auth-session-types.ts';
import type { PersistedAuthSession } from '../auth/persistence/persisted-auth-session.ts';
import type { AuthenticatedGroupMutationEnqueue } from '../group-state/inbox/group-state-inbox-contracts.ts';
import type { GroupStateInboxService } from '../group-state/inbox/group-state-inbox-service.ts';
import { MEMBERS_NAMESPACE } from '../group-state/persistence/group-state-runtime-namespaces.ts';
import {
    decodeGroupStateMemberStorageKey,
    groupStateMemberStorageKeySuffix
} from '../group-state/persistence/membership/group-membership-storage-key.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import { toAccountRemovalAuthority } from './account-removal-session.ts';
import { isFinalRefusal } from './is-final-refusal.ts';

/** A closed account on its way out, and the administrator who removes it. */
export interface AccountDeparture {
    readonly session: PersistedAuthSession;
    readonly administrator: IssuedAuthSession;
    readonly requestId: string;
    readonly traceId: string;
}

interface RoomActor {
    readonly requestId: string;
    readonly actorPrincipalId: string;
    readonly actorSessionId: string;
}

type RoomEnvelope = Pick<AuthenticatedGroupMutationEnqueue, 'resourceId' | 'contextId' | 'senderId' | 'traceId'>;

export namespace AccountRoomDeparture {
    export interface Dependencies {
        readonly runtime: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch'>;
        readonly rooms: Readonly<{ readSnapshot(ref: GroupRef): Promise<GroupSnapshot | undefined>; }>;
        readonly inbox: Pick<
            GroupStateInboxService,
            'writeAuthenticatedGroupEntryUntilCompletion' | 'closeGroupUntilCompletion'
        >;
    }
}

/**
 * Leaves every open room of the account with the rooms' own commands. A room it owns goes to another person who plays
 * in it, and closes when there is none.
 */
export class AccountRoomDeparture {
    private readonly dependencies: AccountRoomDeparture.Dependencies;

    constructor(dependencies: AccountRoomDeparture.Dependencies) {
        this.dependencies = dependencies;
    }

    /** The rooms whose own rules let the account not leave. */
    async leave(departure: AccountDeparture): Promise<Either<AppInboxFailure, readonly GroupRef[]>> {
        const kept: GroupRef[] = [];
        for (const ref of await this.readRooms(departure.session.clientId)) {
            const snapshot = await this.dependencies.rooms.readSnapshot(ref);
            const member = snapshot?.members.find(({ principalId }) => principalId === departure.session.clientId);
            if (snapshot?.group.status !== 'active' || member?.status !== 'active') {
                continue;
            }
            const failure = member.role === 'owner'
                ? await this.leaveOwnedRoom(departure, snapshot)
                : await this.submitLeave(departure, ref);
            if (failure !== null && !isFinalRefusal(failure)) {
                return Either.ofLeft(failure);
            }
            if (failure !== null) {
                kept.push(ref);
            }
        }
        return Either.ofRight(kept);
    }

    private async leaveOwnedRoom(
        departure: AccountDeparture,
        snapshot: GroupSnapshot
    ): Promise<AppInboxFailure | null> {
        const ref = toRoomRef(snapshot.group);
        const nextOwner = resolveNextRoomOwner(snapshot.members, departure.session.clientId);
        if (nextOwner !== null) {
            const refusal = await this.submitTransfer(departure, ref, nextOwner) ??
                await this.submitLeave(departure, ref);
            if (refusal === null || !isFinalRefusal(refusal)) {
                return refusal;
            }
        }
        const closed = await this.dependencies.inbox.closeGroupUntilCompletion({
            groupRef: ref,
            requestId: toRoomRequestId(departure, ref, 'close'),
            traceId: departure.traceId
        }, departure.administrator);
        return closed.left ?? null;
    }

    private async submitTransfer(
        departure: AccountDeparture,
        ref: GroupRef,
        newOwnerPrincipalId: string
    ): Promise<AppInboxFailure | null> {
        const { groupId, ...scope } = ref;
        return await this.submit(departure, {
            ...toRoomEnvelope(departure, ref, `transfer:${newOwnerPrincipalId}`),
            type: AppInboxType.GROUP_OWNERSHIP_TRANSFER,
            topicId: AppInboxType.GROUP_OWNERSHIP_TRANSFER,
            data: {
                scope,
                groupId,
                request: { ...toRoomActor(departure, ref, `transfer:${newOwnerPrincipalId}`), newOwnerPrincipalId }
            }
        });
    }

    private async submitLeave(departure: AccountDeparture, ref: GroupRef): Promise<AppInboxFailure | null> {
        const { groupId, ...scope } = ref;
        return await this.submit(departure, {
            ...toRoomEnvelope(departure, ref, 'leave'),
            type: AppInboxType.GROUP_MEMBER_UPSERT,
            topicId: AppInboxType.GROUP_MEMBER_UPSERT,
            data: {
                scope,
                groupId,
                principalId: departure.session.clientId,
                request: { ...toRoomActor(departure, ref, 'leave'), status: 'left' }
            }
        });
    }

    private async submit(
        departure: AccountDeparture,
        enqueue: AuthenticatedGroupMutationEnqueue
    ): Promise<AppInboxFailure | null> {
        const written = await this.dependencies.inbox.writeAuthenticatedGroupEntryUntilCompletion(
            enqueue,
            toAccountRemovalAuthority(departure.session)
        );
        return written.left ?? null;
    }

    private async readRooms(clientId: string): Promise<readonly GroupRef[]> {
        const [selection] = await this.dependencies.runtime.readRuntimeStateBatch([{
            selectorId: 'memberships',
            kind: 'suffix',
            namespace: MEMBERS_NAMESPACE,
            keySuffix: groupStateMemberStorageKeySuffix(clientId)
        }]);
        return selection.entries.map(({ key }) => toRoomRef(decodeGroupStateMemberStorageKey(key)));
    }
}

/** An administrator of the room first, then who joined it first; a guest or a spectator never owns a room. */
export function resolveNextRoomOwner(members: readonly GroupMember[], leavingPrincipalId: string): string | null {
    const candidates = members.filter((member) =>
        member.principalId !== leavingPrincipalId && member.status === 'active' &&
        member.guestLease === undefined && (member.role === 'admin' || member.role === 'member')
    );
    const [next] = candidates.toSorted((left, right) =>
        Number(right.role === 'admin') - Number(left.role === 'admin') ||
        (left.joined?.atEpochMs ?? 0) - (right.joined?.atEpochMs ?? 0) ||
        (left.principalId < right.principalId ? -1 : 1)
    );
    return next?.principalId ?? null;
}

function toRoomRef({ applicationId, workspaceId, groupId }: GroupRef): GroupRef {
    return { applicationId, workspaceId, groupId };
}

function toRoomRequestId(departure: AccountDeparture, ref: GroupRef, action: string): string {
    return `account-removal-${computeSha256CanonicalJson({ requestId: departure.requestId, ref, action })}`;
}

function toRoomActor(departure: AccountDeparture, ref: GroupRef, action: string): RoomActor {
    return {
        requestId: toRoomRequestId(departure, ref, action),
        actorPrincipalId: departure.session.clientId,
        actorSessionId: departure.session.sessionId
    };
}

function toRoomEnvelope(departure: AccountDeparture, ref: GroupRef, action: string): RoomEnvelope {
    return {
        resourceId: toRoomRequestId(departure, ref, action),
        contextId: `account-removal:${computeSha256CanonicalJson({ ref, clientId: departure.session.clientId })}`,
        senderId: departure.session.clientId,
        traceId: departure.traceId
    };
}
