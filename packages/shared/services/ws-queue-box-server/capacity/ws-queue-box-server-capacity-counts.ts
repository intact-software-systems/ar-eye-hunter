import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toWsQueueBoxServerMessageKeys } from './validate-ws-queue-box-server-message-keys.ts';
import {
    validateWsQueueBoxServerCapacityLimits,
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    type WsQueueBoxServerCapacityKeyField,
    type WsQueueBoxServerCapacityLimits,
    type WsQueueBoxServerCapacityRefusal
} from './ws-queue-box-server-capacity-limits.ts';

/**
 * What the capacity gates refused, what became of the NACKs that answered them, and the most the gates saw held, in
 * this process since it started. A refused frame or message spends and holds nothing, so a client that offers it again
 * is judged afresh and counted again.
 */
export interface WsQueueBoxServerCapacityCountsDto {
    /** The figures the gates judge by. */
    readonly limits: WsQueueBoxServerCapacityLimits;
    readonly refused: WsQueueBoxServerCapacityRefusalCounts;
    readonly refusalNacks: WsQueueBoxServerRefusalNackCounts;
    readonly peaks: WsQueueBoxServerCapacityPeaks;
    /** Data messages admitted from the session's buckets because every stream floor was held by another stream. */
    readonly floorless: number;
    /**
     * Data messages admitted over their ordering track's rate, `limits.sender.trackSendRate`: counted, not refused. A
     * copy of an id the sender's ledger holds is never counted again.
     */
    readonly overTrackRate: number;
    readonly longestKeys: WsQueueBoxServerCapacityLongestKeys;
    /** The gate states held now: one per open connection, one per sender seen and not yet evicted as idle. */
    readonly held: Readonly<{ connections: number; senders: number; }>;
}

/** The refusals answered, one per refused frame or message, under the first limit it fails. */
export interface WsQueueBoxServerCapacityRefusalCounts {
    readonly frameRate: number;
    readonly frameBytes: number;
    readonly framesInFlight: number;
    readonly bytesInFlight: number;
    readonly sendRate: number;
    readonly sendBytes: number;
    readonly liveMessages: number;
    readonly liveBytes: number;
    readonly tracks: number;
    readonly deadlineHorizon: number;
    readonly idLength: number;
}

/** What became of the one NACK each refusal is answered with. */
export interface WsQueueBoxServerRefusalNackCounts {
    /** Written to a socket of the refused sender. */
    readonly sent: number;
    /** Held back by the connection's refusal NACK budget. */
    readonly withheld: number;
    /**
     * Not sendable: a control, an undecodable frame, a foreign claimed sender, a closed connection, no open socket of
     * the sender here, or a NACK the control limits refuse to build. None of these spends a budget token.
     */
    readonly unaddressed: number;
}

export type WsQueueBoxServerRefusalNackOutcome = keyof WsQueueBoxServerRefusalNackCounts;

/** The highest each gate held for one connection or one sender, read after each admitted spend. */
export interface WsQueueBoxServerCapacityPeaks {
    readonly framesInFlight: number;
    readonly bytesInFlight: number;
    readonly liveMessages: number;
    readonly liveBytes: number;
    readonly tracks: number;
    /** The most stream floors one sender held, of either kind. */
    readonly streams: number;
    /** The most tokens each bucket had spent below its burst; a stream floor's spends are not counted here. */
    readonly deepestDraws: Readonly<{ frameRate: number; frameBytes: number; sendRate: number; sendBytes: number; }>;
    /** The farthest deadline ahead of the admission's clock the gate admitted, for a data message and an exempt signal. */
    readonly farthestDeadlineAheadMs: Readonly<{ data: number; signal: number; }>;
}

/** The longest of each sender-chosen key, in characters, on a message that reached the sender gate. */
export interface WsQueueBoxServerCapacityLongestKeys {
    readonly messageId: number;
    readonly orderingKey: number;
    readonly semanticKey: number;
    readonly supersedenceKey: number;
    readonly replacesMessageId: number;
}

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
    readonly streams: number;
    readonly sendRateDraw: number;
    readonly sendBytesDraw: number;
    readonly deadlineAheadMs: number;
}

const REFUSAL_COUNT_BY_LIMIT: Readonly<
    Record<WsQueueBoxServerCapacityRefusal['limit'], keyof WsQueueBoxServerCapacityRefusalCounts>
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
    Record<WsQueueBoxServerCapacityKeyField, keyof WsQueueBoxServerCapacityLongestKeys>
> = {
    'message-id': 'messageId',
    'ordering-key': 'orderingKey',
    'semantic-key': 'semanticKey',
    'supersedence-key': 'supersedenceKey',
    'replaces-message-id': 'replacesMessageId'
};

/**
 * What the WS server's capacity gates counted in this process's memory since it started: the refusals they answered,
 * what became of each refusal's NACK, the peaks they held, the floorless sends, the sends over their track's rate, the
 * longest sender-chosen keys and the states they hold now.
 * It carries the figures the gates judge by, so its read is self-explanatory, and refuses to construct over figures
 * that fail validation, so no server starts on them. Nothing is written anywhere.
 */
export class WsQueueBoxServerCapacityCounts {
    readonly limits: WsQueueBoxServerCapacityLimits;
    readonly #refused: Record<keyof WsQueueBoxServerCapacityRefusalCounts, number> = {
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
    readonly #refusalNacks: Record<WsQueueBoxServerRefusalNackOutcome, number> = {
        sent: 0,
        withheld: 0,
        unaddressed: 0
    };
    readonly #peaks = {
        framesInFlight: 0,
        bytesInFlight: 0,
        liveMessages: 0,
        liveBytes: 0,
        tracks: 0,
        streams: 0,
        frameRateDraw: 0,
        frameBytesDraw: 0,
        sendRateDraw: 0,
        sendBytesDraw: 0,
        dataDeadlineAheadMs: 0,
        signalDeadlineAheadMs: 0
    };
    readonly #longestKeys: Record<keyof WsQueueBoxServerCapacityLongestKeys, number> = {
        messageId: 0,
        orderingKey: 0,
        semanticKey: 0,
        supersedenceKey: 0,
        replacesMessageId: 0
    };
    #floorless = 0;
    #overTrackRate = 0;
    #heldConnections = 0;
    #heldSenders = 0;

    constructor(limits: WsQueueBoxServerCapacityLimits) {
        const issues = validateWsQueueBoxServerCapacityLimits(limits);
        if (issues.length > 0) {
            throw new Error(`WS server capacity limits: ${issues.map((issue) => issue.message).join(' ')}`);
        }
        this.limits = limits;
    }

    /** A refusal, under the one limit it names. */
    recordRefusal(refusal: WsQueueBoxServerCapacityRefusal): void {
        this.#refused[REFUSAL_COUNT_BY_LIMIT[refusal.limit]] += 1;
    }

    recordRefusalNack(outcome: WsQueueBoxServerRefusalNackOutcome): void {
        this.#refusalNacks[outcome] += 1;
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
        peaks.streams = Math.max(peaks.streams, peak.streams);
        peaks.sendRateDraw = Math.max(peaks.sendRateDraw, peak.sendRateDraw);
        peaks.sendBytesDraw = Math.max(peaks.sendBytesDraw, peak.sendBytesDraw);
        peaks.dataDeadlineAheadMs = Math.max(peaks.dataDeadlineAheadMs, peak.deadlineAheadMs);
    }

    /** A data message the gate admitted from the session's buckets because its stream found no floor. */
    recordFloorlessSend(): void {
        this.#floorless += 1;
    }

    /** A data message the gate admitted though its track's bucket did not hold its token. */
    recordOverTrackRate(): void {
        this.#overTrackRate += 1;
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

    getCounts(): WsQueueBoxServerCapacityCountsDto {
        const peaks = this.#peaks;
        return {
            limits: this.limits,
            refused: { ...this.#refused },
            refusalNacks: { ...this.#refusalNacks },
            peaks: {
                framesInFlight: peaks.framesInFlight,
                bytesInFlight: peaks.bytesInFlight,
                liveMessages: peaks.liveMessages,
                liveBytes: peaks.liveBytes,
                tracks: peaks.tracks,
                streams: peaks.streams,
                deepestDraws: {
                    frameRate: peaks.frameRateDraw,
                    frameBytes: peaks.frameBytesDraw,
                    sendRate: peaks.sendRateDraw,
                    sendBytes: peaks.sendBytesDraw
                },
                farthestDeadlineAheadMs: { data: peaks.dataDeadlineAheadMs, signal: peaks.signalDeadlineAheadMs }
            },
            floorless: this.#floorless,
            overTrackRate: this.#overTrackRate,
            longestKeys: { ...this.#longestKeys },
            held: { connections: this.#heldConnections, senders: this.#heldSenders }
        };
    }
}

/** Counts over the ruled default figures. */
export function createDefaultWsQueueBoxServerCapacityCounts(): WsQueueBoxServerCapacityCounts {
    return new WsQueueBoxServerCapacityCounts(WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS);
}
