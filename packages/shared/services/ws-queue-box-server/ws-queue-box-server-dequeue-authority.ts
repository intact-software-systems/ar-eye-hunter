import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { resolveALFrozenRecipientsOutsideAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import { ALAdmissionCorruptionError } from '../../alm/al-admission-decoder.ts';
import {
    toALOutboundAdmittedConnectionsWithin,
    type ALOutboundAdmittedConnection
} from '../../alm/outbound/admission/admitted-connections/al-outbound-admitted-connections.ts';
import type { ALOutboundAdmissionStore } from '../../alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOutboundCapturedPolicy } from '../../alm/outbound/admission/al-outbound-admission-validation.ts';
import type { ALOutboundDequeueAuthority } from '../../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundCopyAttempt } from '../../alm/outbound/attempt-identity/to-al-outbound-copy-attempt.ts';
import { EnqueuedType } from '../../api/api-config.ts';
import type { StateScope } from '../../api/state-types.ts';
import type { ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import type { Timers } from '../../resilience/timers.ts';
import type { ConnectionContext } from '../../websocket/json-web-socket-server.ts';
import {
    isWsQueueBoxServerKeptCopy,
    type WsQueueBoxServerPreparedRecipient
} from './scope/is-ws-queue-box-server-kept-copy.ts';
import { readWsQueueBoxServerEligibleAudience } from './scope/read-ws-queue-box-server-eligible-audience.ts';
import { validateWsQueueBoxServerRecipientAuthority } from './scope/requires-ws-queue-box-server-recipient-scope.ts';
import {
    isWsQueueBoxServerProducerRow,
    validateWsQueueBoxServerProducerAuthority
} from './scope/validate-ws-queue-box-server-producer-authority.ts';
import type { WsCapturedPresence, WsCapturedRecipientEligibilityFilters } from './ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerPreparedMessage } from './ws-queue-box-server-outbound-planning.ts';
import type { WsQueueBoxServerTargetResolution } from './ws-queue-box-server-target-resolution.ts';

/**
 * Auth invalidation is a separate session-global authority from ordinary scoped delivery. `admittedConnections` are
 * the connections the proof admitted its frozen audience on; absent when it named none.
 */
export type WsOutboxProducerAuthority =
    & { readonly admittedConnections?: Readonly<Record<string, ALOutboundAdmittedConnection>>; }
    & (
        | {
            readonly admittedAudience: undefined;
            readonly recipientScope: undefined;
            readonly accountView: NonNullable<ALOutboundDequeueAuthority['accountView']>;
            readonly sessionInvalidation?: never;
            readonly principalTargetId?: never;
            readonly broadWorld?: never;
        }
        | {
            readonly admittedAudience: readonly string[];
            readonly recipientScope: StateScope;
            readonly sessionInvalidation?: never;
            readonly principalTargetId?: never;
            readonly broadWorld?: never;
            readonly accountView?: never;
        }
        | {
            readonly admittedAudience: readonly string[];
            readonly recipientScope: StateScope;
            readonly sessionInvalidation?: never;
            readonly principalTargetId: string;
            readonly broadWorld?: never;
            readonly accountView?: never;
        }
        | {
            readonly admittedAudience: undefined;
            readonly recipientScope: StateScope;
            readonly sessionInvalidation?: never;
            readonly principalTargetId?: never;
            readonly broadWorld: true;
            readonly accountView?: never;
        }
        | {
            /** A direct room broadcast: its wire groupRef scopes it. */
            readonly admittedAudience: readonly string[];
            readonly recipientScope: undefined;
            readonly sessionInvalidation?: never;
            readonly principalTargetId?: never;
            readonly broadWorld?: never;
            readonly accountView?: never;
        }
        | {
            readonly admittedAudience: readonly string[];
            readonly recipientScope: undefined;
            readonly sessionInvalidation: NonNullable<ALOutboundDequeueAuthority['sessionInvalidation']>;
            readonly principalTargetId?: never;
            readonly broadWorld?: never;
            readonly accountView?: never;
        }
    );

export type WsOutboxProducerProvenanceReader = (
    message: ALMessage,
    entry: ResourceEntry
) => Promise<WsOutboxProducerAuthority>;

export namespace WsQueueBoxServerDequeueAuthority {
    export interface Dependencies {
        readonly admissionStore: ALOutboundAdmissionStore<WsQueueBoxServerPreparedMessage>;
        readonly readProducerProvenance: WsOutboxProducerProvenanceReader | undefined;
        /**
         * Says whether a row reaches only its frozen audience (a granted topic): the one row a send re-checks against
         * this instance's sockets, and the one row that sends nobody when no filters are wired.
         */
        readonly targetResolution: Pick<WsQueueBoxServerTargetResolution, 'requiresFrozenAudience'>;
        readonly capturedRecipientEligibilityFilters: WsCapturedRecipientEligibilityFilters | undefined;
        /** Bounds each re-check's read. */
        readonly timers: Timers;
    }

    export type AudienceAuthority = Pick<
        ALOutboundCapturedPolicy,
        'admittedAudience' | 'admittedConnectionGenerationIds' | 'recipientScope' | 'sessionInvalidation'
    >;

    /** The row's admitted audience as one attempt finds it. */
    export interface CurrentAudience {
        /** The sessions the attempt may send; undefined for a row admitted to no audience. */
        readonly eligible: readonly string[] | undefined;
        /** The admitted sessions the re-check no longer finds eligible: the attempt sends them nothing. */
        readonly dropped: readonly string[];
        /** Whether the re-check ran; false when the attempt passed the captured audience through. */
        readonly judged: boolean;
    }

    /** One recipient's prepared copy as its send finds it. */
    export interface RecipientCopy {
        readonly prepared: WsQueueBoxServerPreparedRecipient;
        readonly lifecycle: ALOutboundCopyAttempt;
        /** The connection the copy names, when this process holds it. */
        readonly connection: ConnectionContext | undefined;
        readonly nowMs: number;
    }

    /** The durable re-check of a sent admission's audience, and the frozen recipients its route left out (B6). */
    export interface AudienceAtDequeue {
        readonly audience: CurrentAudience;
        readonly unrouted: readonly string[];
    }

    /**
     * A dequeued row's authority, and the sessions its attempt sends nothing that its receipt records outside: the
     * admitted ones the re-check dropped, and the frozen ones the route left out that the room holds connected.
     */
    export interface DequeueRead {
        readonly authority: ALOutboundDequeueAuthority;
        readonly dropped: readonly string[];
    }
}

/**
 * Classifies the observed queue row before the generic admission owner may create any facts. A row reads its
 * admission facts first, then a producer row its proof (two rounds) or an admitted row its captured policy, whose
 * stored row and identity read one after the other (three rounds); rows read together share every round.
 */
export class WsQueueBoxServerDequeueAuthority {
    private readonly dependencies: WsQueueBoxServerDequeueAuthority.Dependencies;

    constructor(dependencies: WsQueueBoxServerDequeueAuthority.Dependencies) {
        this.dependencies = dependencies;
    }

    /** `expired`: the row's sent admission expired with its message before this attempt read it. */
    async readDequeueAuthority(
        message: ALMessage,
        entry: ResourceEntry
    ): Promise<WsQueueBoxServerDequeueAuthority.DequeueRead | 'expired'> {
        const { admissionStore, readProducerProvenance } = this.dependencies;
        if (entry.typeId !== EnqueuedType.WS_OUTBOX) {
            throw toDequeueCorruption(entry, 'Unexpected WS outbox row type');
        }
        const facts = await admissionStore.readDequeueAdmissionFacts(message, entry);
        if (facts.sentAdmission === 'retained') {
            return await this.readAdmittedAuthority(message, entry);
        }
        if (facts.sentAdmission === 'expired') {
            return 'expired';
        }
        if (facts.namesCanonicalIdentity) {
            throw toDequeueCorruption(entry, 'Canonical identity has no sent admission');
        }
        if (!readProducerProvenance || !isWsQueueBoxServerProducerRow(message, entry.key)) {
            throw toDequeueCorruption(entry, 'Raw WS outbox row has no supported producer authority');
        }
        const authority = await readProducerProvenance(message, entry);
        if (validateWsQueueBoxServerProducerAuthority(message, authority, entry.key).length > 0) {
            throw toDequeueCorruption(entry, 'Producer authority differs from final WS target');
        }
        const { admittedConnections, ...target } = authority;
        const audience = await this.readCurrentAudience(message, target, 'durable');
        return {
            authority: {
                ...target,
                admittedAudience: audience.eligible,
                audienceJudged: audience.judged,
                // The captured policy keeps the audience the re-check narrowed, and connections only within it.
                ...toALOutboundAdmittedConnectionsWithin(admittedConnections, audience.eligible)
            },
            dropped: audience.dropped
        };
    }

    /** `expired`: the admission expired with its message between this row's reads. */
    private async readAdmittedAuthority(
        message: ALMessage,
        entry: ResourceEntry
    ): Promise<WsQueueBoxServerDequeueAuthority.DequeueRead | 'expired'> {
        const policy = await this.readCapturedPolicy(message, entry, undefined);
        if (policy === undefined) {
            return 'expired';
        }
        const { audience, unrouted } = await this.readAudienceAtDequeue(message, policy);
        return {
            authority: {
                admittedAudience: audience.eligible,
                audienceJudged: audience.judged,
                recipientScope: policy.recipientScope,
                principalTargetId: policy.principalTargetId,
                sessionInvalidation: policy.sessionInvalidation,
                accountView: policy.accountView
            },
            dropped: [...audience.dropped, ...unrouted]
        };
    }

    /**
     * A sent admission's audience at its dequeue: the durable re-check, and the frozen recipients its route left out.
     * The two reads are independent and run together, so the dequeue settles within one read deadline, half the lease
     * that claimed the row, as a dequeue with the re-check alone does.
     */
    async readAudienceAtDequeue(
        message: ALMessage,
        authority: WsQueueBoxServerDequeueAuthority.AudienceAuthority
    ): Promise<WsQueueBoxServerDequeueAuthority.AudienceAtDequeue> {
        const [audience, unrouted] = await Promise.all([
            this.readCurrentAudience(message, authority, 'durable'),
            this.readUnroutedFrozenRecipients(message, authority)
        ]);
        return { audience, unrouted };
    }

    /**
     * The row's admitted audience as this attempt finds it (D498): durable presence judges every captured row at the
     * dequeue and the retry; this instance's sockets judge a frozen-audience row at a send, where any other row keeps
     * its captured audience. A re-check that cannot read, or does not answer within the deadline, rejects, so the row
     * waits for its retry. With no filters wired a frozen row sends nobody and any other row keeps its captured
     * audience: a composition with no filters declares no exclusion, its sessions stay expected. A session the re-check
     * drops is sent nothing, and its caller records it outside the audience of the receipt its admission wrote (S4-R9).
     */
    async readCurrentAudience(
        message: ALMessage,
        authority: WsQueueBoxServerDequeueAuthority.AudienceAuthority,
        presence: WsCapturedPresence
    ): Promise<WsQueueBoxServerDequeueAuthority.CurrentAudience> {
        const { targetResolution, capturedRecipientEligibilityFilters, timers } = this.dependencies;
        const admittedAudience = authority.admittedAudience;
        if (admittedAudience === undefined || authority.sessionInvalidation !== undefined) {
            return { eligible: admittedAudience, dropped: [], judged: false };
        }
        const frozen = targetResolution.requiresFrozenAudience(message);
        if (capturedRecipientEligibilityFilters === undefined) {
            return { eligible: frozen ? [] : admittedAudience, dropped: [], judged: false };
        }
        if (!frozen && presence === 'local') {
            return { eligible: admittedAudience, dropped: [], judged: false };
        }
        const eligible = await readWsQueueBoxServerEligibleAudience({
            message,
            admittedAudience,
            admittedConnectionGenerationIds: authority.admittedConnectionGenerationIds,
            provenScope: authority.recipientScope,
            filterEligibleCapturedSessionIds: capturedRecipientEligibilityFilters[presence],
            timers
        });
        return {
            eligible,
            dropped: admittedAudience.filter((sessionId) => !eligible.includes(sessionId)),
            judged: true
        };
    }

    /**
     * The re-check of a room copy kept for its one recipient, as its send finds that recipient's connection open here
     * (D1491): undefined when the copy may go out. A frozen row is judged on the connection generation its admission
     * captured, which its stored row holds. A copy that is no kept one reads nothing.
     */
    async readKeptCopyRefusal(
        message: ALMessage,
        copy: WsQueueBoxServerDequeueAuthority.RecipientCopy
    ): Promise<Pick<WsQueueBoxServerDequeueAuthority.CurrentAudience, 'dropped'> | undefined> {
        const { connection, prepared } = copy;
        if (!connection?.isOpen || !isWsQueueBoxServerKeptCopy({ ...copy, message, connection })) {
            return undefined;
        }
        const { admissionStore, targetResolution } = this.dependencies;
        const stored = targetResolution.requiresFrozenAudience(message)
            ? await admissionStore.readStoredMessage(message.id.msgId)
            : undefined;
        const audience = await this.readCurrentAudience(message, {
            admittedAudience: [prepared.peerId],
            admittedConnectionGenerationIds: stored?.policy.admittedConnectionGenerationIds,
            recipientScope: undefined,
            sessionInvalidation: undefined
        }, 'keptCopy');
        return audience.eligible?.includes(prepared.peerId) ? undefined : audience;
    }

    /**
     * The frozen recipients of a frozen-audience row (a granted topic) that its route left out of the admitted audience
     * though the room's audience holds them connected: sessions that hold no subscription (B6). The dequeue sends them
     * nothing and records them outside the receipt, as RTC's not-subscribed answer does. A left-out frozen recipient
     * the room does not hold connected stays expected, as it does over RTC. With no filters wired, nothing is judged.
     * The read is bounded and rejects as the re-check does, so the row retries.
     */
    async readUnroutedFrozenRecipients(
        message: ALMessage,
        authority: WsQueueBoxServerDequeueAuthority.AudienceAuthority
    ): Promise<readonly string[]> {
        const { targetResolution, capturedRecipientEligibilityFilters, timers } = this.dependencies;
        if (
            capturedRecipientEligibilityFilters === undefined || authority.admittedAudience === undefined ||
            authority.sessionInvalidation !== undefined || !targetResolution.requiresFrozenAudience(message)
        ) {
            return [];
        }
        const leftOut = resolveALFrozenRecipientsOutsideAudience(message, authority.admittedAudience);
        if (leftOut.length === 0) {
            return [];
        }
        return await readWsQueueBoxServerEligibleAudience({
            message,
            admittedAudience: leftOut,
            admittedConnectionGenerationIds: undefined,
            provenScope: authority.recipientScope,
            filterEligibleCapturedSessionIds: capturedRecipientEligibilityFilters.roomAudience,
            timers
        });
    }

    /**
     * The row's captured policy, refused as corruption unless it still authorizes the row's recipients: the one the
     * row's own commit handed over, or else the stored one; undefined once the admission expired with its message.
     */
    async readCapturedPolicy(
        message: ALMessage,
        entry: ResourceEntry,
        committedPolicy: ALOutboundCapturedPolicy | undefined
    ): Promise<ALOutboundCapturedPolicy | undefined> {
        const policy = committedPolicy ?? await this.dependencies.admissionStore.readCapturedPolicy(message, entry);
        if (policy !== undefined) {
            assertWsQueueBoxServerCapturedPolicyAuthorizesRow(message, entry, policy);
        }
        return policy;
    }
}

/** A captured policy that no longer authorizes the row's recipients is a corrupt admission. */
export function assertWsQueueBoxServerCapturedPolicyAuthorizesRow(
    message: ALMessage,
    entry: ResourceEntry,
    policy: ALOutboundCapturedPolicy
): void {
    if (validateWsQueueBoxServerRecipientAuthority(message, policy, entry.key).length > 0) {
        throw toDequeueCorruption(entry, 'Captured recipient authority differs from the WS row');
    }
}

function toDequeueCorruption(entry: ResourceEntry, reason: string): ALAdmissionCorruptionError {
    return new ALAdmissionCorruptionError(JSON.stringify(entry.key), new TypeError(reason));
}
