import type { RoomDocumentAdvance } from './room-directors/room-document-advance.ts';
import type { RoomDirectorSuccession } from './room-directors/room-director-succession-record.ts';
import type { RoomLobby } from './room-lobbies/room-lobby.ts';
import type { ApiJsonObject } from './api-json-value.ts';
import type {
    ClientInstanceStatus,
    ClientPlatform,
    ClientPresenceState,
    ClientPrincipalStatus,
    ClientTransport
} from './client-types.ts';
import { requireExactKeys, requireRecord, requireString } from './exact-object-decoding.ts';
import type { GroupDirectoryListing } from './group-directory/group-directory-listing.ts';
import type { GroupLayoutIdentity } from './group-lifecycle/group-layout-identity.ts';
import type { GroupLifecyclePolicyInput } from './group-lifecycle/group-lifecycle-policy.ts';
import type { GroupPublicationTopicGrants } from './group-publication/group-publication-grants.ts';
import type { GroupRetentionIntent } from './group-retention.ts';
import type {
    Group,
    GroupJoinMode,
    GroupMemberStatus,
    GroupPresencePublicationKey,
    GroupRef,
    GroupRole,
    GroupSnapshot,
    GroupStatus
} from './group-types.ts';
import type { RoomClockMutation } from './group-deadlines/room-clock.ts';
import type { RoomDeadlineChange } from './group-deadlines/room-deadline.ts';
import { assertValidRallarRouteId } from './rallar-validation.ts';

export const DEFAULT_STATE_APPLICATION_ID = 'rallar-server';
export const DEFAULT_STATE_WORKSPACE_ID = 'default';

/** The application/workspace projection of a scoped group identity. */
export type StateScope = Pick<GroupRef, 'applicationId' | 'workspaceId'>;

export function decodeStateScope(value: unknown): StateScope {
    const scope = requireRecord(value, 'State scope');
    requireExactKeys(scope, ['applicationId', 'workspaceId'], 'State scope');
    requireString(scope.applicationId, 'State application');
    requireString(scope.workspaceId, 'State workspace');
    return {
        applicationId: assertValidRallarRouteId(scope.applicationId),
        workspaceId: assertValidRallarRouteId(scope.workspaceId)
    };
}

export interface MutationActorInput {
    readonly actorPrincipalId?: string;
    readonly actorSessionId?: string;
    readonly reason?: string;
    readonly requestId?: string;
}

export interface UpsertClientPrincipalRequest extends MutationActorInput {
    readonly username: string;
    readonly displayName?: string;
    readonly avatarUrl?: string;
    readonly status?: ClientPrincipalStatus;
    readonly authProvider?: string;
    readonly externalSubjectId?: string;
    readonly roles?: readonly string[];
    readonly metadata?: ApiJsonObject;
    readonly lastSeenAtEpochMs?: number;
}

export interface UpsertClientInstanceRequest extends MutationActorInput {
    readonly status?: ClientInstanceStatus;
    readonly platform?: ClientPlatform;
    readonly deviceLabel?: string;
    readonly appVersion?: string;
    readonly userAgent?: string;
    readonly capabilities?: readonly string[];
}

export interface ConnectClientSessionRequest extends MutationActorInput {
    readonly generationId: string;
    readonly presenceState?: ClientPresenceState;
    readonly transport?: ClientTransport;
    readonly connectionId?: string;
    readonly authenticatedAtEpochMs?: number;
    readonly connectedAtEpochMs?: number;
    readonly lastHeartbeatAtEpochMs?: number;
    readonly expiresAtEpochMs?: number;
}

export interface HeartbeatClientSessionRequest extends MutationActorInput {
    readonly generationId: string;
    readonly presenceState?: ClientPresenceState;
    readonly lastHeartbeatAtEpochMs?: number;
    readonly expiresAtEpochMs?: number;
}

export interface DisconnectClientSessionRequest extends MutationActorInput {
    readonly generationId: string;
    readonly disconnectedAtEpochMs?: number;
    readonly lastHeartbeatAtEpochMs?: number;
    readonly expiresAtEpochMs?: number;
}

export interface CreateGroupRequest extends MutationActorInput {
    readonly roomLobby?: RoomLobby.Policy | null;
    readonly groupId: string;
    readonly slug?: string;
    readonly displayName: string;
    readonly description?: string;
    readonly kind: Group['kind'];
    readonly joinMode?: GroupJoinMode;
    readonly directoryListing?: GroupDirectoryListing;
    readonly retention?: GroupRetentionIntent;
    /** Creates a scheduled room; lobby and reservation windows are server policy. */
    readonly scheduledStartAtEpochMs?: number;
    readonly guestBooking?: boolean;
    readonly liveStandby?: boolean;
    readonly maxMembers?: number;
    readonly maxSpectators?: number;
    readonly maxSessionsPerMember?: number;
    readonly metadata?: ApiJsonObject;
    readonly createdByPrincipalId: string;
    readonly expiresAtEpochMs?: number;
    readonly purgeAfterEpochMs?: number;
    readonly lifecyclePolicy?: GroupLifecyclePolicyInput;
    /** The creator's own initial grant (D494); absence means the creator holds none. */
    readonly publicationGrants?: GroupPublicationTopicGrants;
}

export interface UpdateGroupRequest extends MutationActorInput {
    /** Lowercase SHA-256 hex digest of a new random invitation secret. Only the room owner may rotate it. */
    readonly guestInvitationVerifier?: string;
    readonly roomLobby?: RoomLobby.Mutation;
    readonly roomDocumentAdvance?: RoomDocumentAdvance;
    readonly roomClock?: RoomClockMutation;
    readonly roomDeadline?: RoomDeadlineChange;
    readonly slug?: string;
    readonly displayName?: string;
    readonly description?: string;
    readonly kind?: Group['kind'];
    readonly status?: GroupStatus;
    readonly joinMode?: GroupJoinMode;
    readonly directoryListing?: GroupDirectoryListing;
    readonly maxMembers?: number;
    readonly maxSpectators?: number;
    readonly maxSessionsPerMember?: number;
    readonly metadata?: ApiJsonObject;
    readonly expiresAtEpochMs?: number;
    readonly emptySinceEpochMs?: number;
    readonly purgeAfterEpochMs?: number;
}

/** `connect` names the exact planned layout it dials (product decision 32). */
export interface GroupConnectRequest extends MutationActorInput {
    readonly expectedFormationEpoch: number;
    readonly expectedLayout: GroupLayoutIdentity;
}

export interface AppointGroupDirectorRequest extends MutationActorInput {
    readonly succession?: RoomDirectorSuccession.Command;
    readonly heartbeatTtlMs?: number;
}

export interface JoinGroupRequest extends MutationActorInput {
    readonly participation?: 'player' | 'spectator';
    readonly inviteToken?: string;
    readonly joinCode?: string;
}

export interface CreateGroupInviteRequest extends MutationActorInput {
    readonly invitationExpiresAtEpochMs?: number;
}

export interface RevokeGroupInviteRequest extends MutationActorInput {}

export interface AcceptGroupInviteRequest extends MutationActorInput {}

export interface RotateGroupJoinCodeRequest extends MutationActorInput {
    readonly joinCode?: string;
    readonly expiresAtEpochMs?: number;
}

export interface GroupJoinCodeResponse {
    readonly joinCode: string;
    readonly expiresAtEpochMs: number;
    readonly snapshot: GroupSnapshot;
}

export interface RemoveGroupMemberRequest extends MutationActorInput {}

export interface BanGroupMemberRequest extends MutationActorInput {}

export interface UnbanGroupMemberRequest extends MutationActorInput {}

export interface SetGroupMemberRoleRequest extends MutationActorInput {
    readonly role: GroupRole;
}

export interface GrantGroupPublicationRequest extends MutationActorInput {
    readonly topicId: string;
    readonly publish: boolean;
    readonly subscribe: boolean;
}

export interface RevokeGroupPublicationRequest extends MutationActorInput {
    readonly topicId: string;
    readonly publish: boolean;
    readonly subscribe: boolean;
}

export interface SubscribeGroupTopicRequest extends MutationActorInput {
    readonly topicId: string;
    readonly connectionGenerationId: string;
}

export interface UnsubscribeGroupTopicRequest extends MutationActorInput {
    readonly topicId: string;
    readonly connectionGenerationId: string;
}

export interface TransferGroupOwnershipRequest extends MutationActorInput {
    readonly newOwnerPrincipalId: string;
}

export interface UpsertGroupMemberRequest extends MutationActorInput {
    readonly role?: GroupRole;
    readonly status: GroupMemberStatus;
    readonly invitedByPrincipalId?: string;
    readonly invitationExpiresAtEpochMs?: number;
}

export interface ConnectGroupPresenceSessionRequest extends MutationActorInput {
    readonly principalId: string;
    readonly generationId: string;
    readonly connectionGenerationId: string;
    readonly publicationKey: GroupPresencePublicationKey | null;
    readonly connectedAtEpochMs?: number;
    readonly lastHeartbeatAtEpochMs?: number;
    readonly expiresAtEpochMs?: number;
}

export interface HeartbeatGroupPresenceSessionRequest extends MutationActorInput {
    readonly generationId: string;
    readonly publicationKey: GroupPresencePublicationKey | null;
    readonly principalId?: string;
    readonly lastHeartbeatAtEpochMs?: number;
    readonly expiresAtEpochMs?: number;
}

/** Marks the caller's own active session draining, once: the room re-plans without it before it leaves. */
export interface DrainGroupPresenceSessionRequest extends MutationActorInput {
    readonly generationId: string;
    readonly principalId?: string;
}

export interface DisconnectGroupPresenceSessionRequest extends MutationActorInput {
    readonly generationId: string;
    readonly principalId?: string;
    readonly disconnectedAtEpochMs?: number;
    readonly lastHeartbeatAtEpochMs?: number;
    readonly expiresAtEpochMs?: number;
}

export interface StateErrorResponse {
    readonly error: string;
    readonly code?: string;
    readonly message?: string;
    readonly details?: ApiJsonObject;
}
