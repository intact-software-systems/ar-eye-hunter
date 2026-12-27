import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { RTC_SIGNALING_STAGES } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { recordRallarTiming, type RallarTimingSink } from '../observability/timing.ts';

export type RtcSignalRelayStage = typeof RTC_SIGNALING_STAGES.relay[number];
export type RtcSignalReceiverStage = typeof RTC_SIGNALING_STAGES.receiver[number];

export interface RtcSignalTimingSubject {
    readonly message: ALMessage;
    readonly recipientSessionId: string;
    /** When the signal reached this process's delivery. */
    readonly atEpochMs: number;
}

export interface RtcSignalRelayTimingInput {
    readonly sink: RallarTimingSink | undefined;
    readonly signal: RtcSignalTimingSubject;
    readonly operation: RtcSignalRelayStage;
    readonly endedAtEpochMs: number;
}

/** The row of a signal from a client of this process, timed from its arrival at the delivery. */
export function recordRtcSignalRelayTiming(input: RtcSignalRelayTimingInput): void {
    const { signal, operation } = input;
    const durationMs = Math.max(0, input.endedAtEpochMs - signal.atEpochMs);
    recordRallarTiming({
        sink: input.sink,
        status: 'ok',
        durationMs,
        event: {
            component: 'rtc-signaling-relay',
            operation,
            sessionId: signal.recipientSessionId,
            traceId: signal.message.id.traceId,
            details: {
                msgId: signal.message.id.msgId,
                senderId: signal.message.id.senderId,
                recipientCount: operation === 'local-send' ? 1 : 0,
                sentCount: operation === 'local-send' ? 1 : 0,
                ...(operation === 'local-send' ? { socketSendMs: durationMs } : {})
            }
        }
    });
}

export interface RtcSignalReceiverTimingInput {
    readonly sink: RallarTimingSink | undefined;
    readonly signal: RtcSignalTimingSubject;
    readonly operation: RtcSignalReceiverStage;
    readonly peerStreamId: string;
    readonly ownStreamId: string;
    readonly socket: Pick<ConnectionContext, 'generationStartedAtEpochMs'> | undefined;
}

/** The row of a signal from a link. `no-local-socket` speaks of this process's connections only. */
export function recordRtcSignalReceiverTiming(input: RtcSignalReceiverTimingInput): void {
    const { signal, operation } = input;
    recordRallarTiming({
        sink: input.sink,
        status: operation === 'send-failed' ? 'error' : 'ok',
        durationMs: 0,
        event: {
            component: 'rtc-signaling-receiver',
            operation,
            sessionId: signal.recipientSessionId,
            traceId: signal.message.id.traceId,
            details: {
                senderId: signal.message.id.senderId,
                msgId: signal.message.id.msgId,
                publisherId: input.peerStreamId,
                receiverId: input.ownStreamId,
                sentCount: operation === 'local-send' ? 1 : 0,
                socketGenerationStartedAtEpochMs: input.socket?.generationStartedAtEpochMs
            }
        }
    });
}
