import { type IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type {
    AuthenticatedGroupMutationEnqueue,
    GroupConnectAppInboxPayload,
    GroupReconfigureAppInboxPayload
} from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-contracts.ts';
import type {
    GroupStateInboxDurableResult
} from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-result.ts';
import type { GroupStateInboxService } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-service.ts';
import type { GroupMoveService } from '@shared-server/rallar-system/group-state/move/group-move-service.ts';
import type { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import type { GroupSessionDirectory } from '@shared-server/rallar-system/group-state/schedule/group-session-directory.ts';
import type {
    CachedGroupStateService
} from '@shared-server/rallar-system/group-state/snapshot/cached-group-state-service.ts';
import type { RtcRttRepository } from '@shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-repository.ts';
import type { StateEventRetention } from '@shared-server/rallar-system/state-events/retention/state-event-retention.ts';
import type {
    StateSyncCacheHydrationInput,
    StateSyncCacheHydrationResult
} from '@shared-server/rallar-system/state-sync/state-sync-cache-hydration.ts';
import type { ChangeGroupSessionRequest } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { GuestEventPolicy, TemporaryRoomPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';
import type { GroupStateSnapshotReadOptions, StateSnapshotReadResult } from '@shared/api/state-snapshot-read.ts';
import type {
    AcceptGroupInviteRequest,
    AppointGroupDirectorRequest,
    BanGroupMemberRequest,
    ConnectGroupPresenceSessionRequest,
    CreateGroupInviteRequest,
    CreateGroupRequest,
    DisconnectGroupPresenceSessionRequest,
    DrainGroupPresenceSessionRequest,
    GrantGroupPublicationRequest,
    HeartbeatGroupPresenceSessionRequest,
    JoinGroupRequest,
    MutationActorInput,
    RemoveGroupMemberRequest,
    RevokeGroupInviteRequest,
    RevokeGroupPublicationRequest,
    RotateGroupJoinCodeRequest,
    SetGroupMemberRoleRequest,
    StateScope,
    SubscribeGroupTopicRequest,
    TransferGroupOwnershipRequest,
    UnbanGroupMemberRequest,
    UnsubscribeGroupTopicRequest,
    UpdateGroupRequest,
    UpsertGroupMemberRequest
} from '@shared/api/state-types.ts';
import type { GroupAdmissionQuota } from '../services/group-admission-rate-limit.ts';

export type GroupStateRouteService = Pick<
    CachedGroupStateService,
    | 'listSnapshots'
    | 'listSnapshotsForPrincipal'
    | 'readSnapshot'
    | 'listEvents'
    | 'listRecentEvents'
    | 'listEventPage'
    | 'readCurrentSnapshot'
    | 'readGroupSessionTopicSubscriptions'
>;

export type GroupStateRouteAuthSession = Pick<
    IssuedAuthSession,
    | 'clientId'
    | 'sessionId'
    | 'accessToken'
    | 'issuedAtEpochMs'
    | 'expiresAtEpochMs'
    | 'username'
>;

interface GroupStateRouteCommandInputBase {
    readonly authSession: GroupStateRouteAuthSession;
    readonly scope: StateScope;
    readonly traceId: string;
}

type GroupStateRouteRequestWithId<T> = T & Readonly<{ requestId: string; }>;

export type GroupStateRouteCommandInput =
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'change-group-session';
            groupId: string;
            request: ChangeGroupSessionRequest & Readonly<{ requestId: string; }>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'create-group';
            request: GroupStateRouteRequestWithId<CreateGroupRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'update-group';
            groupId: string;
            request: GroupStateRouteRequestWithId<UpdateGroupRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'appoint-group-director';
            groupId: string;
            request: GroupStateRouteRequestWithId<AppointGroupDirectorRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'plan-group-layout';
            groupId: string;
            request: GroupStateRouteRequestWithId<MutationActorInput>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'connect-group';
            groupId: string;
            request: GroupStateRouteRequestWithId<GroupConnectAppInboxPayload['request']>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'activate-group';
            groupId: string;
            request: GroupStateRouteRequestWithId<MutationActorInput>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'reconfigure-group';
            groupId: string;
            request: GroupStateRouteRequestWithId<GroupReconfigureAppInboxPayload['request']>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'pause-group-transport';
            groupId: string;
            request: GroupStateRouteRequestWithId<MutationActorInput>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'resume-group-transport';
            groupId: string;
            request: GroupStateRouteRequestWithId<MutationActorInput>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'reset-group-formation';
            groupId: string;
            request: GroupStateRouteRequestWithId<MutationActorInput>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'start-group-formation';
            groupId: string;
            request: GroupStateRouteRequestWithId<MutationActorInput>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'join-group';
            groupId: string;
            request: GroupStateRouteRequestWithId<JoinGroupRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'accept-group-invite';
            groupId: string;
            request: GroupStateRouteRequestWithId<AcceptGroupInviteRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'rotate-group-join-code';
            groupId: string;
            request: GroupStateRouteRequestWithId<RotateGroupJoinCodeRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'create-group-invite';
            groupId: string;
            principalId: string;
            request: GroupStateRouteRequestWithId<CreateGroupInviteRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'revoke-group-invite';
            groupId: string;
            principalId: string;
            request: GroupStateRouteRequestWithId<RevokeGroupInviteRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'grant-group-admission';
            groupId: string;
            principalId: string;
            request: GroupStateRouteRequestWithId<MutationActorInput>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'decline-group-admission';
            groupId: string;
            principalId: string;
            request: GroupStateRouteRequestWithId<MutationActorInput>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'remove-group-member';
            groupId: string;
            principalId: string;
            request: GroupStateRouteRequestWithId<RemoveGroupMemberRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'ban-group-member';
            groupId: string;
            principalId: string;
            request: GroupStateRouteRequestWithId<BanGroupMemberRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'unban-group-member';
            groupId: string;
            principalId: string;
            request: GroupStateRouteRequestWithId<UnbanGroupMemberRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'set-group-member-role';
            groupId: string;
            principalId: string;
            request: GroupStateRouteRequestWithId<SetGroupMemberRoleRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'grant-group-publication';
            groupId: string;
            principalId: string;
            request: GroupStateRouteRequestWithId<GrantGroupPublicationRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'revoke-group-publication';
            groupId: string;
            principalId: string;
            request: GroupStateRouteRequestWithId<RevokeGroupPublicationRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'transfer-group-ownership';
            groupId: string;
            request: GroupStateRouteRequestWithId<TransferGroupOwnershipRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'upsert-group-member';
            groupId: string;
            principalId: string;
            request: GroupStateRouteRequestWithId<UpsertGroupMemberRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'connect-group-presence';
            groupId: string;
            sessionId: string;
            request: GroupStateRouteRequestWithId<ConnectGroupPresenceSessionRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'heartbeat-group-presence';
            groupId: string;
            sessionId: string;
            request: GroupStateRouteRequestWithId<HeartbeatGroupPresenceSessionRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'drain-group-presence';
            groupId: string;
            sessionId: string;
            request: GroupStateRouteRequestWithId<DrainGroupPresenceSessionRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'disconnect-group-presence';
            groupId: string;
            sessionId: string;
            request: GroupStateRouteRequestWithId<DisconnectGroupPresenceSessionRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'subscribe-group-topic';
            groupId: string;
            sessionId: string;
            request: GroupStateRouteRequestWithId<SubscribeGroupTopicRequest>;
        }>
    )
    | (
        & GroupStateRouteCommandInputBase
        & Readonly<{
            operation: 'unsubscribe-group-topic';
            groupId: string;
            sessionId: string;
            request: GroupStateRouteRequestWithId<UnsubscribeGroupTopicRequest>;
        }>
    );

export type WriteGroupAppInbox = (
    authority: GroupStateRouteAuthSession,
    enqueue: AuthenticatedGroupMutationEnqueue
) => Promise<GroupStateInboxDurableResult>;

export interface GroupStateRouteRequest {
    header(name: string): string | undefined;
}

export interface GroupStateRouteScopeRequest {
    param(key: 'applicationId' | 'workspaceId'): string;
}

export interface GroupStateRouteScopeContext {
    readonly req: GroupStateRouteScopeRequest;
}

export interface GroupStateRouteDependencies {
    readonly isTemporaryGroupAvailable: GroupStateRepository['isTemporaryGroupAvailable'];
    readonly readLobbyOccupancy: GroupStateRepository['readLobbyOccupancy'];
    readonly findGroupCheckpointEntry: GroupStateRepository['findGroupCheckpointEntry'];
    readonly sessionDirectory: Pick<GroupSessionDirectory, 'read' | 'listForPrincipal'>;
    readonly groupStateService: GroupStateRouteService;
    readonly rtcRttRepository: Pick<RtcRttRepository, 'listMeasurementEntriesForEndpoints'>;
    readonly requireApiAuthSession: (
        request: GroupStateRouteRequest
    ) => Promise<GroupStateRouteAuthSession>;
    readonly writeGroupAppInbox: WriteGroupAppInbox;
    readonly guestTransferWindowMsByApplication: Readonly<Record<string, number>>;
    readonly guestBookingByApplication: Readonly<Record<string, boolean>>;
    readonly guestEventPolicies: Readonly<Record<string, GuestEventPolicy>>;
    readonly createGuestEvent: Pick<
        import('@shared-server/rallar-system/room-events/temporary-event-service.ts').TemporaryEventService[
            'createGuest'
        ],
        'submit'
    >;
    readonly temporaryRoomPolicies: Readonly<Record<string, TemporaryRoomPolicy>>;
    readonly writeGuestBooking: GroupStateInboxService['writeGuestBookingUntilCompletion'];
    readonly writeTemporaryRoomCreation: GroupStateInboxService['writeTemporaryGroupCreationUntilCompletion'];
    readonly writeGuestAdmission: GroupStateInboxService['writeGuestAdmissionUntilCompletion'];
    readonly writeQuickJoin: GroupStateInboxService['writeQuickJoinUntilCompletion'];
    readonly writeGroupMove: GroupStateInboxService['writeGroupMoveUntilCompletion'];
    readonly listGroupMoves: GroupMoveService['listForPrincipal'];
    readonly groupAdmissionQuota: GroupAdmissionQuota;
    readonly strictReadAuthorization: boolean;
    readonly groupDefaultMaxMembers: number | null;
    readonly stateEventRetention: StateEventRetention.Limits;
    readonly nowEpochMs: () => number;
    readonly hydrateStateSyncSnapshotCaches: (
        input: StateSyncCacheHydrationInput
    ) => Promise<StateSyncCacheHydrationResult>;
    readonly findStateSyncGroupSnapshot: (ref: GroupRef) => GroupSnapshot | undefined;
    readonly readGroupSnapshot: (
        ref: GroupRef,
        options: GroupStateSnapshotReadOptions & Readonly<{ strictMode?: boolean; }>
    ) => Promise<StateSnapshotReadResult<GroupSnapshot>>;
}

export function toGroupStateRouteScope(
    context: GroupStateRouteScopeContext
): StateScope {
    return {
        applicationId: context.req.param('applicationId'),
        workspaceId: context.req.param('workspaceId')
    };
}
