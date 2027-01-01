import type { GroupPolicyCapacityConfig } from '@shared-server/rallar-system/group-state/policy/group-membership-admission-policy.ts';
import type { ClientSession } from '@shared/api/client-types.ts';
import type { GroupDirectoryListing } from '@shared/api/group-directory/group-directory-listing.ts';
import type { GroupEvidenceWatermark } from '@shared/api/group-lifecycle/activation-status/compute-group-formation-reading.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type {
    GroupLifecyclePolicy,
    GroupTopologyReconfigureLanding
} from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupPolicyDenied } from '@shared/api/group-policy-types.ts';
import type {
    GroupPublicationGrant,
    GroupPublicationTopicGrants
} from '@shared/api/group-publication/group-publication-grants.ts';
import type {
    GroupTopicSubscription,
    GroupTopicSubscriptionOutcome
} from '@shared/api/group-publication/group-topic-subscriptions.ts';
import type { GroupSessionChange } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { SessionOfferWindows } from '@shared/api/group-sessions/session-offer-windows.ts';
import type {
    AuditStamp,
    Group,
    GroupEvent,
    GroupJoinMode,
    GroupMember,
    GroupMemberStatus,
    GroupPresenceAdmission,
    GroupPresencePublicationKey,
    GroupPresenceSession,
    GroupPresenceSummary,
    GroupRef,
    GroupRole,
    GroupSnapshot,
    GroupStateCausalRevision,
    GroupStatus
} from '@shared/api/group-types.ts';
import type { RallarWsUserTopicId } from '@shared/api/rallar-validation.ts';
import type { RoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import type { GuestTransferCommand } from '@shared/api/room-guests/guest-transfer-command.ts';
import type { RoomLobby } from '@shared/api/room-lobbies/room-lobby.ts';
import type { UpdateGroupRequest } from '@shared/api/state-types.ts';
import type { PersistedAuthSession } from '../../auth/persistence/persisted-auth-session.ts';
import type { GroupLobbyRead } from '../lobby/group-lobby-storage.ts';
import type { StoredGroupMoveClaim } from '../move/group-move-codec.ts';
import type { StoredGroupSessionIntent } from '../schedule/group-session-intent-storage.ts';
import type { GroupSessionViewAudience } from '../schedule/read-group-session-view-audience.ts';
import type { StoredGroupSessionReservations } from '../schedule/reservations/group-session-reservation-storage.ts';
import type { StandbyLobbySeatsRead } from '../schedule/standby/read-standby-lobby-seats.ts';
import type { GroupGuestAdmission } from './membership/group-guest-admission.ts';

import type {
    RuntimeStateGuardedBatchEffect,
    RuntimeStateGuardedBatchWrite
} from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry } from '../../../runtime-state/runtime-state-repository.ts';
import type { AppOutboxInsert } from '../../app-outbox/app-outbox-insert.ts';
import type { StoredRoomTurnAlerts } from '../../room-move-lists/turn-alerts/room-turn-alert-storage.ts';
import type { RetiredGroupIdentity } from '../persistence/aggregate/retired-group-identity.ts';
import type { StoredGroupCheckpoint } from '../persistence/group-checkpoint-storage.ts';
import type { GroupConnectTriggerLatchRow } from '../persistence/group-connect-trigger-latch-repository.ts';
import type { GroupLifecyclePolicyRead } from '../persistence/group-lifecycle-policy-repository.ts';
import type { InitialGroupPresenceSummaryCandidate } from '../presence/group-initial-presence-summary.ts';
import type {
    GroupAcceptedLayoutRow,
    GroupPlannedLayoutRow,
    PlannedLayoutPromotion
} from './aggregate/compute-planned-layout-promotion.ts';
import type { GroupMutationRejectionCode } from './group-mutation-rejection-codes.ts';

interface NullableActorInput {
    readonly actorPrincipalId: string | null;
    readonly actorSessionId: string | null;
    readonly reason: string | null;
}

interface GroupMutationCommandBase {
    readonly aggregateRef: GroupRef;
    readonly commandId: string;
    readonly requestId: string | null;
}

export type GroupPublicationGrantOperation = 'grantGroupPublication' | 'revokeGroupPublication';

export type GroupTopicSubscriptionOperation = 'subscribeGroupTopic' | 'unsubscribeGroupTopic';

export interface GroupUpdateCommand extends GroupMutationCommandBase {
    readonly operation: 'updateGroup';
    readonly input:
        & NullableActorInput
        & Pick<
            UpdateGroupRequest,
            'roomCheckpoint' | 'roomDeadline' | 'roomClock' | 'roomLobby' | 'guestInvitationVerifier'
        >
        & Readonly<{
            slug: string | null;
            displayName: string | null;
            description: string | null;
            kind: Group['kind'] | null;
            status: GroupStatus | null;
            joinMode: GroupJoinMode | null;
            /** Sparse listing intent; omission preserves the current stored setting. */
            directoryListing?: GroupDirectoryListing;
            maxMembers: number | null;
            maxSpectators: number | null;
            maxSessionsPerMember: number | null;
            metadata: Readonly<Group['metadata']> | null;
            expiresAtEpochMs: number | null;
            emptySinceEpochMs: number | null;
            purgeAfterEpochMs: number | null;
        }>;
}

export type GroupMutationCommand =
    | (GroupMutationCommandBase & {
        readonly operation: 'settleTimeline';
        readonly input: NullableActorInput & {
            readonly name: string;
            readonly revision: number;
            readonly dueAtEpochMs: number;
            readonly groupCreatedAtEpochMs: number;
        };
    })
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'changeGroupSession';
            input:
                & NullableActorInput
                & (
                    | GroupSessionChange
                    | {
                        readonly action: 'settle-waitlist';
                        readonly lobbyActivationId?: string;
                        readonly groupCreatedAtEpochMs: number;
                        readonly dueAtEpochMs: number;
                        readonly startsAtEpochMs: null;
                        readonly expectedScheduleRevision: number;
                    }
                    | GuestTransferCommand & {
                        readonly startsAtEpochMs: null;
                        readonly expectedScheduleRevision: number;
                    }
                );
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'createGroup';
            input:
                & Pick<import('@shared/api/state-types.ts').CreateGroupRequest, 'roomLobby'>
                & NullableActorInput
                & Readonly<{
                    slug: string | null;
                    displayName: string;
                    description: string | null;
                    kind: Group['kind'];
                    joinMode: GroupJoinMode;
                    /** Sparse listing intent; omission uses metadata or the listed default. */
                    directoryListing?: GroupDirectoryListing;
                    maxMembers: number | null;
                    maxSpectators: number | null;
                    maxSessionsPerMember: number | null;
                    metadata: Readonly<Group['metadata']>;
                    temporaryCreator?: Readonly<{
                        invitationVerifier: string;
                        lifetimeMs: number;
                        guestTransport: GroupGuestAdmission.Transport;
                    }>;
                    createdByPrincipalId: string;
                    expiresAtEpochMs: number | null;
                    purgeAfterEpochMs: number | null;
                    lifecyclePolicy?: GroupLifecyclePolicy;
                    /** The creator's declared initial grant; `{}` declares none. */
                    publicationGrants: GroupPublicationTopicGrants;
                }>;
        }>
    )
    | GroupUpdateCommand
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'appointDirector';
            input:
                & NullableActorInput
                & Readonly<{ heartbeatTtlMs: number; succession?: RoomDirectorSuccession.Command; }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'reconfigureGroup';
            input:
                & NullableActorInput
                & Readonly<{
                    /** Null on principal commands; the retry leg's causal fence when internal. */
                    expectedFormationEpoch: number | null;
                    /** Null preserves the stored policy's landing decision. */
                    landing: GroupTopologyReconfigureLanding | null;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            // Principal planning and durable retry planning share one command.
            operation: 'planGroupLayout';
            input:
                & NullableActorInput
                & Readonly<{
                    /** Null on principal commands; the plan trigger's causal fence when internal. */
                    expectedFormationEpoch: number | null;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            // `connect` names the exact planned layout it means to dial (product
            // decision 32), so both fences are required — a manual caller
            // reads them from the formation and topology views.
            operation: 'connectGroup';
            input:
                & NullableActorInput
                & Readonly<{
                    expectedFormationEpoch: number;
                    expectedLayout: GroupLayoutIdentity;
                    connectTriggerGeneration: string | null;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            // `start` opens a formation series from the clean slate and is denied while the
            // attempt budget is spent (product decisions 35/37).
            operation: 'startGroupFormation' | 'resetGroupFormation';
            input:
                & NullableActorInput
                & Readonly<{
                    /** Null on principal commands; a trigger's causal fence when internal. */
                    expectedFormationEpoch: number | null;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'activateGroup';
            input:
                & NullableActorInput
                & Readonly<{
                    /** Null on operator commands; the criterion's rate when internal. */
                    observedRate: number | null;
                    degraded: boolean | null;
                    /** Null on operator commands; the criterion's causal fence when internal. */
                    expectedFormationEpoch: number | null;
                    expectedLayout: GroupLayoutIdentity | null;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'failGroupFormation';
            input:
                & NullableActorInput
                & Readonly<{
                    observedRate: number;
                    /** Null on operator commands; the criterion's causal fence when internal. */
                    expectedFormationEpoch: number | null;
                    expectedLayout: GroupLayoutIdentity | null;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            // Route-less (I8): only the accepted planned-publication
            // transaction enqueues it, under topology-publication authority.
            // It promotes without advancing stage, epoch or electorate. The
            // fences are non-null by construction: the one builder always
            // supplies them and no authenticated route exists.
            operation: 'applyPlannedLayout';
            input:
                & NullableActorInput
                & Readonly<{
                    expectedFormationEpoch: number;
                    expectedLayout: GroupLayoutIdentity;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            // Route-less: only the topology work cycle's status petition and the
            // dwell timer enqueue it, under activation-status authority. It
            // writes the observed status and nothing else -- no stage, no
            // epoch, no electorate, no layout (product decision 3), and no
            // policy or gate ever reads what it writes. The fences are
            // non-null by construction: both builders supply them and no
            // authenticated route exists.
            operation: 'updateGroupActivationStatus';
            input:
                & NullableActorInput
                & Readonly<{
                    expectedFormationEpoch: number;
                    /** The coverage basis this reading measured (product decision 33). */
                    expectedLayout: GroupLayoutIdentity;
                    coverageRate: number;
                    /**
                     * The newest evidence the reading counted, null when it
                     * counted none. A dwell or expiry write carries null: a
                     * decay that is the absence of evidence advances nothing.
                     */
                    evidenceWatermark: GroupEvidenceWatermark | null;
                    /**
                     * True only for the durable clock's own write, which is
                     * the one that may publish a dwell-held band.
                     */
                    dwellSatisfied: boolean;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            // The valve is a transport fact, not a stage (product decision 25): these
            // carry no fence, land in no transition table cell, and advance
            // neither the formation epoch nor the electorate.
            operation: 'pauseGroupTransport' | 'resumeGroupTransport';
            input: NullableActorInput;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'joinGroup' | 'acceptGroupInvite';
            targetPrincipalId: string;
            input:
                & NullableActorInput
                & Readonly<{
                    participation: 'player' | 'spectator' | null;
                    guestTransport?: GroupGuestAdmission.Transport;
                    guestDisplayName?: string;
                    guestBookingRevision?: number;
                    inviteToken: string | null;
                    joinCode: string | null;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'createGroupInvite';
            targetPrincipalId: string;
            input:
                & NullableActorInput
                & Readonly<{
                    invitationExpiresAtEpochMs: number | null;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation:
                | 'revokeGroupInvite'
                | 'removeGroupMember'
                | 'banGroupMember'
                | 'unbanGroupMember'
                | 'grantGroupAdmission'
                | 'declineGroupAdmission';
            targetPrincipalId: string;
            input: NullableActorInput;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'setGroupMemberRole';
            targetPrincipalId: string;
            input: NullableActorInput & Readonly<{ role: GroupRole; }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: GroupPublicationGrantOperation;
            targetPrincipalId: string;
            input:
                & NullableActorInput
                & Readonly<{
                    topicId: RallarWsUserTopicId;
                    publish: boolean;
                    subscribe: boolean;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'transferGroupOwnership';
            targetPrincipalId: string;
            input: NullableActorInput;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'upsertMember';
            targetPrincipalId: string;
            input:
                & NullableActorInput
                & Readonly<{
                    role: GroupRole | null;
                    status: GroupMemberStatus;
                    invitedByPrincipalId: string | null;
                    invitationExpiresAtEpochMs: number | null;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'rotateGroupJoinCode';
            input:
                & NullableActorInput
                & Readonly<{
                    joinCode: string | null;
                    expiresAtEpochMs: number | null;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'connectPresence';
            sessionId: string;
            input:
                & NullableActorInput
                & Readonly<{
                    principalId: string;
                    generationId: string;
                    connectionGenerationId: string;
                    publicationKey: GroupPresencePublicationKey | null;
                    connectedAtEpochMs: number | null;
                    lastHeartbeatAtEpochMs: number | null;
                    expiresAtEpochMs: number | null;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'heartbeatPresence';
            sessionId: string;
            input:
                & NullableActorInput
                & Readonly<{
                    principalId: string | null;
                    generationId: string;
                    publicationKey: GroupPresencePublicationKey | null;
                    lastHeartbeatAtEpochMs: number | null;
                    expiresAtEpochMs: number | null;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'drainPresence';
            sessionId: string;
            input:
                & NullableActorInput
                & Readonly<{
                    principalId: string | null;
                    generationId: string;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: 'disconnectPresence';
            sessionId: string;
            input:
                & NullableActorInput
                & Readonly<{
                    principalId: string | null;
                    generationId: string;
                    generationVersion: number | null;
                    observedExpiresAtEpochMs: number | null;
                    disconnectedAtEpochMs: number | null;
                    lastHeartbeatAtEpochMs: number | null;
                    expiresAtEpochMs: number | null;
                }>;
        }>
    )
    | (
        & GroupMutationCommandBase
        & Readonly<{
            operation: GroupTopicSubscriptionOperation;
            sessionId: string;
            input:
                & NullableActorInput
                & Readonly<{
                    topicId: RallarWsUserTopicId;
                    connectionGenerationId: string;
                }>;
        }>
    );

export interface GroupMutationReceipt {
    readonly commandId: string;
    readonly requestId: string | null;
    readonly commandHash: string;
    readonly aggregateRef: GroupRef;
    readonly outcome: 'applied' | 'no-op' | 'rejected';
    readonly attemptCount: number;
    readonly acceptedStorageRevision: number | null;
    readonly snapshotVersion: number;
    readonly causalRevision: GroupStateCausalRevision;
    readonly eventId: string | null;
    readonly outboxIds: readonly string[];
    readonly joinCode: string | null;
    readonly joinCodeExpiresAtEpochMs: number | null;
    /** What a subscribe or unsubscribe did, so a replay answers it again; null for every other operation. */
    readonly subscriptionOutcome: GroupTopicSubscriptionOutcome | null;
    readonly rejection: string | null;
}

export interface GroupMutationIdempotencyRecord {
    readonly aggregateRef: GroupRef;
    readonly requestId: string;
    readonly commandHash: string;
    readonly receipt: GroupMutationReceipt;
}

export interface GroupMutationRead {
    readonly standbyLobbySeats?: StandbyLobbySeatsRead;
    readonly standbySwitch?: import('../schedule/standby/read-standby-switch.ts').StandbySwitchRead;
    readonly guestTransportRows?: readonly RuntimeStateEntryValue<PersistedAuthSession>[];
    readonly sessionViewAudience: GroupSessionViewAudience | null;
    readonly sessionIntent: RuntimeStateEntryValue<StoredGroupSessionIntent> | null;
    readonly sessionReservations: RuntimeStateEntryValue<StoredGroupSessionReservations> | null;
    /** The room's stored checkpoint row, loaded only for a checkpoint save; null there before the first save. */
    readonly checkpoint: RuntimeStateEntryValue<StoredGroupCheckpoint> | null;
    readonly idempotency: RuntimeStateEntryValue<GroupMutationIdempotencyRecord> | null;
    readonly group: RuntimeStateEntryValue<Group> | null;
    readonly retiredGroup: RetiredGroupIdentity | null;
    readonly expiredGroupEntry: RuntimeStateEntry | null;
    readonly actorMember: GroupMember | null;
    readonly targetMember: GroupMember | null;
    readonly authorityMember: GroupMember | null;
    readonly directorMember: GroupMember | null;
    readonly actorMemberEntry: RuntimeStateEntryValue<GroupMember> | null;
    readonly targetMemberEntry: RuntimeStateEntryValue<GroupMember> | null;
    readonly authorityMemberEntry: RuntimeStateEntryValue<GroupMember> | null;
    readonly directorMemberEntry: RuntimeStateEntryValue<GroupMember> | null;
    readonly targetPresence: RuntimeStateEntryValue<GroupPresenceSession> | null;
    readonly expiredTargetPresenceEntry: RuntimeStateEntry | null;
    readonly targetAdmission: RuntimeStateEntryValue<GroupPresenceAdmission> | null;
    readonly authorityAdmission: RuntimeStateEntryValue<GroupPresenceAdmission> | null;
    readonly directorAdmission: RuntimeStateEntryValue<GroupPresenceAdmission> | null;
    readonly authorityPresenceSessions: readonly GroupPresenceSession[];
    readonly authorityPresenceSessionEntries: readonly RuntimeStateEntryValue<GroupPresenceSession>[];
    readonly presenceSummary: RuntimeStateEntryValue<GroupPresenceSummary> | null;
    /** The sessions the stored summary still lists although their lease ended lately, loaded only for a heartbeat. */
    readonly lapsedPresenceSessionIds: readonly string[];
    /** The target's publication-grant row, loaded only for the grant commands and departures the read scope names. */
    readonly targetPublicationGrant: RuntimeStateEntryValue<GroupPublicationGrant> | null;
    /** The turn alert rows the command deletes: the target's for a departure, every player's when the room ends. */
    readonly endedTurnAlerts: readonly RuntimeStateEntryValue<StoredRoomTurnAlerts>[];
    /** The live row for the command's (session, topic), loaded only for subscribe and unsubscribe. */
    readonly targetTopicSubscription: RuntimeStateEntryValue<GroupTopicSubscription> | null;
    /**
     * The command session's active client-state rows, one per client instance that holds the session, loaded only for
     * subscribe and unsubscribe; the instance id is caller-supplied, so several rows are a valid state.
     */
    readonly targetClientSessions: readonly RuntimeStateEntryValue<ClientSession>[] | null;
    /** Every live subscription row of the target in the group, loaded only for a revoke of subscribe and departures. */
    readonly targetPrincipalSubscriptions: readonly RuntimeStateEntryValue<GroupTopicSubscription>[] | null;
    /**
     * The target account's pending-move participant claim, loaded only for the presence commands
     * `readsTargetMoveClaim` in `presence/compute-group-presence-move-departure.ts` names.
     */
    readonly targetMoveClaim: StoredGroupMoveClaim | null;
    /** Loaded only for the operations the read scope's policy rule names. */
    readonly lifecyclePolicy: GroupLifecyclePolicyRead | null;
    /**
     * The active member principal ids at read time, loaded only for the
     * operations the read scope's roster rule names; the
     * compare-and-set on the group row (membership writes bump
     * snapshotVersion) makes the pinned electorate consistent with the
     * transition that records it.
     */
    readonly activeMemberPrincipalIds: readonly string[] | null;
    readonly activeMembers: readonly GroupMember[] | null;
    /**
     * The stored planned layout row — identity, snapshot and revision — read
     * for commands whose fence or promotion consumes it (activateGroup
     * always, layout-fenced failGroupFormation, applyPlannedLayout). Null
     * when the command reads no layout, when no planned row exists, or when
     * the deployment wired the constant null reader — the last two are
     * indistinguishable here and both fence layout-bound commands closed as
     * no-planned-layout.
     */
    readonly lobbyState: GroupLobbyRead | null;
    /** The competitors of the tournament match being played in the room, loaded only for a command it can forbid. */
    readonly tournamentCompetitors: readonly string[] | null;
    readonly connectTriggerLatch: GroupConnectTriggerLatchRow | null;
    readonly plannedLayoutRow: GroupPlannedLayoutRow | null;
    /** The accepted slot, read only by the promotion-capable operations. */
    readonly acceptedLayoutRow: GroupAcceptedLayoutRow | null;
}

/**
 * A mutation read and the group snapshot its result carries, from one statement whenever the exact read serves
 * the command; undefined when the group does not exist.
 */
export interface GroupMutationSnapshotRead {
    readonly read: GroupMutationRead;
    readonly currentSnapshot: GroupSnapshot | undefined;
}

/**
 * The internal authority mode registry. The facts codec validates against
 * this tuple and the type derives from it, so adding a mode is a compile
 * error at every decision site and never a silent runtime rejection.
 */
export const GROUP_MUTATION_INTERNAL_AUTHORITY_MODES = [
    'none',
    'expiry',
    'session-cleanup',
    'formation-criterion',
    'guest-redemption',
    'guest-booking',
    'temporary-room-creation',
    'guest-expiry',
    'session-seat-deadline',
    'formation-automation',
    'topology-publication',
    'timeline-deadline',
    'activation-status'
] as const;

/** The facts captured once at ingress; every attempt and replay of the command reuses them. */
export interface GroupMutationIngressFacts {
    /**
     * The ingress instant, used only for stamps: the command's event time, audit stamps, outbox creation times, the
     * presence timestamps the request defaulted, and the skew checks against them. Never for a decision at execution.
     */
    readonly nowEpochMs: number;
    /**
     * When the command's idempotency record and the outbox rows it derives expire: its ingress plus
     * `finishedRetentionMs` (the contract on `MIN_APP_INBOX_FINISHED_RETENTION_MS`).
     */
    readonly expireAtEpochMs: number;
    readonly serviceId: string;
    readonly eventId: string;
    readonly commandHash: string;
    readonly resolvedJoinCode: string | null;
    readonly joinCodeVerifier: string | null;
    readonly internalAuthority: (typeof GROUP_MUTATION_INTERNAL_AUTHORITY_MODES)[number];
    /** Operational capacity defaults captured completely at ingress time. */
    readonly sessionOfferWindows?: SessionOfferWindows;
    readonly lobbyDefault?: RoomLobby.Policy;
    readonly capacity: GroupPolicyCapacityConfig;
    readonly authenticatedAuthority:
        | Readonly<{
            principalId: string;
            sessionId: string;
        }>
        | null;
}

/** The ingress facts and what each attempt samples for itself. */
export interface GroupMutationFacts extends GroupMutationIngressFacts {
    /** Only a server-created cohort can assign a side during admission. */
    readonly matchSide?: GroupMember['matchSide'];
    readonly attemptCount: number;
    /**
     * The lane's clock (`AppInboxOptions.nowEpochMs`) when this attempt began, never before the ingress instant.
     * Every time-based decision the attempt makes uses it: group expiry, the re-checked session's liveness, invite
     * and join-code expiry, director eligibility, the observed activation status, the snapshot the result reports, and
     * every TTL default or window the attempt opens (leases, formation windows, timers, the connect-trigger latch, a
     * director appointment). A session that expired while queued is refused, and a queue wait does not shorten a
     * window.
     */
    readonly attemptAtEpochMs: number;
    readonly traceId: string;
}

export type GroupGuardCandidate =
    | Readonly<{ kind: 'group'; operation: 'insert'; value: Group; }>
    | Readonly<{
        kind: 'group';
        operation: 'update';
        value: Group;
        expectedRevision: number;
    }>;

export type PresenceGuardCandidate =
    | Readonly<{
        kind: 'presence';
        operation: 'insert';
        value: GroupPresenceSession;
    }>
    | Readonly<{
        kind: 'presence';
        operation: 'update';
        value: GroupPresenceSession;
        expectedRevision: number;
    }>
    | Readonly<{
        kind: 'presence';
        operation: 'delete';
        value: GroupPresenceSession;
        expectedRevision: number;
    }>;

export type SubscriptionGuardCandidate =
    | Readonly<{ kind: 'subscription'; operation: 'insert'; ref: GroupRef; value: GroupTopicSubscription; }>
    | Readonly<{
        kind: 'subscription';
        operation: 'update' | 'delete';
        ref: GroupRef;
        value: GroupTopicSubscription;
        expectedRevision: number;
    }>;

export type PresenceAdmissionCandidate =
    | Readonly<{
        operation: 'insert';
        value: GroupPresenceAdmission;
    }>
    | Readonly<{
        operation: 'update';
        value: GroupPresenceAdmission;
        expectedRevision: number;
    }>;

/** A change to one principal's publication-grant row, guarded by the row revision the read observed. */
export type GroupPublicationGrantEffect =
    | Readonly<{ operation: 'insert'; value: GroupPublicationGrant; }>
    | Readonly<{ operation: 'update'; value: GroupPublicationGrant; expectedRevision: number; }>
    | Readonly<{ operation: 'delete'; value: GroupPublicationGrant; expectedRevision: number; }>;

export interface GroupSessionReservationWrite {
    readonly value: StoredGroupSessionReservations;
    readonly expectedRevision: number;
}

/** A director's save: the first one inserts the room's checkpoint row, a later one replaces the revision it read. */
export type GroupCheckpointWrite =
    | Readonly<{ operation: 'insert'; value: StoredGroupCheckpoint; }>
    | Readonly<{ operation: 'update'; value: StoredGroupCheckpoint; expectedRevision: number; }>;

/** One subscription row a revoke of subscribe or a departure deletes, guarded by the revision the read observed. */
export type GroupTopicSubscriptionDeleteEffect = Readonly<{
    ref: GroupRef;
    value: GroupTopicSubscription;
    expectedRevision: number;
}>;

export interface GroupMutationDomainWrite {
    readonly guestTransportSession?: PersistedAuthSession;
    readonly viewProvenance: readonly RuntimeStateGuardedBatchEffect[];
    readonly directorPresenceGroup?: Group;
    readonly directorAuthorityFences?: readonly RuntimeStateGuardedBatchEffect[];
    readonly lobbyEffects: readonly RuntimeStateGuardedBatchEffect[];
    readonly sessionIntentEffects: readonly RuntimeStateGuardedBatchEffect[];
    readonly sessionReservationWrite: GroupSessionReservationWrite | null;
    readonly checkpointWrite: GroupCheckpointWrite | null;
    readonly outcome: 'write';
    readonly guard: GroupGuardCandidate | PresenceGuardCandidate | SubscriptionGuardCandidate;
    readonly members: readonly GroupMember[];
    readonly initialPresenceSummary: InitialGroupPresenceSummaryCandidate | null;
    readonly presenceAdmission: PresenceAdmissionCandidate | null;
    /** Null for a subscription write, which records no event. */
    readonly event: GroupEvent | null;
    readonly receipt: GroupMutationReceipt;
    readonly idempotency: GroupMutationIdempotencyRecord | null;
    readonly outboxWrites: readonly AppOutboxInsert[];
    readonly lifecyclePolicy: GroupLifecyclePolicy | null;
    /** Accepted layout committed atomically with the authoritative group row. */
    readonly acceptedLayoutPromotion: Extract<PlannedLayoutPromotion, { outcome: 'apply'; }> | null;
    /** Planned layout revision re-asserted by a layout-fenced command. */
    readonly plannedLayoutFence: GroupPlannedLayoutRow | null;
    readonly layoutTombstones: GroupLayoutTombstones | null;
    readonly connectTriggerLatchEffect: RuntimeStateGuardedBatchEffect | null;
    readonly publicationGrantEffects: readonly GroupPublicationGrantEffect[];
    readonly subscriptionEffects: readonly GroupTopicSubscriptionDeleteEffect[];
}

export interface GroupMutationPersistence {
    readonly guardedBatch: RuntimeStateGuardedBatchWrite;
    readonly lifecyclePolicyWrite:
        | Readonly<{
            namespace: string;
            key: string;
            value: string;
            expireAtIsoTimestamp: string;
            updatedAtIsoTimestamp: string;
        }>
        | null;
    readonly eventWrite:
        | Readonly<{
            event: GroupEvent;
            workspaceKey: string;
            eventJson: string;
        }>
        | null;
}

export type GroupMutationComputedWrite =
    & GroupMutationDomainWrite
    & Readonly<{
        persistence: GroupMutationPersistence;
        standbyReleases?: readonly GroupMutationComputedWrite[];
        retiredStandbyObservations?:
            import('../../../runtime-state/observation/runtime-state-observation.ts').RuntimeStateObservations;
    }>;

export type GroupMutationComputed =
    | Readonly<{
        outcome: 'replay' | 'no-op';
        rejectionCode: null;
        receipt: GroupMutationReceipt;
    }>
    | Readonly<{
        outcome: 'idempotency-conflict';
        existingCommandHash: string;
        receivedCommandHash: string;
    }>
    | Readonly<{
        outcome: 'rejected';
        rejectionCode: Exclude<GroupMutationRejectionCode, 'group-policy-denied'>;
        receipt: GroupMutationReceipt;
    }>
    | Readonly<{
        outcome: 'rejected';
        rejectionCode: 'group-policy-denied';
        policyDenial: GroupPolicyDenied;
        receipt: GroupMutationReceipt;
    }>
    | GroupMutationComputedWrite;

export interface GroupLayoutTombstones {
    readonly planned: GroupPlannedLayoutRow | null;
    readonly accepted: GroupAcceptedLayoutRow | null;
}

/**
 * The transition table's commands, listed once. Every registry keyed on them —
 * the transition map, the guard below, the formation-metrics bucket — derives
 * from this list, so an eighth cannot be added to one and missed by another.
 */
export const GROUP_LIFECYCLE_TRANSITION_OPERATIONS = [
    'activateGroup',
    'reconfigureGroup',
    'failGroupFormation',
    'planGroupLayout',
    'connectGroup',
    'startGroupFormation',
    'resetGroupFormation'
] as const satisfies readonly GroupMutationCommand['operation'][];

export type GroupLifecycleTransitionOperation = (typeof GROUP_LIFECYCLE_TRANSITION_OPERATIONS)[number];

export function isGroupLifecycleTransitionOperation(
    operation: GroupMutationCommand['operation']
): operation is GroupLifecycleTransitionOperation {
    return isGroupLifecycleTransitionOperationName(operation);
}

/**
 * The same membership question for a caller holding an unvalidated name — a
 * diagnostic sink carries one, because it must never reject an operation it
 * does not recognise.
 */
export function isGroupLifecycleTransitionOperationName(operation: string): boolean {
    return (GROUP_LIFECYCLE_TRANSITION_OPERATIONS as readonly string[]).includes(operation);
}

/**
 * The transport valve's two commands (product decision 25). They are not
 * lifecycle transitions: they write `transportState` alone, so they never
 * enter the transition table or any registry keyed on it.
 */
export type GroupTransportOperation = Extract<
    GroupMutationCommand['operation'],
    'pauseGroupTransport' | 'resumeGroupTransport'
>;

export function isGroupTransportOperation(
    operation: GroupMutationCommand['operation']
): operation is GroupTransportOperation {
    return operation === 'pauseGroupTransport' || operation === 'resumeGroupTransport';
}

/**
 * The commands that can land a group in a stage holding a planned candidate,
 * and so arm the connect trigger: a `plan` from `forming` and the
 * `reconfigure` that opens `reconfiguring`. The latch and its timer backstop
 * must agree on this, or a trigger with a settle arms an intent nothing wakes.
 */
export function opensPlannedCandidateStage(operation: GroupMutationCommand['operation']): boolean {
    return operation === 'planGroupLayout' || operation === 'reconfigureGroup';
}

/** True exactly when the command names a planned layout its fence must match. */
export function isLayoutFencedGroupMutationCommand(command: GroupMutationCommand): boolean {
    return (
        (
            command.operation === 'activateGroup' ||
            command.operation === 'failGroupFormation' ||
            command.operation === 'applyPlannedLayout' ||
            command.operation === 'connectGroup' ||
            command.operation === 'updateGroupActivationStatus'
        ) &&
        command.input.expectedLayout !== null
    );
}

export type GroupAdmissionDecisionOperation = Extract<
    GroupMutationCommand['operation'],
    'grantGroupAdmission' | 'declineGroupAdmission'
>;

/** Grant/decline resolve managers, so they read the roster like transitions. */
export function isGroupAdmissionDecisionOperation(
    operation: GroupMutationCommand['operation']
): operation is GroupAdmissionDecisionOperation {
    return operation === 'grantGroupAdmission' || operation === 'declineGroupAdmission';
}

/**
 * The operations whose compute consults the admission policy (plan decision
 * 5.1): the two join surfaces park under `manager-approval`, and grant
 * re-checks the admission windows before completing membership.
 */
export function isGroupAdmissionPolicyReadOperation(
    operation: GroupMutationCommand['operation']
): boolean {
    return (
        operation === 'joinGroup' ||
        operation === 'acceptGroupInvite' ||
        operation === 'upsertMember' ||
        isGroupAdmissionDecisionOperation(operation)
    );
}

export class GroupMutationRejectedError extends Error {
    readonly status = 400;
    readonly code = 'group-mutation-rejected';

    constructor(message: string) {
        super(message);
        this.name = 'GroupMutationRejectedError';
    }
}

export class GroupAlreadyExistsError extends Error {
    readonly status = 409;
    readonly code = 'group-already-exists';

    constructor(message: string) {
        super(message);
        this.name = 'GroupAlreadyExistsError';
    }
}
