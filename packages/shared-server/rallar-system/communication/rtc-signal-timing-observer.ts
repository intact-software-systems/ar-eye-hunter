import type { RTC_SIGNALING_STAGES } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import type { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { recordRallarTiming, type RallarTimingSink } from '../observability/timing.ts';
import type { DirectMessageDelivery } from './direct-message-delivery.ts';

type RtcSignalRelayStage = typeof RTC_SIGNALING_STAGES.relay[number];
type RtcSignalReceiverStage = typeof RTC_SIGNALING_STAGES.receiver[number];

export namespace RtcSignalTimingObserver {
    export interface Dependencies {
        readonly timing: RallarTimingSink;
        /** Names this process in the rows. */
        readonly ownStreamId: string;
        readonly nowEpochMs: () => number;
        readonly connections: Pick<JsonWebSocketServer['connections'], 'get'>;
    }
}

/** Records one timing row for each signal this process took, named for where it went. */
export class RtcSignalTimingObserver implements DirectMessageDelivery.Observer {
    readonly #dependencies: RtcSignalTimingObserver.Dependencies;

    constructor(dependencies: RtcSignalTimingObserver.Dependencies) {
        this.#dependencies = dependencies;
    }

    /** The row of a signal from a client of this process, timed from its arrival at the delivery. */
    onAccepted(subject: DirectMessageDelivery.Subject, outcome: DirectMessageDelivery.Outcome): void {
        const { timing, nowEpochMs } = this.#dependencies;
        const operation = toRelayStage(outcome);
        const { id } = subject.message;
        const durationMs = Math.max(0, nowEpochMs() - subject.atEpochMs);
        recordRallarTiming({
            sink: timing,
            status: 'ok',
            durationMs,
            event: {
                component: 'rtc-signaling-relay',
                operation,
                sessionId: readRecipientSessionId(subject),
                traceId: id.traceId,
                details: {
                    msgId: id.msgId,
                    senderId: id.senderId,
                    recipientCount: operation === 'local-send' ? 1 : 0,
                    sentCount: operation === 'local-send' ? 1 : 0,
                    ...(operation === 'local-send' ? { socketSendMs: durationMs } : {})
                }
            }
        });
    }

    /** The row of a signal from a link. `no-local-socket` speaks of this process's connections only. */
    onReceived(
        subject: DirectMessageDelivery.Subject,
        outcome: DirectMessageDelivery.Outcome,
        peerStreamId: string
    ): void {
        const { timing, ownStreamId, connections } = this.#dependencies;
        const operation = toReceiverStage(outcome);
        const { id } = subject.message;
        const sessionId = readRecipientSessionId(subject);
        const socket = sessionId === undefined ? undefined : connections.get(sessionId);
        recordRallarTiming({
            sink: timing,
            status: operation === 'send-failed' ? 'error' : 'ok',
            durationMs: 0,
            event: {
                component: 'rtc-signaling-receiver',
                operation,
                sessionId,
                traceId: id.traceId,
                details: {
                    senderId: id.senderId,
                    msgId: id.msgId,
                    publisherId: peerStreamId,
                    receiverId: ownStreamId,
                    sentCount: operation === 'local-send' ? 1 : 0,
                    socketGenerationStartedAtEpochMs: socket?.generationStartedAtEpochMs
                }
            }
        });
    }
}

function readRecipientSessionId({ message }: DirectMessageDelivery.Subject): string | undefined {
    return message.targets?.mode === 'unicast' ? message.targets.toPeerId : undefined;
}

function toRelayStage(outcome: DirectMessageDelivery.Outcome): RtcSignalRelayStage {
    if (outcome.isExpired) {
        return 'expired-before-dispatch';
    }
    if (outcome.written > 0) {
        return 'local-send';
    }
    return outcome.forwarded > 0 ? 'link-send' : 'undelivered';
}

function toReceiverStage(outcome: DirectMessageDelivery.Outcome): RtcSignalReceiverStage {
    if (outcome.notHere > 0) {
        return 'no-local-socket';
    }
    if (outcome.isExpired) {
        return 'expired-on-receipt';
    }
    if (outcome.leaseNotValid > 0) {
        return 'ineligible';
    }
    return outcome.written > 0 ? 'local-send' : 'send-failed';
}
