import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { WsServerLiveSendResult } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { RTC_SIGNALING_RECEIVER_STAGES } from '@shared/webrtc/rtc-signaling-diagnostics.ts';

import { recordRallarTiming, type RallarTimingSink } from '../observability/timing.ts';
import { isRtcSignalingMessage, type LiveWsNotice } from './live-ws-notice.ts';

export interface RtcSignalingReceiverTiming {
    readonly timing?: RallarTimingSink;
    readonly publisherId: string;
    readonly readSocket?: (
        sessionId: string
    ) => { readonly isOpen: boolean; readonly generationStartedAtEpochMs: number; } | undefined;
}

type ReceiverStage = typeof RTC_SIGNALING_RECEIVER_STAGES[number];

export function recordExpiredRtcNotice(receiver: RtcSignalingReceiverTiming, notice: LiveWsNotice): void {
    // An expired key has no topic or trace. Do not fetch expired content for diagnostics.
    if (notice.delivery === 'inline' && notice.publisherId !== receiver.publisherId) {
        recordRtcReceiverOutcome({ receiver, notice, message: notice.message, outcome: 'expired-on-receipt' });
    }
}

function resolveSendStage(result: WsServerLiveSendResult): ReceiverStage {
    if (result.status === 'expired') {
        return 'expired-on-receipt';
    }
    if (result.failedCount > 0) {
        return 'send-failed';
    }
    return result.sentCount > 0 ? 'local-send' : 'ineligible';
}

interface RtcReceiverOutcome {
    readonly receiver: RtcSignalingReceiverTiming | undefined;
    readonly notice: LiveWsNotice;
    readonly message: ALMessage;
    readonly outcome: 'expired-on-receipt' | 'ineligible' | 'send-failed' | WsServerLiveSendResult;
}

/** Socket presence reflects only this receiver's connection table, never a cluster-wide disconnection. */
export function recordRtcReceiverOutcome({ receiver, notice, message, outcome }: RtcReceiverOutcome): void {
    if (!receiver?.timing || message.targets?.mode !== 'unicast' || !isRtcSignalingMessage(message)) {
        return;
    }
    const sessionId = message.targets.toPeerId;
    const socket = receiver.readSocket?.(sessionId);
    const result = typeof outcome === 'string' ? undefined : outcome;
    const stage = typeof outcome === 'string' ? outcome : resolveSendStage(outcome);
    const operation = stage === 'ineligible' && receiver.readSocket && !socket?.isOpen ? 'no-local-socket' : stage;
    recordRallarTiming({
        sink: receiver.timing,
        status: operation === 'send-failed' ? 'error' : 'ok',
        durationMs: 0,
        event: {
            component: 'rtc-signaling-receiver',
            operation,
            sessionId,
            traceId: message.id.traceId,
            details: {
                senderId: message.id.senderId,
                msgId: message.id.msgId,
                publisherId: notice.publisherId,
                receiverId: receiver.publisherId,
                sentCount: result?.sentCount ?? 0,
                socketGenerationStartedAtEpochMs: socket?.generationStartedAtEpochMs
            }
        }
    });
}
