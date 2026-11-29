import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type {
    AdminOperationsAlmCapacityCounts,
    AdminOperationsAlmCapacityLongestKeys,
    AdminOperationsAlmCapacityRefusals
} from '../../../api/admin-operations-types.ts';
import { toWsQueueBoxServerMessageKeys } from './validate-ws-queue-box-server-message-keys.ts';
import type {
    WsQueueBoxServerCapacityKeyField,
    WsQueueBoxServerCapacityLimits,
    WsQueueBoxServerCapacityRefusal
} from './ws-queue-box-server-capacity-limits.ts';

/** A frame the connection gate admitted, read after its spend and its hold. */
export interface WsQueueBoxServerFrameCapacityPeak {
    readonly framesInFlight: number;
    readonly bytesInFlight: number;
    readonly frameRateDraw: number;
    readonly frameBytesDraw: number;
}

/** A data message the sender gate admitted, read after its spend, its charge and its track's hold. */
export interface WsQueueBoxServerSendCapacityPeak {
    readonly liveMessages: number;
    readonly liveBytes: number;
    readonly tracks: number;
    readonly sendRateDraw: number;
    readonly sendBytesDraw: number;
    readonly deadlineAheadMs: number;
}

const REFUSAL_COUNT_BY_LIMIT: Readonly<
    Record<WsQueueBoxServerCapacityRefusal['limit'], keyof AdminOperationsAlmCapacityRefusals>
> = {
    'frame-rate': 'frameRate',
    'frame-bytes': 'frameBytes',
    'frames-in-flight': 'framesInFlight',
    'bytes-in-flight': 'bytesInFlight',
    'send-rate': 'sendRate',
    'send-bytes': 'sendBytes',
    'live-messages': 'liveMessages',
    'live-bytes': 'liveBytes',
    tracks: 'tracks',
    'deadline-horizon': 'deadlineHorizon',
    'id-length': 'idLength'
};

const LONGEST_KEY_BY_FIELD: Readonly<
    Record<WsQueueBoxServerCapacityKeyField, keyof AdminOperationsAlmCapacityLongestKeys>
> = {
    'message-id': 'messageId',
    'ordering-key': 'orderingKey',
    'semantic-key': 'semanticKey',
    'supersedence-key': 'supersedenceKey',
    'replaces-message-id': 'replacesMessageId'
};

/**
 * What the WS server's capacity gates counted in this process's memory since it started: the decisions that would
 * have refused, the peaks they held, the longest sender-chosen keys and the states they hold now. It carries the
 * figures the gates judge by, so its read is self-explanatory. Nothing is enforced and nothing is written anywhere.
 */
export class WsQueueBoxServerCapacityCounts {
    readonly limits: WsQueueBoxServerCapacityLimits;
    readonly #wouldRefuse: Record<keyof AdminOperationsAlmCapacityRefusals, number> = {
        frameRate: 0,
        frameBytes: 0,
        framesInFlight: 0,
        bytesInFlight: 0,
        sendRate: 0,
        sendBytes: 0,
        liveMessages: 0,
        liveBytes: 0,
        tracks: 0,
        deadlineHorizon: 0,
        idLength: 0
    };
    readonly #peaks = {
        framesInFlight: 0,
        bytesInFlight: 0,
        liveMessages: 0,
        liveBytes: 0,
        tracks: 0,
        frameRateDraw: 0,
        frameBytesDraw: 0,
        sendRateDraw: 0,
        sendBytesDraw: 0,
        dataDeadlineAheadMs: 0,
        signalDeadlineAheadMs: 0
    };
    readonly #longestKeys: Record<keyof AdminOperationsAlmCapacityLongestKeys, number> = {
        messageId: 0,
        orderingKey: 0,
        semanticKey: 0,
        supersedenceKey: 0,
        replacesMessageId: 0
    };
    #heldConnections = 0;
    #heldSenders = 0;

    constructor(limits: WsQueueBoxServerCapacityLimits) {
        this.limits = limits;
    }

    /** A decision that would have refused, under the one limit it names. */
    recordRefusal(refusal: WsQueueBoxServerCapacityRefusal): void {
        this.#wouldRefuse[REFUSAL_COUNT_BY_LIMIT[refusal.limit]] += 1;
    }

    recordFrameAdmission(peak: WsQueueBoxServerFrameCapacityPeak): void {
        const peaks = this.#peaks;
        peaks.framesInFlight = Math.max(peaks.framesInFlight, peak.framesInFlight);
        peaks.bytesInFlight = Math.max(peaks.bytesInFlight, peak.bytesInFlight);
        peaks.frameRateDraw = Math.max(peaks.frameRateDraw, peak.frameRateDraw);
        peaks.frameBytesDraw = Math.max(peaks.frameBytesDraw, peak.frameBytesDraw);
    }

    recordSendAdmission(peak: WsQueueBoxServerSendCapacityPeak): void {
        const peaks = this.#peaks;
        peaks.liveMessages = Math.max(peaks.liveMessages, peak.liveMessages);
        peaks.liveBytes = Math.max(peaks.liveBytes, peak.liveBytes);
        peaks.tracks = Math.max(peaks.tracks, peak.tracks);
        peaks.sendRateDraw = Math.max(peaks.sendRateDraw, peak.sendRateDraw);
        peaks.sendBytesDraw = Math.max(peaks.sendBytesDraw, peak.sendBytesDraw);
        peaks.dataDeadlineAheadMs = Math.max(peaks.dataDeadlineAheadMs, peak.deadlineAheadMs);
    }

    /** An exempt signal the gate admitted; it holds nothing, so only its deadline is a peak. */
    recordSignalAdmission(deadlineAheadMs: number): void {
        this.#peaks.signalDeadlineAheadMs = Math.max(this.#peaks.signalDeadlineAheadMs, deadlineAheadMs);
    }

    /** The keys of a message that reached the sender gate and is no control, whether or not it is refused. */
    recordKeys(message: ALMessage): void {
        for (const [field, key] of toWsQueueBoxServerMessageKeys(message)) {
            const longest = LONGEST_KEY_BY_FIELD[field];
            this.#longestKeys[longest] = Math.max(this.#longestKeys[longest], key?.length ?? 0);
        }
    }

    setHeldConnections(count: number): void {
        this.#heldConnections = count;
    }

    setHeldSenders(count: number): void {
        this.#heldSenders = count;
    }

    getCounts(): AdminOperationsAlmCapacityCounts {
        const peaks = this.#peaks;
        return {
            enforced: false,
            limits: this.limits,
            wouldRefuse: { ...this.#wouldRefuse },
            peaks: {
                framesInFlight: peaks.framesInFlight,
                bytesInFlight: peaks.bytesInFlight,
                liveMessages: peaks.liveMessages,
                liveBytes: peaks.liveBytes,
                tracks: peaks.tracks,
                deepestDraws: {
                    frameRate: peaks.frameRateDraw,
                    frameBytes: peaks.frameBytesDraw,
                    sendRate: peaks.sendRateDraw,
                    sendBytes: peaks.sendBytesDraw
                },
                farthestDeadlineAheadMs: { data: peaks.dataDeadlineAheadMs, signal: peaks.signalDeadlineAheadMs }
            },
            longestKeys: { ...this.#longestKeys },
            held: { connections: this.#heldConnections, senders: this.#heldSenders }
        };
    }
}
