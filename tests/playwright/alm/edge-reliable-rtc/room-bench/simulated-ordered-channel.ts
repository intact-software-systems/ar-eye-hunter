import type { SimulatedNetwork } from './simulated-network.ts';
import type { VirtualClock } from './virtual-clock.ts';

/** The figures of dcSCTP, the SCTP of Chromium, from `dcsctp_options.h` and WebRTC's `dcsctp_transport.cc`. */
const PACKET_BYTES = 1_160;
const HEADER_BYTES = 28;
const FIRST_WINDOW_PACKETS = 10;
const LEAST_WINDOW_PACKETS = 4;
/** Below this window the sender asks for an answer at once. */
const PROMPT_ANSWER_WINDOW_PACKETS = 10;
const FIRST_RESEND_TIMEOUT_MS = 500;
const SHORTEST_RESEND_TIMEOUT_MS = 400;
const LONGEST_RESEND_TIMEOUT_MS = 60_000;
/** WebRTC's own setting: timeouts in a row lengthen the wait to this at most, for links that come and go. */
const LONGEST_BACKOFF_MS = 3_000;
const LEAST_ROUND_TRIP_VARIANCE_MS = 220;
const LONGEST_ACK_DELAY_MS = 200;
/** A packet that this many later answers do not name is taken for lost. */
const MISSING_REPORTS = 3;

interface Packet<Message> {
    readonly number: number;
    readonly bytes: number;
    /** Set on the last packet of a message. */
    readonly message: Message | undefined;
    sentAtMs: number;
    missingReports: number;
    state: 'in-flight' | 'lost' | 'arrived';
    wasResent: boolean;
}

export namespace SimulatedOrderedChannel {
    export interface Input<Message> {
        readonly clock: VirtualClock;
        readonly network: SimulatedNetwork;
        readonly linkName: string;
        /** Where the answers to its packets travel. */
        readonly answerLinkName: string;
        /** Whether the receiving end still takes packets; one that ended answers none. */
        readonly canReceive: () => boolean;
        readonly deliver: (message: Message) => void;
        /** Tells that messages left the queue for the wire. */
        readonly onQueueDrained: () => void;
        /** Tells that a packet came through, whichever way. */
        readonly onPacketArrived: (side: 'sender' | 'receiver') => void;
    }
}

/**
 * One direction of a data channel: ordered and reliable over datagrams that are delayed, reordered and lost. So a
 * lost packet shows as delay, of its own message and of each one behind it. The window, the resend timer and the
 * delayed answers follow dcSCTP; without them a bad network would carry more than it does.
 */
export class SimulatedOrderedChannel<Message> {
    private readonly input: SimulatedOrderedChannel.Input<Message>;
    private hasSenderEnded = false;

    private readonly queue: Packet<Message>[] = [];
    private queuedBytes = 0;
    private readonly outstanding = new Map<number, Packet<Message>>();
    private nextNumber = 1;
    private inFlightBytes = 0;
    private windowBytes = FIRST_WINDOW_PACKETS * PACKET_BYTES;
    private slowStartBytes = Infinity;
    private partlyAnsweredBytes = 0;
    /** Until this packet has arrived, one loss has already narrowed the window. */
    private recoversUntil = 0;
    private smoothedRoundTripMs: number | undefined;
    private roundTripVarianceMs = 0;
    private resendTimeoutMs = FIRST_RESEND_TIMEOUT_MS;
    /** Doubles with each timeout in a row; an answer that brings progress starts it again. */
    private backoff = 1;
    private cancelResendTimer: (() => void) | undefined;

    private readonly early = new Map<number, Message | undefined>();
    private arrivedThrough = 0;
    private unansweredPackets = 0;
    private cancelAnswerTimer: (() => void) | undefined;

    constructor(input: SimulatedOrderedChannel.Input<Message>) {
        this.input = input;
    }

    /** What waits for the window; the packets under way do not count, as in Chromium. */
    getQueuedBytes(): number {
        return this.queuedBytes;
    }

    send(message: Message, bytes: number): void {
        for (let sent = 0; sent < bytes || sent === 0; sent += PACKET_BYTES) {
            const isLast = sent + PACKET_BYTES >= bytes;
            this.queue.push({
                number: this.nextNumber,
                bytes: Math.min(PACKET_BYTES, bytes - sent),
                message: isLast ? message : undefined,
                sentAtMs: 0,
                missingReports: 0,
                state: 'in-flight',
                wasResent: false
            });
            this.nextNumber += 1;
        }
        this.queuedBytes += bytes;
        this.sendWhatFits();
    }

    /** The sending end is gone: no packet leaves any more or again. Those under way go on, as in Chromium. */
    endSending(): void {
        this.hasSenderEnded = true;
        this.cancelResendTimer?.();
    }

    private sendWhatFits(): void {
        for (const packet of this.outstanding.values()) {
            if (packet.state === 'lost' && this.inFlightBytes < this.windowBytes) {
                packet.wasResent = true;
                this.sendPacket(packet);
            }
        }
        const queuedBefore = this.queuedBytes;
        while (this.queue.length > 0 && this.inFlightBytes < this.windowBytes) {
            const packet = this.queue.shift()!;
            this.queuedBytes -= packet.bytes;
            this.outstanding.set(packet.number, packet);
            this.sendPacket(packet);
        }
        if (this.queuedBytes < queuedBefore) {
            this.input.onQueueDrained();
        }
    }

    private sendPacket(packet: Packet<Message>): void {
        const { clock, network, linkName } = this.input;
        packet.state = 'in-flight';
        packet.sentAtMs = clock.nowMs();
        packet.missingReports = 0;
        this.inFlightBytes += packet.bytes;
        const isAnsweredAtOnce = this.windowBytes < PROMPT_ANSWER_WINDOW_PACKETS * PACKET_BYTES;
        network.sendDatagram({
            linkName,
            sizeBytes: packet.bytes + HEADER_BYTES,
            arrive: () => this.acceptPacket(packet, isAnsweredAtOnce)
        });
        this.cancelResendTimer ?? this.armResendTimer();
    }

    private armResendTimer(): void {
        this.cancelResendTimer?.();
        this.cancelResendTimer = this.input.clock.schedule(
            Math.max(this.resendTimeoutMs, Math.min(this.resendTimeoutMs * this.backoff, LONGEST_BACKOFF_MS)),
            () => this.resendAll()
        );
    }

    /** No answer came in time: everything under way is taken for lost, and the window starts again from one packet. */
    private resendAll(): void {
        this.cancelResendTimer = undefined;
        if (this.outstanding.size === 0) {
            return;
        }
        this.slowStartBytes = Math.max(this.windowBytes / 2, LEAST_WINDOW_PACKETS * PACKET_BYTES);
        this.windowBytes = PACKET_BYTES;
        this.backoff *= 2;
        for (const packet of this.outstanding.values()) {
            this.markLost(packet);
        }
        this.sendWhatFits();
    }

    private markLost(packet: Packet<Message>): void {
        if (packet.state === 'in-flight') {
            packet.state = 'lost';
            this.inFlightBytes -= packet.bytes;
        }
    }

    private acceptPacket({ number, message }: Packet<Message>, isAnsweredAtOnce: boolean): void {
        if (!this.input.canReceive()) {
            return;
        }
        this.input.onPacketArrived('receiver');
        const isRepeat = number <= this.arrivedThrough || this.early.has(number);
        if (!isRepeat) {
            this.early.set(number, message);
        }
        const arrived: Message[] = [];
        while (this.early.has(this.arrivedThrough + 1)) {
            this.arrivedThrough += 1;
            const whole = this.early.get(this.arrivedThrough);
            this.early.delete(this.arrivedThrough);
            if (whole !== undefined) {
                arrived.push(whole);
            }
        }
        this.unansweredPackets += 1;
        if (isAnsweredAtOnce || isRepeat || this.early.size > 0 || this.unansweredPackets >= 2) {
            this.sendAnswer();
        }
        else {
            this.cancelAnswerTimer ??= this.input.clock.schedule(LONGEST_ACK_DELAY_MS, () => this.sendAnswer());
        }
        arrived.forEach(this.input.deliver);
    }

    private sendAnswer(): void {
        this.cancelAnswerTimer?.();
        this.cancelAnswerTimer = undefined;
        this.unansweredPackets = 0;
        if (!this.input.canReceive()) {
            return;
        }
        const through = this.arrivedThrough;
        const early = new Set(this.early.keys());
        this.input.network.sendDatagram({
            linkName: this.input.answerLinkName,
            sizeBytes: HEADER_BYTES + 16 + 4 * early.size,
            arrive: () => this.acceptAnswer(through, early)
        });
    }

    private acceptAnswer(through: number, early: ReadonlySet<number>): void {
        if (this.hasSenderEnded) {
            return;
        }
        this.input.onPacketArrived('sender');
        const lowestBefore = this.readLowestOutstanding();
        const newlyArrived = [...this.outstanding.values()].filter((packet) =>
            packet.state !== 'arrived' && (packet.number <= through || early.has(packet.number))
        );
        const measured = newlyArrived.findLast((packet) => !packet.wasResent);
        if (measured !== undefined) {
            this.measureRoundTrip(this.input.clock.nowMs() - measured.sentAtMs);
        }
        for (const packet of newlyArrived) {
            if (packet.state === 'in-flight') {
                this.inFlightBytes -= packet.bytes;
            }
            packet.state = 'arrived';
        }
        for (const number of [...this.outstanding.keys()].filter((candidate) => candidate <= through)) {
            this.outstanding.delete(number);
        }
        this.reportMissing(newlyArrived.at(-1)?.number ?? 0);
        const hasAdvanced = lowestBefore !== undefined && this.readLowestOutstanding() !== lowestBefore;
        if (hasAdvanced) {
            this.backoff = 1;
            this.widenWindow(newlyArrived.reduce((sum, { bytes }) => sum + bytes, 0), through);
            this.cancelResendTimer?.();
            this.cancelResendTimer = undefined;
        }
        this.sendWhatFits();
        if (this.outstanding.size > 0 && this.cancelResendTimer === undefined) {
            this.armResendTimer();
        }
    }

    private readLowestOutstanding(): number | undefined {
        return this.outstanding.keys().next().value;
    }

    /** Each packet below the highest one just answered has been overtaken once more. */
    private reportMissing(highestAnswered: number): void {
        let hasLost = false;
        for (const packet of this.outstanding.values()) {
            if (packet.state !== 'in-flight' || packet.number >= highestAnswered) {
                continue;
            }
            packet.missingReports += 1;
            if (packet.missingReports >= MISSING_REPORTS) {
                this.markLost(packet);
                hasLost = true;
            }
        }
        if (hasLost && (this.readLowestOutstanding() ?? 0) > this.recoversUntil) {
            this.slowStartBytes = Math.max(this.windowBytes / 2, LEAST_WINDOW_PACKETS * PACKET_BYTES);
            this.windowBytes = this.slowStartBytes;
            this.recoversUntil = [...this.outstanding.keys()].at(-1)!;
        }
    }

    private widenWindow(answeredBytes: number, through: number): void {
        if (through < this.recoversUntil) {
            return;
        }
        if (this.windowBytes <= this.slowStartBytes) {
            this.windowBytes += Math.min(answeredBytes, PACKET_BYTES);
            return;
        }
        this.partlyAnsweredBytes += answeredBytes;
        if (this.partlyAnsweredBytes >= this.windowBytes) {
            this.partlyAnsweredBytes -= this.windowBytes;
            this.windowBytes += PACKET_BYTES;
        }
    }

    private measureRoundTrip(roundTripMs: number): void {
        if (this.smoothedRoundTripMs === undefined) {
            this.smoothedRoundTripMs = roundTripMs;
            this.roundTripVarianceMs = roundTripMs / 2;
        }
        else {
            const difference = roundTripMs - this.smoothedRoundTripMs;
            this.smoothedRoundTripMs += difference / 8;
            this.roundTripVarianceMs += (Math.abs(difference) - this.roundTripVarianceMs) / 4;
        }
        const variance = Math.max(this.roundTripVarianceMs * 4, LEAST_ROUND_TRIP_VARIANCE_MS);
        this.resendTimeoutMs = Math.min(
            LONGEST_RESEND_TIMEOUT_MS,
            Math.max(SHORTEST_RESEND_TIMEOUT_MS, this.smoothedRoundTripMs + variance)
        );
    }
}
