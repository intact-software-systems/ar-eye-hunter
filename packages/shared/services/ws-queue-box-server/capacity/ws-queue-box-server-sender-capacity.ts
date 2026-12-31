import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALQosEffectivePolicy } from '../../../al-contracts/al-policy.ts';
import type { Either } from '../../../resilience/Either.ts';
import {
    admitWsQueueBoxServerSend,
    createWsQueueBoxServerSenderCapacityState,
    type WsQueueBoxServerSenderCapacityState
} from './admit-ws-queue-box-server-send.ts';
import type { WsQueueBoxServerSendAdmission } from './compute-ws-queue-box-server-send-admission.ts';
import type { WsQueueBoxServerCapacityCounts } from './ws-queue-box-server-capacity-counts.ts';
import type {
    WsQueueBoxServerCapacityRefusal,
    WsQueueBoxServerSenderCapacityLimits
} from './ws-queue-box-server-capacity-limits.ts';

/** The least time between two sweeps of idle senders, each run on one of the gate's own calls. */
const WS_QUEUE_BOX_SERVER_IDLE_SENDER_SWEEP_INTERVAL_MS = 60_000;

export namespace WsQueueBoxServerSenderCapacity {
    export interface Dependencies {
        readonly counts: WsQueueBoxServerCapacityCounts;
        /** How long the server's stores keep an ordering track after its last message: the ordering TTL. */
        readonly trackHoldMs: number;
        /** An RTC signal, of any size: it is in no store, and the connection gate bounds it. */
        readonly isExemptSignal: (message: ALMessage) => boolean;
    }

    /** A decoded and authorized message, before the inbound runtime admits or retains it. */
    export interface Send {
        readonly message: ALMessage;
        /** The connection's proven peer id: the sender session the gate's state belongs to. */
        readonly connectionPeerId: string;
        /** The policy the admission plans the message under. */
        readonly effective: ALQosEffectivePolicy;
        /** Read from the clock the inbound admission reads. */
        readonly nowEpochMs: number;
        /** The retention of the store the message's lane writes it to. */
        readonly durableEffectTtlMs: number;
        /** Whether the message is kept until its room has caught up with it. */
        readonly waitsForRoom: boolean;
    }
}

/**
 * The sender gate: one state per proven peer id, kept across that peer's connections on this server, in its memory. A
 * message it refuses spends, charges and holds nothing and is counted under its limit; its caller answers it. A sender
 * that holds nothing (an empty ledger, no track the stores still keep, both session buckets full, no stream floor or
 * track bucket held) is evicted, at most once a minute, on a later call.
 */
export class WsQueueBoxServerSenderCapacity {
    readonly #limits: WsQueueBoxServerSenderCapacityLimits;
    readonly #counts: WsQueueBoxServerCapacityCounts;
    readonly #trackHoldMs: number;
    readonly #isExemptSignal: (message: ALMessage) => boolean;
    readonly #statesByPeerId = new Map<string, WsQueueBoxServerSenderCapacityState>();
    #sweptAtMs = Number.NEGATIVE_INFINITY;

    constructor(dependencies: WsQueueBoxServerSenderCapacity.Dependencies) {
        this.#limits = dependencies.counts.limits.sender;
        this.#counts = dependencies.counts;
        this.#trackHoldMs = dependencies.trackHoldMs;
        this.#isExemptSignal = dependencies.isExemptSignal;
    }

    /** The decision its caller acts on: a refusal is answered before the inbound runtime writes anything for it. */
    admitSend(
        send: WsQueueBoxServerSenderCapacity.Send
    ): Either<WsQueueBoxServerCapacityRefusal, WsQueueBoxServerSendAdmission> {
        const { message, nowEpochMs } = send;
        this.sweepIdleSenders(nowEpochMs);
        const state = this.#statesByPeerId.get(send.connectionPeerId) ??
            this.createState(send.connectionPeerId, nowEpochMs);
        const decision = admitWsQueueBoxServerSend({
            ...send,
            limits: this.#limits,
            isExemptSignal: this.#isExemptSignal,
            state
        });
        if (decision.right?.kind !== 'control') {
            this.#counts.recordKeys(message);
        }
        decision.fold(
            (refusal) => this.#counts.recordRefusal(refusal),
            (admission) => this.recordAdmission(state, admission, nowEpochMs)
        );
        return decision;
    }

    /** Drops every sender's state, as the server stops admitting. */
    dispose(): void {
        this.#statesByPeerId.clear();
        this.#counts.setHeldSenders(0);
    }

    private recordAdmission(
        state: WsQueueBoxServerSenderCapacityState,
        admission: WsQueueBoxServerSendAdmission,
        nowEpochMs: number
    ): void {
        if (admission.kind === 'exempt-signal') {
            this.#counts.recordSignalAdmission(admission.deadlineAtMs - nowEpochMs);
        }
        if (admission.kind !== 'data') {
            return;
        }
        if (admission.path === 'floorless') {
            this.#counts.recordFloorlessSend();
        }
        const { usage } = state.ledger.readReport(nowEpochMs);
        this.#counts.recordSendAdmission({
            liveMessages: usage.admissions,
            liveBytes: usage.bytes,
            tracks: state.tracks.getCountAt(nowEpochMs),
            streams: Math.max(
                state.streamSendRate.getCountAt(nowEpochMs),
                state.streamSendBytes.getCountAt(nowEpochMs)
            ),
            sendRateDraw: this.#limits.sendRate.burst - state.sendRate.computeTokensAt(nowEpochMs),
            sendBytesDraw: this.#limits.sendBytes.burst - state.sendBytes.computeTokensAt(nowEpochMs),
            deadlineAheadMs: admission.deadlineAtMs - nowEpochMs
        });
    }

    private sweepIdleSenders(nowEpochMs: number): void {
        if (nowEpochMs - this.#sweptAtMs < WS_QUEUE_BOX_SERVER_IDLE_SENDER_SWEEP_INTERVAL_MS) {
            return;
        }
        this.#sweptAtMs = nowEpochMs;
        for (const [peerId, state] of this.#statesByPeerId) {
            if (this.isIdleAt(state, nowEpochMs)) {
                this.#statesByPeerId.delete(peerId);
            }
        }
        this.#counts.setHeldSenders(this.#statesByPeerId.size);
    }

    private isIdleAt(state: WsQueueBoxServerSenderCapacityState, nowEpochMs: number): boolean {
        return state.ledger.readReport(nowEpochMs).usage.admissions === 0 &&
            state.tracks.getCountAt(nowEpochMs) === 0 &&
            state.streamSendRate.getCountAt(nowEpochMs) === 0 &&
            state.streamSendBytes.getCountAt(nowEpochMs) === 0 &&
            state.trackSendRate.getCountAt(nowEpochMs) === 0 &&
            state.sendRate.computeTokensAt(nowEpochMs) === this.#limits.sendRate.burst &&
            state.sendBytes.computeTokensAt(nowEpochMs) === this.#limits.sendBytes.burst;
    }

    private createState(peerId: string, nowEpochMs: number): WsQueueBoxServerSenderCapacityState {
        const state = createWsQueueBoxServerSenderCapacityState(this.#limits, this.#trackHoldMs, nowEpochMs);
        this.#statesByPeerId.set(peerId, state);
        this.#counts.setHeldSenders(this.#statesByPeerId.size);
        return state;
    }
}
