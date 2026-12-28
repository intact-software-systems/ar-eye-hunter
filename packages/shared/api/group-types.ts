import type { RoomEventBinding } from './room-events/room-event-binding.ts';
import type { RoomGuestInvitation, RoomGuestLease } from './room-guests/invitation.ts';
import type { EcdsaP256PublicJwk } from '../signature/ecdsa-p256-signature.ts';
import type { ApiJsonObject } from './api-json-value.ts';
import type { GroupActivationStatus } from './group-lifecycle/activation-status/group-activation-status.ts';
import type { GroupLayoutIdentity } from './group-lifecycle/group-layout-identity.ts';
import type {
    GroupFormationOutcome,
    GroupLifecycleState,
    GroupMemberPolicy,
    GroupTransportState
} from './group-lifecycle/group-lifecycle-policy.ts';
import type { GroupPublicationGrant } from './group-publication/group-publication-grants.ts';
import type { MatchSide } from './matchmaking/match-side.ts';
import type { MutationActor } from './mutation-actor.ts';

export type ApplicationId = string;
export type WorkspaceId = string;
export type GroupId = string;
export type PrincipalId = string;
export type SessionId = string;
export type ActorId = string;

export type GroupStatus = 'active' | 'archived' | 'deleted';

export type GroupMemberStatus = 'invited' | 'pending' | 'active' | 'left' | 'removed' | 'banned';

/** The statuses of a member that departed its group; each names the member row's own audit stamp of that departure. */
export const DEPARTED_GROUP_MEMBER_STATUSES = [
    'left',
    'removed',
    'banned'
] as const satisfies readonly GroupMemberStatus[];

export type GroupRole = 'owner' | 'admin' | 'member' | 'spectator';

export type GroupJoinMode = 'invite-only' | 'code' | 'open';

export interface AuditStamp {
    readonly atEpochMs: number;
    readonly actor: MutationActor;
    readonly reason: string | null;
    readonly traceId: string | null;
    readonly requestId: string | null;
}

export interface GroupScope {
    readonly applicationId: ApplicationId;
    readonly workspaceId: WorkspaceId;
}

export type GroupRef = Readonly<GroupScope & { groupId: GroupId; }>;

type GroupBase =
    & GroupRef
    & Readonly<{
        slug: string | null;
        displayName: string;
        description: string | null;
        kind: 'party' | 'room' | 'team' | 'custom';
        joinMode: GroupJoinMode;
        maxMembers: number | null;
        maxSessionsPerMember: number | null;
        metadata: ApiJsonObject;

        /** Guarded roster facts maintained with every authoritative group write. */
        activeMemberCount: number;
        ownerPrincipalId: PrincipalId;

        snapshotVersion: number;
        metadataVersion: number;
        rosterVersion: number;
        presenceVersion: number;

        created: AuditStamp;
        updated: AuditStamp;
        expiresAtEpochMs: number | null;
        emptySinceEpochMs: number | null;
        purgeAfterEpochMs: number | null;

        /**
         * Formation intent, orthogonal to the business `status` below. Authoritative
         * and policy-driven; the RTC activation projection observes connectivity and
         * never decides this.
         */
        lifecycleState: GroupLifecycleState;

        /**
         * Monotonic counter advanced only by an accepted lifecycle transition
         * command, never by joins. Election and readiness pin their member set to
         * this boundary so membership churn during FORMING cannot flap them.
         */
        formationEpoch: number;

        /** Completed criterion evaluations that did not reach full activation. */
        formationAttemptCount: number;

        /** Null until the criterion first decides; then the recorded decision. */
        lastFormationOutcome: GroupFormationOutcome | null;

        /**
         * When the current establishment phase began -- set by the
         * connect transition into connecting or reconnecting, because
         * `updated` is overwritten by any group write and the epoch is a counter,
         * not a time. Null before the first establishment. The deadline half of
         * the activation criterion measures from here.
         */
        establishmentStartedAtEpochMs: number | null;

        /**
         * The active member principal ids pinned at the last formation epoch
         * boundary (plan decision 4.1). Manager election ranks this recorded set,
         * never live membership, so churn between transitions cannot flap the
         * manager. At creation this is the creator alone.
         */
        formationElectorate: readonly string[];

        /**
         * The layout identity the canonical promotion effect last accepted
         * (product decisions 24/29/42). Null until a first promotion; `reset`
         * clears it. Written only inside the activateGroup or
         * applyPlannedLayout transaction, never by the planner.
         */
        acceptedLayoutIdentity: GroupLayoutIdentity | null;

        /**
         * The data valve (product decision 25): set by pause, cleared by
         * resume, never automatic. Orthogonal to the stage — a halted group
         * keeps its accepted layout and presence while application data stops.
         * Creation is always `flowing`.
         */
        transportState: GroupTransportState;

        /** Resolved once at creation and never rewritten, like the policy it comes from. */
        memberPolicy: GroupMemberPolicy;

        /**
         * The living observed status (product decision 3): derived,
         * non-authoritative, and read by no policy or gate. Null until a
         * layout carries traffic or is being dialed, because a status with no
         * basis would have to invent the coverage it claims to be computed
         * from. New fields go last so the serialized wire order stays stable
         * (I4).
         */
        activationStatus: GroupActivationStatus | null;
        /** Present only for rooms for which the owner issued a guest invitation. */
        guestInvitation?: RoomGuestInvitation;
        /** A room opened without an account, with one room-scoped guest acting as manager. */
        temporaryPlayerRoom?: true;
        /** Event-owned lobby or court; organizer membership is administrative until a court seat is claimed. */
        eventRoom?: RoomEventBinding;
    }>;

export type Group =
    & GroupBase
    & (
        | Readonly<{ status: 'active'; archived: null; deleted: null; }>
        | Readonly<{ status: 'archived'; archived: AuditStamp; deleted: null; }>
        | Readonly<{
            status: 'deleted';
            archived: AuditStamp | null;
            deleted: AuditStamp;
        }>
    );

type GroupMemberBase =
    & GroupRef
    & Readonly<{
        principalId: PrincipalId;
        guestLease?: RoomGuestLease;
        /** Set by cohort admission for opposing parties, scoped to this room. */
        matchSide?: MatchSide;
        role: GroupRole;
        joined: AuditStamp | null;
        updated: AuditStamp;
        invitedByPrincipalId: PrincipalId | null;
        invitationExpiresAtEpochMs: number | null;
    }>;

export type GroupMember =
    & GroupMemberBase
    & (
        | Readonly<{
            status: 'invited';
            joined: null;
            left: null;
            removed: null;
            banned: null;
        }>
        // The consent-mirror of `invited`: the principal has asked to join and a
        // lifecycle manager has not yet granted it (plan decision 5.1). Never
        // client-suppliable; only the admission decision computes it.
        | Readonly<{
            status: 'pending';
            joined: null;
            left: null;
            removed: null;
            banned: null;
        }>
        | Readonly<{
            status: 'active';
            joined: AuditStamp;
            left: null;
            removed: null;
            banned: null;
        }>
        | Readonly<{
            status: 'left';
            joined: AuditStamp | null;
            left: AuditStamp;
            removed: null;
            banned: null;
        }>
        | Readonly<{
            status: 'removed';
            joined: AuditStamp | null;
            left: null;
            removed: AuditStamp;
            banned: null;
        }>
        | Readonly<{
            status: 'banned';
            joined: AuditStamp | null;
            left: null;
            removed: null;
            banned: AuditStamp;
        }>
    );

/** The page's publication public key; `keyId` is the RFC 7638 thumbprint receivers recompute. */
export interface GroupPresencePublicationKey {
    readonly keyId: string;
    readonly publicJwk: EcdsaP256PublicJwk;
}

type GroupPresenceSessionBase =
    & GroupRef
    & Readonly<{
        sessionId: SessionId;
        principalId: PrincipalId;

        generationId: string;
        generationVersion: number;
        /** The WebSocket connection generation of the socket this presence belongs to; its close cleans only this. */
        connectionGenerationId: string;
        /** `null`: a page without SubtleCrypto; the latest connect or heartbeat names it. */
        publicationKey: GroupPresencePublicationKey | null;
        /**
         * When the session asked to drain before it leaves; `null` until then. A connect of a new generation clears it; a
         * same-generation re-PUT keeps it. A draining session stays an active member that relays and delivers; the
         * topology planner leaves it out.
         */
        drainingAtEpochMs: number | null;

        connectedAtEpochMs: number;
        lastHeartbeatAtEpochMs: number;
        expiresAtEpochMs: number;
    }>;

export type GroupPresenceSession =
    & GroupPresenceSessionBase
    & (
        | Readonly<{
            status: 'active';
            disconnectedAtEpochMs: null;
            disconnectReason: null;
        }>
        | Readonly<{
            status: 'disconnected';
            disconnectedAtEpochMs: number;
            disconnectReason: string;
        }>
    );

/** Every key of a stored, snapshot or delta presence session: the one list each exact-key decoder checks. */
export const GROUP_PRESENCE_SESSION_KEYS = [
    'applicationId',
    'workspaceId',
    'groupId',
    'sessionId',
    'principalId',
    'generationId',
    'generationVersion',
    'connectionGenerationId',
    'publicationKey',
    'drainingAtEpochMs',
    'status',
    'connectedAtEpochMs',
    'lastHeartbeatAtEpochMs',
    'expiresAtEpochMs',
    'disconnectedAtEpochMs',
    'disconnectReason'
] as const satisfies readonly (keyof GroupPresenceSession)[];

export interface GroupStateCausalRevision {
    readonly groupRevision: number;
    readonly presenceRevision: number;
}

export type GroupPresenceSummary =
    & GroupRef
    & Readonly<{
        causalRevision: GroupStateCausalRevision;
        activePrincipalIds: readonly PrincipalId[];
        activeSessionIds: readonly SessionId[];
        activeSessions: readonly GroupPresenceSession[];
        activePrincipalCount: number;
        activeSessionCount: number;
        computedAtEpochMs: number;
    }>;

export interface GroupPresenceAdmissionSession {
    readonly sessionId: SessionId;
    readonly generationId: string;
    /**
     * Deterministic monotonic projection of connectedAtEpochMs. Together with
     * generationId this is the total-order and fencing identity.
     */
    readonly generationVersion: number;
    readonly connectedAtEpochMs: number;
}

export type GroupPresenceAdmission =
    & GroupRef
    & Readonly<{
        principalId: PrincipalId;
        /** Canonical: sorted by sessionId and unique by sessionId. */
        admittedSessions: readonly GroupPresenceAdmissionSession[];
        updatedAtEpochMs: number;
    }>;

/** A group's identity alone, narrowed from any value that carries the three scope fields. */
export function toCanonicalGroupRef(ref: GroupRef): GroupRef {
    return {
        applicationId: ref.applicationId,
        workspaceId: ref.workspaceId,
        groupId: ref.groupId
    };
}

export interface GroupSnapshot {
    readonly causalRevision: GroupStateCausalRevision;
    readonly group: Group;
    readonly members: readonly GroupMember[];
    readonly activeSessions: readonly GroupPresenceSession[];

    readonly memberCount: number;
    readonly onlineMemberCount: number;
    /** One row per granted principal, in principal order. */
    readonly publicationGrants: readonly GroupPublicationGrant[];
}

export type GroupEventType =
    | 'group-created'
    | 'group-updated'
    | 'group-activation-status-changed'
    | 'group-archived'
    | 'group-deleted'
    | 'member-invited'
    | 'member-admission-requested'
    | 'member-joined'
    | 'member-left'
    | 'member-removed'
    | 'member-banned'
    | 'member-unbanned'
    | 'member-role-changed'
    | 'ownership-transferred'
    | 'publication-grant-changed'
    | 'session-connected'
    | 'session-heartbeat'
    | 'session-draining'
    | 'session-disconnected';

export type GroupEvent =
    & GroupRef
    & Readonly<{
        eventId: string;
        eventType: GroupEventType;
        snapshotVersion: number;
        causalRevision: GroupStateCausalRevision;
        occurredAtEpochMs: number;
        actor: MutationActor;
        reason: string | null;
        traceId: string | null;
        requestId: string | null;
        payload: ApiJsonObject;
    }>;
