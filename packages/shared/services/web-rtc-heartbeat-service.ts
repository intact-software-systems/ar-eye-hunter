import { QRtcDataChannel } from '../webrtc/qrtc-data-channel.ts';

export const defaultMaxMissedPings = 5;
export const defaultPingFrequencyMsecs = 5000;
/** The server refuses a report of 0 ms. */
const MIN_ACCEPTED_RTT_MS = 1;
/** A forming room waits for the first report of each connection, and that one can be lost. */
const FIRST_ANSWERS_REPORTED = 3;
/** The server counts a report for 60 s, so with a ping every 5 s two regular ones in a row may be lost. */
const REGULAR_REPORT_EVERY_PINGS = 3;
/** The server keeps a tree, too, unless another is better by 10 ms and a quarter. */
const MIN_REPORTED_CHANGE_MS = 10;
const MIN_REPORTED_CHANGE_RATIO = 0.25;

const pingMessageType = 'ping';

interface PingPayload {
    readonly type: 'ping';
    readonly pingType: 'ping' | 'pong';
    /** When the heartbeat asked; negative for a question that is not the heartbeat's own. */
    readonly ts: number;
}

export interface PingResult {
    readonly peerSessionId: string;
    readonly rttMsecs: number;
    readonly version: number;
}

export namespace WebRtcHeartbeatService {
    export interface InputDto {
        readonly sessionId: string;
        readonly peerSessionId: string;
        readonly channel: QRtcDataChannel;
        readonly maxMissedPings: number;
        readonly pingFrequencyMsecs: number;
    }

    export interface Callbacks {
        readonly onHeartbeat: (result: PingResult) => Promise<void>;
        readonly onMissedHeartbeat: (peerId: string) => Promise<void>;
    }

    export interface Status {
        pingInterval: ReturnType<typeof setInterval> | undefined;
        missedPings: number;
    }

    export interface LastReport {
        /** Its place among the reports since reporting started, from 1. */
        readonly ordinal: number;
        readonly rttMsecs: number;
        pingsSince: number;
        isLastAnswerChanged: boolean;
    }
}

export class WebRtcHeartbeatService {
    private readonly status: WebRtcHeartbeatService.Status;

    private messageCallbackId: string | undefined;
    private reportingCallbacks: WebRtcHeartbeatService.Callbacks | undefined;
    private versionCounter = 1;
    private lastReport: WebRtcHeartbeatService.LastReport | undefined;

    public readonly input: WebRtcHeartbeatService.InputDto;

    constructor(
        input: WebRtcHeartbeatService.InputDto
    ) {
        this.input = input;
        this.status = {
            pingInterval: undefined,
            missedPings: 0
        };
    }

    start(callbacks: WebRtcHeartbeatService.Callbacks): void {
        if (this.status.pingInterval) {
            return;
        }

        this.startResponding();
        this.reportingCallbacks = callbacks;
        this.status.missedPings = 0;
        this.status.pingInterval = setInterval(
            () => this.writeHeartbeatPing(callbacks),
            this.input.pingFrequencyMsecs
        );
    }

    startResponding(): void {
        if (this.messageCallbackId !== undefined) {
            return;
        }

        this.messageCallbackId = this.input.peerSessionId + '-heartbeat';
        this.input.channel.onRtcMessageDo(
            this.messageCallbackId,
            {
                onMessage: async (value) => {
                    if (isHeartbeatMessage(value)) {
                        await this.receiveHeartbeatMessage(value);
                    }
                }
            },
            pingMessageType
        );
    }

    stopReporting(): void {
        if (this.status.pingInterval) {
            clearInterval(this.status.pingInterval);
            this.status.pingInterval = undefined;
        }
        this.reportingCallbacks = undefined;
        this.status.missedPings = 0;
        this.lastReport = undefined;
    }

    stop(): void {
        this.stopReporting();

        if (this.messageCallbackId) {
            this.input.channel.removeOnRtcMessageCallbackById(
                this.messageCallbackId
            );
            this.messageCallbackId = undefined;
        }
    }

    private async receiveHeartbeatMessage(message: PingPayload): Promise<void> {
        try {
            if (message.pingType === 'ping') {
                this.input.channel.sendJson(
                    {
                        type: pingMessageType,
                        pingType: 'pong',
                        ts: message.ts
                    } satisfies PingPayload
                );
            }
            else if (this.reportingCallbacks && message.ts >= 0) {
                this.status.missedPings = 0;
                const rttMsecs = Math.max(MIN_ACCEPTED_RTT_MS, Math.round(performance.now() - message.ts));
                if (!this.isReportDue(rttMsecs)) {
                    return;
                }
                this.lastReport = {
                    ordinal: (this.lastReport?.ordinal ?? 0) + 1,
                    rttMsecs,
                    pingsSince: 0,
                    isLastAnswerChanged: false
                };
                await this.reportingCallbacks.onHeartbeat({
                    peerSessionId: this.input.peerSessionId,
                    rttMsecs,
                    version: ++this.versionCounter
                });
            }
        }
        catch (error) {
            console.error('Failed to process RTC heartbeat message', error);
        }
    }

    private isReportDue(rttMsecs: number): boolean {
        const last = this.lastReport;
        if (
            last === undefined || last.ordinal < FIRST_ANSWERS_REPORTED || last.pingsSince >= REGULAR_REPORT_EVERY_PINGS
        ) {
            return true;
        }
        const changeMs = Math.abs(rttMsecs - last.rttMsecs);
        const isChanged = changeMs >= MIN_REPORTED_CHANGE_MS && changeMs >= last.rttMsecs * MIN_REPORTED_CHANGE_RATIO;
        const isConfirmed = isChanged && last.isLastAnswerChanged;
        last.isLastAnswerChanged = isChanged;
        return isConfirmed;
    }

    private async writeHeartbeatPing(callbacks: WebRtcHeartbeatService.Callbacks): Promise<void> {
        if (!this.input.channel.isOpen()) {
            this.stop();
            return;
        }
        if (this.status.missedPings >= this.input.maxMissedPings) {
            await callbacks.onMissedHeartbeat(this.input.peerSessionId);
            return;
        }

        this.status.missedPings++;
        if (this.lastReport !== undefined) {
            this.lastReport.pingsSince++;
        }
        this.input.channel.sendJson(
            {
                type: pingMessageType,
                pingType: 'ping',
                ts: performance.now()
            } satisfies PingPayload
        );
    }
}

export function isHeartbeatMessage(value: unknown): value is PingPayload {
    return typeof value === 'object' && value !== null &&
        'type' in value && value.type === 'ping' &&
        'pingType' in value && (value.pingType === 'ping' || value.pingType === 'pong') &&
        'ts' in value && typeof value.ts === 'number' && Number.isFinite(value.ts);
}

/** A question of the live pace: the other side answers it as any ping, and this side's heartbeat leaves it alone. */
export function toPacingPing(nonce: number): PingPayload {
    return { type: pingMessageType, pingType: 'ping', ts: -nonce };
}
