import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { resolveALMessageEffectiveExpireAtMs } from '@shared/al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type {
    AdminOperationsRtcSignalCounts,
    AdminOperationsRtcSignalDropReason
} from '@shared/api/admin-operations-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';

import type { RallarTimingSink } from '../observability/timing.ts';
import type { ReplicaLinkReceivedSignal, ReplicaLinkSignal } from '../replica-link/replica-link-frame.ts';
import type { ReplicaLinkSignalOutcomes } from '../replica-link/replica-link-service.ts';
import type { DecideSessionRouteDelivery } from '../websocket/session-route/session-route-delivery.ts';
import { isRtcSignalingMessage } from './is-rtc-signaling-message.ts';
import type { RtcSignalRoomCheck } from './rtc-signal-room-check.ts';
import {
    recordRtcSignalReceiverTiming,
    recordRtcSignalRelayTiming,
    type RtcSignalReceiverStage,
    type RtcSignalRelayStage,
    type RtcSignalTimingSubject
} from './rtc-signal-timing.ts';

/**
 * How many signals of one sender to one recipient may wait for their turn, which a room read ahead of them can hold up.
 * It is above the 400 frames a connection may have in flight, so one burst that arrives in a single turn is never
 * dropped for it.
 */
export const RTC_SIGNAL_MAX_PENDING_PER_PAIR = 512;

/**
 * How much memory the signals that wait in this process may take, over all pairs: about 10,000 signals of 2 KB. When all
 * 150 members of a room dialed at once while its read took 2 s, up to 3,750 waited in one process.
 */
export const RTC_SIGNAL_MAX_PENDING_BYTES = 64 * 1_024 * 1_024;

/**
 * How long a signal waits at most for its turn and for the room it names, which is the deadline a browser gives it. A
 * later deadline of the signal does not make it wait longer.
 */
const RTC_SIGNAL_MAX_WAIT_MS = 30_000;

/** What a waiting signal was measured to take beside its text: its message, its turn and its wait for the room. */
export const RTC_SIGNAL_PENDING_OVERHEAD_BYTES = 4 * 1_024;

export namespace RtcSignalDelivery {
    export interface Dependencies {
        readonly service: Pick<WsQueueBoxServerService, 'sendToTargetsWithResult' | 'socket'>;
        /** Asked once for each signal, with the recipient's socket here, before anything is written or sent. */
        readonly decideDelivery: DecideSessionRouteDelivery;
        /** Asked in the signal's turn on the process of its sender, before the delivery decision. */
        readonly roomCheck: Pick<RtcSignalRoomCheck, 'check' | 'getStartedReadCount' | 'getLateReadCount'>;
        readonly links: { readonly sendSignal: (signal: ReplicaLinkSignal) => ReplicaLinkSignalOutcomes; };
        /** The turns of each sender and recipient; see `toRtcSignalPairKey`. */
        readonly turns: KeyedSerialRuns<string>;
        readonly nowEpochMs: () => number;
        /** Receives one row for each signal, named for where it went. */
        readonly timing: RallarTimingSink | undefined;
        /** Names this process in those rows. */
        readonly ownStreamId: string;
    }

    export interface Signal extends RtcSignalTimingSubject {
        readonly scope: StateScope;
    }
}

/** What a signal of one sender to one recipient waits its turn under. */
export function toRtcSignalPairKey(senderId: string, recipientSessionId: string): string {
    return JSON.stringify([senderId, recipientSessionId]);
}

/**
 * Takes an RTC signal from its arrival straight to its recipient: to the recipient's socket when it is here, else over
 * every link (D1258), where each receiving process writes it if the recipient's socket is there (D1254). It goes only
 * between two members of the room it names, which the process of its sender checks (D1256) and which a signal waits for
 * while the room is read. Nothing is stored and nothing is tried again: what cannot be delivered then is dropped and
 * counted (D1259). The signals of one sender to one recipient keep their order.
 */
export class RtcSignalDelivery {
    readonly #dependencies: RtcSignalDelivery.Dependencies;
    readonly #counts = { accepted: 0, received: 0, written: 0, forwarded: 0, notHere: 0 };
    #waiting: AdminOperationsRtcSignalCounts['waiting'] = { signals: 0, bytes: 0 };
    readonly #dropped: Record<AdminOperationsRtcSignalDropReason, number> = {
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

    constructor(dependencies: RtcSignalDelivery.Dependencies) {
        this.#dependencies = dependencies;
    }

    getCounts(): AdminOperationsRtcSignalCounts {
        return {
            ...this.#counts,
            dropped: { ...this.#dropped },
            waiting: this.#waiting,
            lateRoomReads: this.#dependencies.roomCheck.getLateReadCount()
        };
    }

    /** Settles, never rejecting, once the signal of a client of this process was written, sent on or dropped. */
    async accept(message: ALMessage, scope: StateScope): Promise<void> {
        this.#counts.accepted += 1;
        const readsStartedBefore = this.#dependencies.roomCheck.getStartedReadCount();
        await this.#runInTurn(message, scope, (signal) => this.#deliverAccepted(signal, readsStartedBefore));
    }

    /** Settles, never rejecting, once a signal from a link was written here or dropped. It is never sent on. */
    async receive({ peerStreamId, scope, message }: ReplicaLinkReceivedSignal): Promise<void> {
        this.#counts.received += 1;
        const decoded = decodeALMessageValue(message);
        if (decoded.right === undefined || !isRtcSignalingMessage(decoded.right)) {
            this.#dropped.invalid += 1;
            return;
        }
        await this.#runInTurn(decoded.right, scope, (signal) => this.#deliverReceived(signal, peerStreamId));
    }

    async #runInTurn(
        message: ALMessage,
        scope: StateScope,
        deliver: (signal: RtcSignalDelivery.Signal) => void | Promise<void>
    ): Promise<void> {
        const recipientSessionId = message.targets?.mode === 'unicast' ? message.targets.toPeerId : undefined;
        if (recipientSessionId === undefined) {
            this.#dropped.invalid += 1;
            return;
        }
        const { turns, nowEpochMs } = this.#dependencies;
        const pair = toRtcSignalPairKey(message.id.senderId, recipientSessionId);
        if (turns.getPendingCount(pair) >= RTC_SIGNAL_MAX_PENDING_PER_PAIR) {
            this.#dropped['pair-full'] += 1;
            return;
        }
        const bytes = message.payload.resource.length + RTC_SIGNAL_PENDING_OVERHEAD_BYTES;
        if (this.#waiting.bytes + bytes > RTC_SIGNAL_MAX_PENDING_BYTES) {
            this.#dropped['process-full'] += 1;
            return;
        }
        const signal = { message, scope, recipientSessionId, atEpochMs: nowEpochMs() };
        this.#waiting = { signals: this.#waiting.signals + 1, bytes: this.#waiting.bytes + bytes };
        try {
            await turns.run(pair, () => deliver(signal));
        }
        catch (error) {
            // A signal is dropped, not retried, and one that throws must not end the process that received it.
            this.#dropped.failed += 1;
            console.error('RTC signal delivery failed:', error);
        }
        finally {
            this.#waiting = { signals: this.#waiting.signals - 1, bytes: this.#waiting.bytes - bytes };
        }
    }

    async #deliverAccepted(signal: RtcSignalDelivery.Signal, readsStartedBefore: number): Promise<void> {
        const { decideDelivery, service, links, roomCheck } = this.#dependencies;
        const room = readALTargetGroupRef(signal.message);
        if (room === undefined) {
            this.#dropped.invalid += 1;
            return;
        }
        const expiresAtMs = resolveALMessageEffectiveExpireAtMs(signal.message);
        const verdict = await roomCheck.check({
            room,
            senderSessionId: signal.message.id.senderId,
            recipientSessionId: signal.recipientSessionId,
            readsStartedBefore,
            expiresAtEpochMs: Math.min(expiresAtMs ?? Infinity, signal.atEpochMs + RTC_SIGNAL_MAX_WAIT_MS)
        });
        if (verdict !== 'members') {
            this.#dropped[verdict] += 1;
            this.#recordRelay(signal, verdict === 'expired' ? 'expired-before-dispatch' : 'undelivered');
            return;
        }
        const delivery = decideDelivery(service.socket.connections.get(signal.recipientSessionId));
        if (delivery !== 'not-here') {
            const isWritten = delivery === 'write' && this.#write(signal, expiresAtMs);
            this.#dropped['lease-not-valid'] += delivery === 'refuse' ? 1 : 0;
            this.#recordRelay(signal, isWritten ? 'local-send' : 'undelivered');
            return;
        }
        const outcomes = links.sendSignal({ scope: signal.scope, message: signal.message });
        this.#counts.forwarded += outcomes.sent;
        this.#dropped['link-down'] += outcomes['link-down'];
        this.#dropped['link-full'] += outcomes['link-full'];
        this.#dropped['too-large'] += outcomes['too-large'];
        this.#dropped['recipient-not-here'] += Object.values(outcomes).every((count) => count === 0) ? 1 : 0;
        this.#recordRelay(signal, outcomes.sent > 0 ? 'link-send' : 'undelivered');
    }

    #deliverReceived(signal: RtcSignalDelivery.Signal, peerStreamId: string): void {
        const { decideDelivery, service, timing, ownStreamId } = this.#dependencies;
        const expiresAtMs = resolveALMessageEffectiveExpireAtMs(signal.message);
        const socket = service.socket.connections.get(signal.recipientSessionId);
        const delivery = decideDelivery(socket);
        const record = (operation: RtcSignalReceiverStage): void =>
            recordRtcSignalReceiverTiming({ sink: timing, signal, operation, peerStreamId, ownStreamId, socket });
        if (delivery === 'not-here') {
            this.#counts.notHere += 1;
            record('no-local-socket');
        }
        else if (this.#isExpired(expiresAtMs)) {
            this.#dropped.expired += 1;
            record('expired-on-receipt');
        }
        else if (delivery === 'refuse') {
            this.#dropped['lease-not-valid'] += 1;
            record('ineligible');
        }
        else {
            record(this.#write(signal, expiresAtMs) ? 'local-send' : 'send-failed');
        }
    }

    #isExpired(expiresAtMs: number | undefined): boolean {
        return expiresAtMs !== undefined && expiresAtMs <= this.#dependencies.nowEpochMs();
    }

    /** Whether the recipient's socket here took the signal; one that refuses it gets it from nowhere else. */
    #write({ message, scope, recipientSessionId }: RtcSignalDelivery.Signal, expiresAtMs: number | undefined): boolean {
        const { sentCount } = this.#dependencies.service.sendToTargetsWithResult({
            message,
            sentPositions: null,
            expiresAtMs,
            recipientSessionIds: [recipientSessionId],
            inboundScope: scope,
            recipientScope: scope
        });
        this.#counts.written += sentCount;
        this.#dropped['not-written'] += sentCount === 0 ? 1 : 0;
        return sentCount > 0;
    }

    #recordRelay(signal: RtcSignalDelivery.Signal, operation: RtcSignalRelayStage): void {
        const { timing, nowEpochMs } = this.#dependencies;
        recordRtcSignalRelayTiming({ sink: timing, signal, operation, endedAtEpochMs: nowEpochMs() });
    }
}
