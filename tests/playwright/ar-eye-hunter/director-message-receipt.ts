import { findInFrame, type JsonObject } from './director-frame-capture.ts';
import type { MarkedPageFrame } from './marked-page-frames.ts';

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

/** The first message the page sent whose frame holds `mark`; it throws when the page sent none. */
export function readFirstDirectorSend(frames: readonly MarkedPageFrame[], mark: string): DirectorMessageSend {
    const frame = frames.find(({ direction, text }) => direction === 'sent' && text.includes(mark));
    if (frame === undefined) {
        throw new Error(`The page sent no message that holds ${mark}.`);
    }
    const { id, route, delivery }: SentMessageFrame = JSON.parse(frame.text);
    return { msgId: id.msgId, senderId: id.senderId, topicId: route.topicId, delivery };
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
