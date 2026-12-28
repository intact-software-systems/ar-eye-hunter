import type { MarkedPageFrame } from '../marked-page-frames.ts';
import { findInFrame, type JsonObject } from './director-frame-capture.ts';

/** What every ALM control frame holds: an ACK a peer sends, and the server's receipt over the WebSocket. */
export const RECEIPT_FRAME_MARK = 'al.control.';

/** A message of the director's topic, as the frame its sender put out states it. */
export interface DirectorMessageSend {
    readonly msgId: string;
    readonly senderId: string;
    readonly topicId: string;
    readonly delivery: { readonly ownership: string; readonly reliability: string; readonly ack: string; };
}

interface SentMessageFrame {
    readonly id: { readonly msgId: string; readonly senderId: string; };
    readonly route: { readonly topicId: string; };
    readonly delivery: DirectorMessageSend['delivery'];
}

/** Every message the page sent whose frame holds `mark`, in order; one it sent again is there again. */
export function readDirectorSends(frames: readonly MarkedPageFrame[], mark: string): readonly DirectorMessageSend[] {
    return frames.filter(({ direction, text }) => direction === 'sent' && text.includes(mark)).map(({ text }) => {
        const { id, route, delivery }: SentMessageFrame = JSON.parse(text);
        return { msgId: id.msgId, senderId: id.senderId, topicId: route.topicId, delivery };
    });
}

/**
 * The sessions whose confirmation of the message came back to the page. Over RTC each confirms with an ACK of its own;
 * over the WebSocket the server's completed receipt names them all.
 */
export function findConfirmingSessions(frames: readonly MarkedPageFrame[], msgId: string): readonly string[] {
    const confirmed = frames.filter(({ direction }) => direction === 'received').flatMap(({ text }) =>
        findInFrame(text, (candidate) => readConfirmation(candidate, msgId)) ?? []
    );
    return [...new Set(confirmed)];
}

function readConfirmation(candidate: JsonObject, msgId: string): readonly string[] | undefined {
    const recipient = candidate['logicalRecipientPeerId'];
    if (candidate['ackedMsgId'] === msgId && candidate['status'] === 'delivered' && typeof recipient === 'string') {
        return [recipient];
    }
    const recipients = candidate['confirmedRecipientPeerIds'];
    return candidate['msgId'] === msgId && candidate['phase'] === 'complete' && Array.isArray(recipients)
        ? recipients.filter((peerId) => typeof peerId === 'string')
        : undefined;
}
