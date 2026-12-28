import { DEFAULT_STATE_HEARTBEAT_TTL_MSECS } from '@shared-web/browser/session/refresh-state-heartbeat.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { ClientCoMemberView } from '@shared/api/client-types.ts';
import {
    isGroupActive,
    isSessionInGroup,
    readGroupDisplayName,
    readGroupId
} from '@shared/api/group-client-views.ts';
import { ROOM_CLOCKS_METADATA_KEY } from '@shared/api/group-deadlines/room-clock.ts';
import { ROOM_DEADLINES_METADATA_KEY } from '@shared/api/group-deadlines/room-deadline.ts';
import { GROUP_DIRECTORY_LISTING_METADATA_KEY } from '@shared/api/group-directory/group-directory-listing.ts';
import { GROUP_TEXT_LIMITS } from '@shared/api/group-directory/group-text-limits.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupLifecycleCommand } from '@shared/api/group-lifecycle/group-lifecycle-commands.ts';
import type {
    GroupTopologyReconfigureLanding,
    GroupTransportState
} from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import { GROUP_RETENTION_METADATA_KEY } from '@shared/api/group-retention.ts';
import { GROUP_SESSION_SCHEDULE_METADATA_KEY } from '@shared/api/group-sessions/group-session-schedule.ts';
import { GROUP_SPECTATOR_CAPACITY_METADATA_KEY } from '@shared/api/group-spectating.ts';
import {
    toCanonicalGroupRef,
    type GroupPresencePublicationKey,
    type GroupRef,
    type GroupSnapshot
} from '@shared/api/group-types.ts';
import { ROOM_DIRECTOR_SUCCESSION_METADATA_KEY } from '@shared/api/room-directors/room-director-succession-record.ts';
import { ROOM_LOBBY_METADATA_KEY } from '@shared/api/room-lobbies/room-lobby-policy.ts';
import { ROOM_LOBBY_REGISTRATION_METADATA_KEY } from '@shared/api/room-lobbies/room-lobby-registration.ts';
import {
    isAcceptedRoomLayoutOverlay,
    isRoutedRoomLayoutOverlay
} from '@shared/repository/is-accepted-room-layout-overlay.ts';
import { toOverlayLayoutIdentity } from '@shared/repository/to-overlay-layout-identity.ts';

import type {
    AcceptStateGroupInviteBody,
    BanStateGroupMemberBody,
    ConnectStateGroupLifecycleBody,
    ConnectStateGroupPresenceSessionBody,
    CreateStateGroupBody,
    CreateStateGroupInviteBody,
    DisconnectStateGroupPresenceSessionBody,
    GrantStateGroupPublicationBody,
    JoinStateGroupBody,
    ReconfigureStateGroupLifecycleBody,
    RemoveStateGroupMemberBody,
    RevokeStateGroupInviteBody,
    RotateStateGroupJoinCodeBody,
    SetStateGroupMemberRoleBody,
    TransferStateGroupOwnershipBody,
    TransitionStateGroupLifecycleBody,
    UnbanStateGroupMemberBody,
    UpdateStateGroupBody,
    UpsertStateGroupMemberBody
} from '../api/state-mutation-http-contracts.ts';

import type { RallarCreateRoomInput, RallarRoomState, RallarRoomSummary } from './rallar-room-contracts.ts';
import { toRoomTopicGrants } from './topic-grants/room-topic-roles.ts';

export type {
    GroupEvent,
    GroupEventType,
    GroupJoinMode,
    GroupMember,
    GroupMemberStatus,
    GroupRef,
    GroupRole,
    GroupSnapshot,
    GroupStateCausalRevision,
    GroupStatus
} from '@shared/api/group-types.ts';
export type { StateEventCursor, StateEventPage } from '@shared/api/state-event-types.ts';
export type { GroupJoinCodeResponse, StateScope } from '@shared/api/state-types.ts';
export type {
    BanStateGroupMemberBody,
    CreateStateGroupBody,
    CreateStateGroupInviteBody,
    RemoveStateGroupMemberBody,
    RevokeStateGroupInviteBody,
    RotateStateGroupJoinCodeBody,
    SetStateGroupMemberRoleBody,
    TransferStateGroupOwnershipBody,
    UnbanStateGroupMemberBody,
    UpdateStateGroupBody
} from '../api/state-mutation-http-contracts.ts';

export interface BrowserRoomTransportTarget {
    readonly transportState?: GroupTransportState;
    readonly acceptedLayoutIdentity?: GroupLayoutIdentity;
    readonly acceptedLayoutCoversCurrentPresence: boolean;
    /** The neighbours of the layout the session routes over, whose lanes a wait for the room waits for. */
    readonly peerIds: readonly string[];
    /** Whom a send to the room goes to: those, and the neighbours of the replaced layouts still served (D1439). */
    readonly sendPeerIds: readonly string[];
}

export interface ResolveBrowserRoomTransportTargetInput {
    readonly sessionId: string | undefined;
    readonly snapshot: GroupSnapshot | undefined;
    readonly acceptedOverlay: OverlayInfo | undefined;
    /** The connected neighbours of the replaced layouts the session still serves. */
    readonly replacedNeighborPeerIds: readonly string[];
}

export function resolveBrowserRoomTransportTarget(
    input: ResolveBrowserRoomTransportTargetInput
): BrowserRoomTransportTarget {
    if (
        !input.sessionId ||
        !input.snapshot ||
        !isGroupActive(input.snapshot) ||
        !isSessionInGroup(input.snapshot, input.sessionId)
    ) {
        return { acceptedLayoutCoversCurrentPresence: false, peerIds: [], sendPeerIds: [] };
    }

    const acceptedOverlay = input.acceptedOverlay;
    const hasAcceptedLayout = isAcceptedRoomLayoutOverlay(acceptedOverlay, input.snapshot.group);
    const isRouted = isRoutedRoomLayoutOverlay(acceptedOverlay, input.snapshot.group);
    const acceptedLayoutIdentity = hasAcceptedLayout
        ? toOverlayLayoutIdentity(acceptedOverlay)
        : undefined;
    const activeSessionIds = new Set(input.snapshot.activeSessions.map((session) => session.sessionId));
    const toActivePeerIds = (peerIds: readonly string[]) =>
        [...new Set(peerIds)].filter((peerId) => peerId !== input.sessionId && activeSessionIds.has(peerId));
    const neighborPeerIds = isRouted ? acceptedOverlay.nextHopSessionIds : [];
    return {
        transportState: input.snapshot.group.transportState,
        ...(acceptedLayoutIdentity === undefined ? {} : { acceptedLayoutIdentity }),
        acceptedLayoutCoversCurrentPresence: acceptedLayoutIdentity?.presenceRevision ===
            input.snapshot.causalRevision.presenceRevision,
        peerIds: toActivePeerIds(neighborPeerIds),
        sendPeerIds: toActivePeerIds([...neighborPeerIds, ...input.replacedNeighborPeerIds])
    };
}

export interface RoomCreateGroupStateFields extends
    Pick<
        RallarCreateRoomInput,
        | 'displayName'
        | 'description'
        | 'joinMode'
        | 'directoryListing'
        | 'retention'
        | 'roomLobby'
        | 'maxMembers'
        | 'maxSpectators'
        | 'maxSessionsPerMember'
        | 'metadata'
        | 'expiresAtEpochMs'
        | 'purgeAfterEpochMs'
        | 'lifecyclePolicy'
    > {}

export interface RoomJoinGroupStateFields {
    readonly participation?: 'player' | 'spectator';
    readonly inviteToken?: string;
    readonly joinCode?: string;
}

interface RoomGroupStateMutationActorInput {
    readonly actorPrincipalId: string;
    readonly actorSessionId: string;
}
interface RoomGroupStateRequestInput<TRequest> extends RoomGroupStateMutationActorInput {
    readonly request: TRequest;
}
export interface ToCreateGroupStateRequestInput extends RoomGroupStateMutationActorInput {
    readonly groupId: string;
    readonly room: RoomCreateGroupStateFields;
}
export interface ToUpdateGroupStateRequestInput extends RoomGroupStateMutationActorInput {
    readonly request: UpdateStateGroupBody;
}
export interface ToJoinGroupStateRequestInput extends RoomGroupStateMutationActorInput {
    readonly room: RoomJoinGroupStateFields;
}
export interface ToRoomLifecycleGroupStateRequestInput
    extends RoomGroupStateRequestInput<Omit<UpdateStateGroupBody, 'status'>> {
    readonly status: 'archived' | 'deleted';
}
export interface ToRoomMetadataGroupStateRequestInput extends RoomGroupStateMutationActorInput {
    readonly currentMetadata: ApiJsonObject;
    readonly patch: ApiJsonObject;
}
interface RoomGroupStateMutationAuditFields {
    readonly reason?: string;
}
export interface ToConnectRoomPresenceGroupStateRequestInput extends RoomGroupStateMutationActorInput {
    readonly principalId: string;
    readonly generationId: string;
    readonly connectionGenerationId: string;
    readonly publicationKey: GroupPresencePublicationKey | null;
    readonly expiresAtEpochMs: number;
}

export interface ToDisconnectRoomPresenceGroupStateRequestInput extends RoomGroupStateMutationActorInput {
    readonly principalId: string;
    readonly generationId: string;
}

/** The six commands whose lifecycle body carries nothing beyond the audit fields. */
export type RoomFormationTransitionCommandName = Exclude<GroupLifecycleCommand, 'connect' | 'reconfigure'>;

export type RoomFormationCommand =
    | Readonly<{ command: RoomFormationTransitionCommandName; }>
    | Readonly<{
        command: 'connect';
        expectedFormationEpoch: number;
        expectedLayout: GroupLayoutIdentity;
    }>
    | Readonly<{ command: 'reconfigure'; landing: GroupTopologyReconfigureLanding | undefined; }>;

/** The lifecycle route a command posts to, paired with the body that route's OpenAPI schema declares. */
export type RoomFormationGroupStateRequest =
    | Readonly<{ command: RoomFormationTransitionCommandName; body: TransitionStateGroupLifecycleBody; }>
    | Readonly<{ command: 'connect'; body: ConnectStateGroupLifecycleBody; }>
    | Readonly<{ command: 'reconfigure'; body: ReconfigureStateGroupLifecycleBody; }>;

export interface ToRoomFormationGroupStateRequestInput {
    readonly command: RoomFormationCommand;
    readonly reason: string | undefined;
}

export interface ToRallarRoomSummaryInput {
    readonly snapshot: GroupSnapshot;
    readonly sessionId?: string;
    readonly currentRoomRef?: GroupRef;
}

export interface ToRallarRoomStateInput {
    readonly groupSnapshots: readonly GroupSnapshot[];
    readonly clientViews: readonly ClientCoMemberView[];
    readonly sessionId?: string;
    readonly currentRoomRef?: GroupRef;
    readonly currentRoom?: GroupSnapshot;
    /** The room to show while there is no current one (D1363). */
    readonly keptRoom?: GroupSnapshot;
}

export function toCreateGroupStateRequest(
    input: ToCreateGroupStateRequestInput
): CreateStateGroupBody {
    const { room } = input;
    return {
        groupId: input.groupId,
        ...toRoomSlugField(room.displayName),
        displayName: room.displayName,
        kind: 'room',
        ...(room.description === undefined ? {} : { description: room.description }),
        joinMode: room.joinMode ?? 'invite-only',
        ...(room.directoryListing === undefined ? {} : { directoryListing: room.directoryListing }),
        ...(room.retention === undefined ? {} : { retention: room.retention }),
        ...(room.roomLobby === undefined ? {} : { roomLobby: room.roomLobby }),
        ...(room.maxMembers === undefined ? {} : { maxMembers: room.maxMembers }),
        ...(room.maxSpectators === undefined ? {} : { maxSpectators: room.maxSpectators }),
        ...(room.maxSessionsPerMember === undefined
            ? {}
            : { maxSessionsPerMember: room.maxSessionsPerMember }),
        createdByPrincipalId: input.actorPrincipalId,
        actorPrincipalId: input.actorPrincipalId,
        actorSessionId: input.actorSessionId,
        metadata: room.metadata ?? {},
        ...(room.expiresAtEpochMs === undefined ? {} : { expiresAtEpochMs: room.expiresAtEpochMs }),
        ...(room.purgeAfterEpochMs === undefined ? {} : { purgeAfterEpochMs: room.purgeAfterEpochMs }),
        ...(room.lifecyclePolicy === undefined ? {} : { lifecyclePolicy: room.lifecyclePolicy })
    };
}

export function toUpdateGroupStateRequest(
    input: ToUpdateGroupStateRequestInput
): UpdateStateGroupBody {
    return {
        ...toRoomUpdateFields(input.request),
        ...toActorRequest(input)
    };
}

export function toJoinGroupStateRequest(input: ToJoinGroupStateRequestInput): JoinStateGroupBody {
    return {
        ...(input.room.inviteToken === undefined ? {} : { inviteToken: input.room.inviteToken }),
        ...(input.room.joinCode === undefined ? {} : { joinCode: input.room.joinCode }),
        ...(input.room.participation === undefined ? {} : { participation: input.room.participation }),
        ...toActorRequest(input)
    };
}

export function toRoomLifecycleGroupStateRequest(
    input: ToRoomLifecycleGroupStateRequestInput
): UpdateStateGroupBody {
    return {
        ...toRoomUpdateFields(input.request),
        status: input.status,
        ...toActorRequest(input)
    };
}

// The appointment itself has separate resignation semantics when omitted from a replacement.
const serverOwnedRoomMetadata = new Map<string, string>([
    [ROOM_CLOCKS_METADATA_KEY, 'rooms.changeClock'],
    [ROOM_DEADLINES_METADATA_KEY, 'rooms.setDeadline'],
    [ROOM_LOBBY_METADATA_KEY, 'lobby.configure'],
    [ROOM_LOBBY_REGISTRATION_METADATA_KEY, 'lobby.setRegistrationCutoff'],
    [ROOM_DIRECTOR_SUCCESSION_METADATA_KEY, 'rooms.changeDirector'],
    [GROUP_SESSION_SCHEDULE_METADATA_KEY, 'the room schedule commands'],
    [GROUP_RETENTION_METADATA_KEY, 'room creation retention options'],
    [GROUP_DIRECTORY_LISTING_METADATA_KEY, 'rooms.update with directoryListing'],
    [GROUP_SPECTATOR_CAPACITY_METADATA_KEY, 'rooms.update with maxSpectators']
]);

/** A top-level `null` in the patch removes its key, as a JSON merge patch does; any other value replaces it. */
export function toRoomMetadataGroupStateRequest(
    input: ToRoomMetadataGroupStateRequestInput
): UpdateStateGroupBody {
    const merged = { ...input.currentMetadata, ...input.patch };
    for (const [key, operation] of serverOwnedRoomMetadata) {
        if (Object.hasOwn(input.patch, key)) {
            throw new TypeError(`Use ${operation} to change ${key}.`);
        }
        delete merged[key];
    }
    return {
        metadata: Object.fromEntries(
            Object.entries(merged).filter(([key, value]) => value !== null || !Object.hasOwn(input.patch, key))
        ),
        ...toActorRequest(input)
    };
}

export function toCreateRoomInviteGroupStateRequest(
    input: RoomGroupStateRequestInput<CreateStateGroupInviteBody>
): CreateStateGroupInviteBody {
    return {
        ...(input.request.invitationExpiresAtEpochMs === undefined
            ? {}
            : { invitationExpiresAtEpochMs: input.request.invitationExpiresAtEpochMs }),
        ...toMutationAuditFields(input.request),
        ...toActorRequest(input)
    };
}

export function toAcceptRoomInviteGroupStateRequest(
    input: RoomGroupStateMutationActorInput
): AcceptStateGroupInviteBody {
    return toActorRequest(input);
}

export function toRevokeRoomInviteGroupStateRequest(
    input: RoomGroupStateRequestInput<RevokeStateGroupInviteBody>
): RevokeStateGroupInviteBody {
    return {
        ...toMutationAuditFields(input.request),
        ...toActorRequest(input)
    };
}

export function toRotateRoomJoinCodeGroupStateRequest(
    input: RoomGroupStateRequestInput<RotateStateGroupJoinCodeBody>
): RotateStateGroupJoinCodeBody {
    return {
        ...(input.request.joinCode === undefined ? {} : { joinCode: input.request.joinCode }),
        ...(input.request.expiresAtEpochMs === undefined
            ? {}
            : { expiresAtEpochMs: input.request.expiresAtEpochMs }),
        ...toMutationAuditFields(input.request),
        ...toActorRequest(input)
    };
}

export function toRemoveRoomMemberGroupStateRequest(
    input: RoomGroupStateRequestInput<RemoveStateGroupMemberBody>
): RemoveStateGroupMemberBody {
    return {
        ...toMutationAuditFields(input.request),
        ...toActorRequest(input)
    };
}

export function toBanRoomMemberGroupStateRequest(
    input: RoomGroupStateRequestInput<BanStateGroupMemberBody>
): BanStateGroupMemberBody {
    return {
        ...toMutationAuditFields(input.request),
        ...toActorRequest(input)
    };
}

export function toUnbanRoomMemberGroupStateRequest(
    input: RoomGroupStateRequestInput<UnbanStateGroupMemberBody>
): UnbanStateGroupMemberBody {
    return {
        ...toMutationAuditFields(input.request),
        ...toActorRequest(input)
    };
}

export function toSetRoomMemberRoleGroupStateRequest(
    input: RoomGroupStateRequestInput<SetStateGroupMemberRoleBody>
): SetStateGroupMemberRoleBody {
    return {
        role: input.request.role,
        ...toMutationAuditFields(input.request),
        ...toActorRequest(input)
    };
}

/** A grant and a revoke carry the same fields: each true permission is the one the change adds or removes. */
export function toRoomTopicGrantGroupStateRequest(
    input: RoomGroupStateRequestInput<GrantStateGroupPublicationBody>
): GrantStateGroupPublicationBody {
    return {
        topicId: input.request.topicId,
        publish: input.request.publish,
        subscribe: input.request.subscribe,
        ...toMutationAuditFields(input.request),
        ...toActorRequest(input)
    };
}

export function toTransferRoomOwnershipGroupStateRequest(
    input: RoomGroupStateRequestInput<TransferStateGroupOwnershipBody>
): TransferStateGroupOwnershipBody {
    return {
        newOwnerPrincipalId: input.request.newOwnerPrincipalId,
        ...toMutationAuditFields(input.request),
        ...toActorRequest(input)
    };
}

/**
 * A joined row takes the heartbeat's lease rather than the server's 24 h default: the group heartbeats renew it while
 * the browser lives, and a row no socket close cleans lapses within one lease.
 */
export function toRoomPresenceLeaseExpiresAtEpochMs(
    nowEpochMs: number,
    leaseMs = DEFAULT_STATE_HEARTBEAT_TTL_MSECS
): number {
    return nowEpochMs + leaseMs;
}

export function toConnectRoomPresenceGroupStateRequest(
    input: ToConnectRoomPresenceGroupStateRequestInput
): ConnectStateGroupPresenceSessionBody {
    return {
        principalId: input.principalId,
        generationId: input.generationId,
        connectionGenerationId: input.connectionGenerationId,
        publicationKey: input.publicationKey,
        expiresAtEpochMs: input.expiresAtEpochMs,
        ...toActorRequest(input)
    };
}

export function toDisconnectRoomPresenceGroupStateRequest(
    input: ToDisconnectRoomPresenceGroupStateRequestInput
): DisconnectStateGroupPresenceSessionBody {
    return {
        generationId: input.generationId,
        principalId: input.principalId,
        actorPrincipalId: input.actorPrincipalId,
        actorSessionId: input.actorSessionId,
        reason: 'left-group'
    };
}

export function toLeaveRoomMemberGroupStateRequest(
    input: RoomGroupStateMutationActorInput
): UpsertStateGroupMemberBody {
    return {
        status: 'left',
        actorPrincipalId: input.actorPrincipalId,
        actorSessionId: input.actorSessionId,
        reason: 'left-group'
    };
}

export function toRallarRoomSummary(input: ToRallarRoomSummaryInput): RallarRoomSummary {
    return {
        roomId: readGroupId(input.snapshot),
        roomRef: toCanonicalGroupRef(input.snapshot.group),
        name: readGroupDisplayName(input.snapshot),
        status: input.snapshot.group.status,
        kind: input.snapshot.group.kind,
        joinMode: input.snapshot.group.joinMode,
        memberCount: input.snapshot.memberCount,
        onlineMemberCount: input.snapshot.onlineMemberCount,
        isJoined: input.sessionId ? isSessionInGroup(input.snapshot, input.sessionId) : false,
        isCurrent: input.currentRoomRef
            ? isSameGroupRef(input.snapshot.group, input.currentRoomRef)
            : false,
        snapshot: input.snapshot
    };
}

/** The rooms a list on the screen shows: the known ones, and the shown room while there is no current one (D1363). */
export function toShownRooms({ rooms, currentRoom, shownRoom }: RallarRoomState): readonly RallarRoomSummary[] {
    return !shownRoom || currentRoom
        ? rooms
        : [...rooms, {
            ...toRallarRoomSummary({ snapshot: shownRoom, currentRoomRef: shownRoom.group }),
            isJoined: true
        }];
}

export function toRallarRoomState(input: ToRallarRoomStateInput): RallarRoomState {
    const groupSnapshots = input.groupSnapshots
        .filter(isGroupActive)
        .sort((left, right) => readGroupDisplayName(left).localeCompare(readGroupDisplayName(right)));

    return {
        rooms: groupSnapshots.map((snapshot) =>
            toRallarRoomSummary({
                snapshot,
                sessionId: input.sessionId,
                currentRoomRef: input.currentRoomRef
            })
        ),
        currentRoomId: input.currentRoomRef?.groupId,
        currentRoomRef: input.currentRoomRef,
        currentRoom: input.currentRoom,
        shownRoom: input.currentRoom ?? input.keptRoom,
        members: toRallarRoomMembers(input.currentRoom, input.clientViews)
    };
}

function toRallarRoomMembers(
    currentRoom: GroupSnapshot | undefined,
    clientViews: readonly ClientCoMemberView[]
): RallarRoomState['members'] {
    if (!currentRoom) {
        return [];
    }
    const sessionIdsByPrincipalId = new Map<string, string[]>();
    for (const session of currentRoom.activeSessions) {
        const sessionIds = sessionIdsByPrincipalId.get(session.principalId) ?? [];
        sessionIds.push(session.sessionId);
        sessionIdsByPrincipalId.set(session.principalId, sessionIds);
    }
    const grantByPrincipalId = new Map(currentRoom.publicationGrants.map((grant) => [grant.principalId, grant]));
    return currentRoom.members
        .map((member) => {
            const view = clientViews.find((candidate) => candidate.principalId === member.principalId);
            const sessionIds = sessionIdsByPrincipalId.get(member.principalId) ?? [];
            return {
                principalId: member.principalId,
                username: view?.username ?? member.principalId,
                displayName: view?.displayName ?? undefined,
                role: member.role,
                status: member.status,
                isOwner: member.role === 'owner',
                isOnline: sessionIds.length > 0,
                sessionIds,
                topicGrants: toRoomTopicGrants(member, grantByPrincipalId.get(member.principalId))
            };
        })
        .sort((left, right) => (left.displayName ?? left.username).localeCompare(right.displayName ?? right.username));
}

function toActorRequest({
    actorPrincipalId,
    actorSessionId
}: RoomGroupStateMutationActorInput): RoomGroupStateMutationActorInput {
    return {
        actorPrincipalId,
        actorSessionId
    };
}

function toRoomUpdateFields(request: UpdateStateGroupBody): UpdateStateGroupBody {
    const fields = {
        slug: request.slug,
        displayName: request.displayName,
        description: request.description,
        kind: request.kind,
        status: request.status,
        joinMode: request.joinMode,
        directoryListing: request.directoryListing,
        guestInvitationVerifier: request.guestInvitationVerifier,
        maxMembers: request.maxMembers,
        maxSpectators: request.maxSpectators,
        maxSessionsPerMember: request.maxSessionsPerMember,
        metadata: request.metadata,
        roomDeadline: request.roomDeadline,
        roomLobby: request.roomLobby,
        expiresAtEpochMs: request.expiresAtEpochMs,
        emptySinceEpochMs: request.emptySinceEpochMs,
        purgeAfterEpochMs: request.purgeAfterEpochMs,
        reason: request.reason
    } satisfies UpdateStateGroupBody;
    return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

function toMutationAuditFields(
    request: RoomGroupStateMutationAuditFields
): RoomGroupStateMutationAuditFields {
    return request.reason === undefined ? {} : { reason: request.reason };
}

/** A name without a Latin letter or digit gives no slug. A blank name keeps the empty one, which the server refuses. */
function toRoomSlugField(displayName: string): Pick<CreateStateGroupBody, 'slug'> {
    const slug = toRoomGroupStateSlug(displayName);
    return slug === '' && displayName.trim() !== '' ? {} : { slug };
}

function toRoomGroupStateSlug(displayName: string): string {
    return displayName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+/, '')
        .slice(0, GROUP_TEXT_LIMITS.slug)
        .replace(/-+$/, '');
}
