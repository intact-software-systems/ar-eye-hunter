import type { ALMessage, ALTargets } from '@shared/al-contracts/al-contract.ts';
import type { ALNackReason } from '@shared/al-contracts/al-control.ts';
import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ClientPrincipalRef } from '@shared/api/client-types.ts';
import type { GroupPreActivationAppData } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupPresenceSession, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type {
    RallarServerWsFanout,
    RallarServerWsSelector,
    RallarServerWsTopicParticipation,
    RallarServerWsTopicScope
} from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { Either } from '@shared/resilience/Either.ts';
import type {
    WsDeliveryDiagnosticsSink,
    WsServerLiveSendFailure,
    WsServerResolvedRecipient
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import type { DirectMessageDelivery } from '../../communication/direct-message-delivery.ts';
import type { GroupPublicationAuthority } from '../../group-state/group-state-service-contracts.ts';
import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';
import type { LiveWsNoticeTransport } from '../../queue-pubsub/live-ws-notice.ts';
import type { RoomPublicationAdmission } from '../room-publication/compute-room-publication-admission.ts';
import type { WsGrantedTopicSet } from '../room-publication/ws-granted-topic-set.ts';
import type { DecideSessionRouteDelivery } from '../session-route/session-route-delivery.ts';

export interface RallarServerWsPublishInputDto {
    readonly message: ALMessage;
    /** Required for a unicast that names no group and for a world broadcast; refused beside targets that name a group. */
    readonly scope?: StateScope;
    readonly fanout?: RallarServerWsFanout;
    /** The server producer publishing; a granted topic admits only the producers its definition lists (D496). */
    readonly producerId?: string;
}

/** A proxy's unicast publishes for its rule's sender, never as a server producer, so it names no `producerId`. */
export interface RallarServerWsUnicastInputDto extends Omit<RallarServerWsPublishInputDto, 'producerId'> {
    readonly scope: StateScope;
    readonly peerId: string;
}

export type RallarServerWsPublishStatus =
    | 'cluster-published'
    | 'sent-live'
    | 'queued-outbox'
    | 'none'
    | 'no-recipients'
    | 'partial-failure'
    | 'skipped'
    | 'duplicate'
    | 'superseded'
    | 'expired'
    | 'no-route'
    | 'rate-limited'
    | 'circuit-open'
    | 'failed'
    | 'refused';

export interface RallarServerWsPublishResult {
    readonly fanout: RallarServerWsFanout;
    readonly status: RallarServerWsPublishStatus;
    readonly message: ALMessage;
    readonly sentCount?: number;
    readonly recipientCount?: number;
    readonly failedCount?: number;
    readonly recipients?: readonly WsServerResolvedRecipient[];
    readonly failures?: readonly WsServerLiveSendFailure[];
    readonly entry?: ResourceEntry;
    readonly entries: readonly ResourceEntry[];
    /** Undefined for a `live-only` or `none` fanout: only outbox admission ever produces a verdict. */
    readonly verdict?: ALDeliveryAdmissionVerdict;
    readonly reason?: string;
    /** Present exactly when the status is `refused`: the topic's publication policy refused the producer. */
    readonly refusal?: RoomPublicationAdmission.RefusalCode;
}

/**
 * Topic payload declarations may use ordinary object interfaces. Ingress still
 * proves the runtime value is exact JSON before any typed topic callback runs.
 */
export type RallarServerWsPayload = JsonWireValue | object;

export interface RallarServerWsMessage<T extends RallarServerWsPayload> {
    readonly payload: T;
    readonly raw: ALMessage;
    readonly receivedAtEpochMs: number;
}

export type RallarServerWsValidator = (
    value: JsonWireValue,
    context: RallarServerWsMessageContext
) => boolean | Promise<boolean>;

export type RallarServerWsAuthorizer<T extends RallarServerWsPayload> = (
    message: RallarServerWsMessage<T>,
    context: RallarServerWsMessageContext
) => boolean | Promise<boolean>;

/**
 * Who a topic's room publications reach: every live session of the room's active members, or only the sessions of
 * the principals a publication grant names, published only by grant holders and the listed server producers (D486).
 * A `server` topic is reserved: only its listed server producers publish it, live, to every live member session on the
 * connection generation its room presence records, so a reconnected socket re-reads authority instead.
 */
export type RallarServerWsTopicAccess =
    | Readonly<{ participation: 'members'; }>
    | Readonly<{
        participation: Exclude<RallarServerWsTopicParticipation, 'members'>;
        serverProducerIds: readonly string[];
    }>;

export type RallarServerWsTopicMetadata =
    & Readonly<{
        topicId: string;
        typeId?: string;
        scope?: RallarServerWsTopicScope;
        maxPayloadBytes?: number;
        fanout?: RallarServerWsFanout;
    }>
    & RallarServerWsTopicAccess;

export interface RallarServerWsRoomAuthorizationInput {
    readonly message: ALMessage;
    readonly definition?: RallarServerWsTopicMetadata;
    /** The access of the message's topic, read from the router's registry: an implicit topic's by its name (D1515). */
    readonly topic: RallarServerWsTopicAccess;
    readonly roomId: string;
    readonly roomRef?: GroupRef;
    readonly senderId: string;
    readonly topicId: string;
    readonly typeId: string;
    readonly minSnapshotVersion?: number;
    /** The sender's roster stamp; absent when it stamped none, and no roster floor applies. */
    readonly rosterVersion?: number;
    /**
     * Present only for the live path's resend of a message: the principal its first hand-on admitted the sender as. The
     * sender is then judged as that room member, whether or not its session is still live in the room (D1).
     */
    readonly resendSenderPrincipalId?: string;
    /** Absent, the judgement reads the room and computes its audience itself. */
    readonly sharedRoom?: RallarServerWsSharedRoom;
}

/**
 * What the judgements of one frame have in common: they are about one room and topic, and about messages that differ in
 * nothing but who publishes them. The first judgement that needs a part makes it, and the others take it.
 */
export interface RallarServerWsSharedRoom {
    snapshot?: Promise<GroupSnapshot | undefined>;
    authority?: Promise<GroupPublicationAuthority | undefined>;
    preActivationAppData?: Promise<GroupPreActivationAppData>;
    audience?: RallarServerWsRoomAudience;
}

export interface RallarServerWsRoomAudience {
    readonly targets: ALTargets;
    readonly sessions: readonly GroupPresenceSession[];
    /** The snapshot version the sessions were read at. */
    readonly snapshotVersion: number;
    /** On a granted topic, the connection generation each audience session's live subscription asserts; empty otherwise. */
    readonly recipientConnectionGenerationIds: Readonly<Record<string, string>>;
}

export interface RallarServerWsRoomAuthorizationDenied {
    readonly authorized: false;
    readonly reason?: ALNackReason;
    readonly logMessage?: string;
    readonly serverSnapshotVersion?: number;
}

export interface RallarServerWsRoomAuthorizationAllowed {
    readonly authorized: true;
    /** The exact signed envelope this authorizer verified against the room sender's registered key. */
    readonly verifiedPublication?: ALMessage;
    /** Absent only for generic authorizers whose target resolver owns the audience. */
    readonly audience?: RallarServerWsRoomAudience;
    /**
     * The principal the sender was admitted as. An authorizer that names none, as a generic one does, leaves a resend of
     * the message judged as its first hand-on is: by the sender's live session.
     */
    readonly senderPrincipalId?: string;
}

export type RallarServerWsRoomAuthorizationDecision =
    | boolean
    | RallarServerWsRoomAuthorizationAllowed
    | RallarServerWsRoomAuthorizationDenied;

export type RallarServerWsRoomAuthorizer = (
    input: RallarServerWsRoomAuthorizationInput
) => RallarServerWsRoomAuthorizationDecision | Promise<RallarServerWsRoomAuthorizationDecision>;

export interface RallarServerWsPublishAudienceInputDto {
    readonly message: ALMessage;
    readonly topic: RallarServerWsTopicAccess;
    readonly producerId: string | undefined;
}

/**
 * The room sessions a server-originated publish freezes as its audience, or the topic policy's refusal of its producer;
 * undefined when there is no room to read.
 */
export type RallarServerWsPublishAudienceReader = (
    input: RallarServerWsPublishAudienceInputDto
) => Promise<Either<RoomPublicationAdmission.Refusal, RallarServerWsRoomAudience> | undefined>;

export type RallarServerWsListener<T extends RallarServerWsPayload> = (
    message: RallarServerWsMessage<T>,
    context: RallarServerWsMessageContext
) => void | Promise<void>;

export type RallarServerWsTopicDefinition<T extends RallarServerWsPayload> =
    & RallarServerWsTopicMetadata
    & Readonly<{
        validate?: RallarServerWsValidator;
        authorize?: RallarServerWsAuthorizer<T>;
        /**
         * Lets a page send with `reliability: 'fast'` on the topic (D1425). Only on a `members` topic scoped to a room,
         * whose fan-out is `live-only`, with no `validate`, no `authorize` and no proxy rule. A topic with listeners
         * may allow it: they run after the message went to its recipients (D1251). A definition without it allows none,
         * also where the topic's name, as `room.fast.`, allows it without a definition (D1522).
         */
        allowsFast?: boolean;
    }>;

export interface RallarServerWsProxyRule<T extends RallarServerWsPayload> {
    readonly id?: string;
    readonly from: RallarServerWsSelector;
    readonly authorize?: RallarServerWsAuthorizer<T>;
    readonly transform?: (
        message: RallarServerWsMessage<T>,
        context: RallarServerWsMessageContext
    ) => ALMessage | Promise<ALMessage>;
    readonly targets?: (
        message: RallarServerWsMessage<T>,
        context: RallarServerWsMessageContext
    ) => ALTargets | Promise<ALTargets>;
    readonly fanout?: RallarServerWsFanout;
    readonly suppressDefaultFanout?: boolean;
}

export interface RallarServerWsRouterOptions {
    /**
     * The router's own payload limit, which binds a carried topic whose declaration names none and is advertised in
     * its topic policy: a finite number of bytes at or above 0, else construction throws. Absent: 64 KiB.
     */
    readonly maxPayloadBytes?: number;
    readonly sendNacks?: boolean;
    readonly allowImplicitUserTopics?: boolean;
    readonly defaultFanout?: RallarServerWsFanout;
    readonly authorizeRoomMessage?: RallarServerWsRoomAuthorizer;
    readonly readServerPublishAudience?: RallarServerWsPublishAudienceReader;
    /** The composition root's set, shared with the target resolver; one with no granted topic passes a new set. */
    readonly grantedTopics: WsGrantedTopicSet;
    readonly wakeOutbox?: () => void;
    readonly nowEpochMs?: () => number;
    /** Delivers what pages send as fast, and their live values. */
    readonly fastMessages: Pick<DirectMessageDelivery, 'accept'>;
    readonly livePublication?: {
        readonly transport: LiveWsNoticeTransport;
        readonly channel: string;
        readonly publisherId: string;
        readonly readPrincipalSessionIds?: (
            principalRef: ClientPrincipalRef
        ) => Promise<readonly string[] | undefined>;
        /**
         * Asked for a unicast's addressee, with its socket here, before the unicast is written or published (D1254).
         * A server or handler unicast is written here first and is published only when its addressee has no
         * connection here.
         */
        readonly decideDelivery: DecideSessionRouteDelivery;
        /** The server's WS delivery diagnostics; a composition that keeps none passes none, as to its WS service. */
        readonly deliveryDiagnostics?: WsDeliveryDiagnosticsSink;
    };
}

export interface RallarServerWsMessageContext {
    readonly service: WsQueueBoxServerService;
    readonly definition?: RallarServerWsTopicMetadata;
    readonly roomId?: string;
    readonly roomRef?: GroupRef;
    readonly senderId: string;
    readonly authenticatedScope: StateScope | undefined;
    readonly proxy: RallarServerWsProxyContext;
}

export interface RallarServerWsProxyContext {
    toTargets(
        message: ALMessage,
        fanout?: RallarServerWsFanout
    ): Promise<RallarServerWsPublishResult>;
    toPeer(
        input: RallarServerWsUnicastInputDto
    ): Promise<RallarServerWsPublishResult>;
    toRoom(
        roomRef: GroupRef,
        message: ALMessage,
        options?: RallarServerWsBroadcastOptions
    ): Promise<RallarServerWsPublishResult>;
    toAll(
        message: ALMessage,
        options?: RallarServerWsBroadcastOptions
    ): Promise<RallarServerWsPublishResult>;
}

export interface RallarServerWsBroadcastOptions {
    readonly exceptPeerIds?: readonly string[];
    readonly fanout?: RallarServerWsFanout;
}
