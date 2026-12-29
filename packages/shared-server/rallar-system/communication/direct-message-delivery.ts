import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toALMessageEnvelopeBytes } from '@shared/al-contracts/al-message-resource-limits.ts';
import { resolveALMessageEffectiveExpireAtMs } from '@shared/al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type {
    AdminOperationsDirectMessageCounts,
    AdminOperationsDirectMessageDropReason
} from '@shared/api/admin-operations-types.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { Either } from '@shared/resilience/Either.ts';
import type { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';

import type { ReplicaLinkDirectMessage, ReplicaLinkReceivedDirectMessage } from '../replica-link/replica-link-frame.ts';
import type { ReplicaLinkService } from '../replica-link/replica-link-service.ts';
import type { DecideSessionRouteDelivery } from '../websocket/session-route/session-route-delivery.ts';
import type { DirectMessageRoomCheck } from './direct-message-room-check.ts';

/**
 * How many messages of one key may wait for their turn, which a room read ahead of them can hold up. It is above the
 * 400 frames a connection may have in flight, so what one connection sends in a single turn is never dropped for it.
 */
export const DIRECT_MESSAGE_MAX_PENDING_PER_TURN_KEY = 512;

/**
 * How much memory the messages of one kind that wait in this process may take: about 10,000 messages of 2 KB. When all
 * 150 members of a room dialed at once while its read took 2 s, up to 3,750 signals waited in one process. Each kind has
 * this much to itself, so one kind never takes the room of the other.
 */
export const DIRECT_MESSAGE_MAX_PENDING_BYTES = 64 * 1_024 * 1_024;

/** What a waiting message was measured to take beside its envelope: the message, its turn and its wait for the room. */
export const DIRECT_MESSAGE_PENDING_OVERHEAD_BYTES = 4 * 1_024;

export namespace DirectMessageDelivery {
    /** What one kind of direct message is, and whom it goes to. */
    export interface Kind {
        readonly name: ReplicaLinkDirectMessage['kind'];
        /** Whether a message is of this kind; asked of what arrives here and of what a link brings. */
        readonly isTaken: (message: ALMessage) => boolean;
        /** How long a message waits at most for its turn and its room, also when its own deadline is later. */
        readonly maxWaitMs: number;
        /** Whether the rooms its messages wait for are read before those that only other kinds wait for. */
        readonly isReadFirst: boolean;
        /**
         * The sessions the message goes to, by the room it names as a read showed it; `undefined` when that room does
         * not let it pass, or the store holds no such room.
         */
        readonly resolveRecipients: (
            message: ALMessage,
            snapshot: GroupSnapshot | undefined,
            nowEpochMs: number
        ) => ResolvedRecipients | Promise<ResolvedRecipients>;
    }

    export type ResolvedRecipients = readonly string[] | undefined;

    /** The messages of one key are delivered one at a time, in the order they arrived. */
    export interface Turns {
        readonly runs: KeyedSerialRuns<string>;
        readonly toKey: (message: ALMessage) => string;
    }

    export interface Dependencies {
        readonly kind: Kind;
        readonly service: Pick<WsQueueBoxServerService, 'sendToTargetsWithResult' | 'socket'>;
        /** Asked once for each recipient, with its socket here, before anything is written or sent. */
        readonly decideDelivery: DecideSessionRouteDelivery;
        /** Asked on the process of the sender, before the delivery decisions. */
        readonly roomCheck: Pick<DirectMessageRoomCheck, 'check' | 'getStartedReadCount'>;
        readonly links: Pick<ReplicaLinkService, 'sendDirectMessage'>;
        /** Absent: no message waits for another, and those that wait for one read of a room leave as they arrived. */
        readonly turns: Turns | undefined;
        readonly nowEpochMs: () => number;
        /** Told of each message that was delivered or dropped here; absent, nothing is. */
        readonly observer: Observer | undefined;
    }

    export interface Subject {
        readonly message: ALMessage;
        /** When the message reached this process's delivery. */
        readonly atEpochMs: number;
    }

    /** What became of one message in this process: for how many recipients each, and on how many links it was sent. */
    export interface Outcome {
        readonly written: number;
        readonly notWritten: number;
        readonly leaseNotValid: number;
        readonly notHere: number;
        readonly forwarded: number;
        readonly isExpired: boolean;
    }

    export interface Observer {
        onAccepted(subject: Subject, outcome: Outcome): void;
        onReceived(subject: Subject, outcome: Outcome, peerStreamId: string): void;
    }
}

const NO_OUTCOME: DirectMessageDelivery.Outcome = {
    written: 0,
    notWritten: 0,
    leaseNotValid: 0,
    notHere: 0,
    forwarded: 0,
    isExpired: false
};

/**
 * Takes the messages of one kind from their arrival straight to their recipients: to each recipient's socket that is
 * here, and in one frame over every link (D1258) for those that are not, which each receiving process writes to the
 * sockets it has (D1254). A message goes only between members of the room it names, which the process of its sender
 * checks (D1256) and which it waits for while the room is read. Nothing is stored and nothing is tried again: what
 * cannot be delivered then is dropped and counted (D1259).
 */
export class DirectMessageDelivery {
    readonly #dependencies: DirectMessageDelivery.Dependencies;
    readonly #counts = { accepted: 0, received: 0, written: 0, forwarded: 0, notHere: 0 };
    #waiting: AdminOperationsDirectMessageCounts['waiting'] = { messages: 0, bytes: 0 };
    readonly #dropped: Record<AdminOperationsDirectMessageDropReason, number> = {
        expired: 0,
        'not-members': 0,
        'lease-not-valid': 0,
        'not-written': 0,
        'recipient-not-here': 0,
        'link-down': 0,
        'link-full': 0,
        'too-large': 0,
        'pair-full': 0,
        'process-full': 0,
        invalid: 0,
        failed: 0
    };

    constructor(dependencies: DirectMessageDelivery.Dependencies) {
        this.#dependencies = dependencies;
    }

    getCounts(): AdminOperationsDirectMessageCounts {
        return { ...this.#counts, dropped: { ...this.#dropped }, waiting: this.#waiting };
    }

    /**
     * Settles, never rejecting, once the message of a client of this process was written, sent on or dropped, and
     * answers whether its room let it pass.
     */
    async accept(message: ALMessage, scope: StateScope): Promise<boolean> {
        this.#counts.accepted += 1;
        const readsStartedBefore = this.#dependencies.roomCheck.getStartedReadCount();
        let isAdmitted = false;
        await this.#runInTurn(message, async (subject) => {
            const room = readALTargetGroupRef(message);
            if (room === undefined) {
                this.#dropped.invalid += 1;
                return;
            }
            const checked = await this.#checkRoom(subject, room, readsStartedBefore);
            const outcome = checked.fold(
                (refusal) => this.#refuse(refusal),
                (recipients) => this.#deliverAccepted(message, scope, recipients)
            );
            isAdmitted = checked.right !== undefined;
            this.#dependencies.observer?.onAccepted(subject, outcome);
        });
        return isAdmitted;
    }

    /** Settles, never rejecting, once a message from a link was written here or dropped. It is never sent on. */
    async receive(
        { peerStreamId, scope, recipientSessionIds, message }: ReplicaLinkReceivedDirectMessage
    ): Promise<void> {
        this.#counts.received += 1;
        const decoded = decodeALMessageValue(message).right;
        if (decoded === undefined) {
            this.#dropped.invalid += 1;
            return;
        }
        await this.#runInTurn(decoded, (subject) => {
            const outcome = this.#deliverReceived(decoded, scope, recipientSessionIds);
            this.#dependencies.observer?.onReceived(subject, outcome, peerStreamId);
        });
    }

    async #runInTurn(
        message: ALMessage,
        deliver: (subject: DirectMessageDelivery.Subject) => void | Promise<void>
    ): Promise<void> {
        const { kind, turns, nowEpochMs } = this.#dependencies;
        if (!kind.isTaken(message)) {
            this.#dropped.invalid += 1;
            return;
        }
        const turnKey = turns?.toKey(message);
        if (turnKey !== undefined && turns!.runs.getPendingCount(turnKey) >= DIRECT_MESSAGE_MAX_PENDING_PER_TURN_KEY) {
            this.#dropped['pair-full'] += 1;
            return;
        }
        const bytes = toALMessageEnvelopeBytes(message) + DIRECT_MESSAGE_PENDING_OVERHEAD_BYTES;
        if (this.#waiting.bytes + bytes > DIRECT_MESSAGE_MAX_PENDING_BYTES) {
            this.#dropped['process-full'] += 1;
            return;
        }
        const subject = { message, atEpochMs: nowEpochMs() };
        this.#waiting = { messages: this.#waiting.messages + 1, bytes: this.#waiting.bytes + bytes };
        try {
            await (turnKey === undefined ? deliver(subject) : turns!.runs.run(turnKey, () => deliver(subject)));
        }
        catch (error) {
            // A message is dropped, not retried, and one that throws must not end the process that received it.
            this.#dropped.failed += 1;
            console.error(`Direct delivery of a message (${kind.name}) failed:`, error);
        }
        finally {
            this.#waiting = { messages: this.#waiting.messages - 1, bytes: this.#waiting.bytes - bytes };
        }
    }

    #checkRoom(
        { message, atEpochMs }: DirectMessageDelivery.Subject,
        room: GroupRef,
        readsStartedBefore: number
    ): Promise<Either<DirectMessageRoomCheck.Refusal, readonly string[]>> {
        const { kind, roomCheck } = this.#dependencies;
        return roomCheck.check({
            room,
            judge: (snapshot, nowEpochMs) => kind.resolveRecipients(message, snapshot, nowEpochMs),
            readsStartedBefore,
            expiresAtEpochMs: Math.min(
                resolveALMessageEffectiveExpireAtMs(message) ?? Infinity,
                atEpochMs + kind.maxWaitMs
            ),
            isReadFirst: kind.isReadFirst
        });
    }

    #refuse(refusal: DirectMessageRoomCheck.Refusal): DirectMessageDelivery.Outcome {
        this.#dropped[refusal] += 1;
        return { ...NO_OUTCOME, isExpired: refusal === 'expired' };
    }

    #deliverAccepted(
        message: ALMessage,
        scope: StateScope,
        recipientSessionIds: readonly string[]
    ): DirectMessageDelivery.Outcome {
        const { kind, links } = this.#dependencies;
        const { here, refusedCount, elsewhere } = this.#partition(recipientSessionIds);
        const written = this.#write(message, scope, here);
        this.#dropped['lease-not-valid'] += refusedCount;
        const outcome = { ...NO_OUTCOME, written, notWritten: here.length - written, leaseNotValid: refusedCount };
        if (elsewhere.length === 0) {
            return outcome;
        }
        const sent = links.sendDirectMessage({ kind: kind.name, scope, recipientSessionIds: elsewhere, message });
        this.#counts.forwarded += sent.sent;
        this.#dropped['link-down'] += sent['link-down'];
        this.#dropped['link-full'] += sent['link-full'];
        this.#dropped['too-large'] += sent['too-large'];
        const hasNoLink = Object.values(sent).every((count) => count === 0);
        this.#dropped['recipient-not-here'] += hasNoLink ? elsewhere.length : 0;
        return { ...outcome, notHere: elsewhere.length, forwarded: sent.sent };
    }

    #deliverReceived(
        message: ALMessage,
        scope: StateScope,
        recipientSessionIds: readonly string[]
    ): DirectMessageDelivery.Outcome {
        const { here, refusedCount, elsewhere } = this.#partition(recipientSessionIds);
        this.#counts.notHere += elsewhere.length;
        const outcome = { ...NO_OUTCOME, notHere: elsewhere.length };
        const expiresAtMs = resolveALMessageEffectiveExpireAtMs(message);
        if (expiresAtMs !== undefined && expiresAtMs <= this.#dependencies.nowEpochMs()) {
            this.#dropped.expired += here.length + refusedCount;
            return { ...outcome, isExpired: true };
        }
        this.#dropped['lease-not-valid'] += refusedCount;
        const written = this.#write(message, scope, here);
        return { ...outcome, written, notWritten: here.length - written, leaseNotValid: refusedCount };
    }

    #partition(
        recipientSessionIds: readonly string[]
    ): Readonly<{ here: readonly string[]; refusedCount: number; elsewhere: readonly string[]; }> {
        const { decideDelivery, service } = this.#dependencies;
        const here: string[] = [];
        const elsewhere: string[] = [];
        for (const sessionId of recipientSessionIds) {
            const delivery = decideDelivery(service.socket.connections.get(sessionId));
            if (delivery === 'write') {
                here.push(sessionId);
            }
            else if (delivery === 'not-here') {
                elsewhere.push(sessionId);
            }
        }
        return { here, refusedCount: recipientSessionIds.length - here.length - elsewhere.length, elsewhere };
    }

    /** How many of the sockets here took the message; one that refuses it gets it from nowhere else. */
    #write(message: ALMessage, scope: StateScope, recipientSessionIds: readonly string[]): number {
        if (recipientSessionIds.length === 0) {
            return 0;
        }
        const { sentCount } = this.#dependencies.service.sendToTargetsWithResult({
            message,
            sentPositions: null,
            recipientSessionIds,
            inboundScope: scope,
            recipientScope: scope
        });
        this.#counts.written += sentCount;
        this.#dropped['not-written'] += recipientSessionIds.length - sentCount;
        return sentCount;
    }
}
