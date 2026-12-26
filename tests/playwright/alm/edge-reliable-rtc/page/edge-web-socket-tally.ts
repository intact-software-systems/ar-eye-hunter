import {
    EDGE_TRIAL_DATA_TYPE_ID,
    type EdgeTrialWebSocketCounts,
    type EdgeTrialWebSocketDirection
} from '../edge-trial-contract.ts';

/** The envelope puts its own id and type before anything a payload could name, so the first match is the envelope's. */
const MESSAGE_ID = /"msgId":"([^"]+)"/;
const TYPE_ID = /"typeId":"([^"]+)"/;
const CONFIRMATION_TYPE = /^al\.control\.(ack|receipt)\./;
/** A control's route names the message it is about. */
const CONTROLLED_MESSAGE_ID = /"topicId":"al-control","resourceId":"([^"]+)"/;

/**
 * Counts the messages of a page's WebSocket. The page also confirms the server's room events there, so an ACK is the
 * trial's only when it names a trial message that this WebSocket carried.
 */
export class EdgeWebSocketTally {
    readonly counts: EdgeTrialWebSocketCounts = { sent: createNoCounts(), received: createNoCounts() };
    private readonly trialMessageIds = new Set<string>();

    countSent(text: string): void {
        this.count(this.counts.sent, text);
    }

    countReceived(text: string): void {
        this.count(this.counts.received, text);
    }

    private count(direction: EdgeTrialWebSocketDirection, text: string): void {
        const count = direction[this.resolveKind(text)];
        count.frames += 1;
        count.bytes += text.length;
    }

    private resolveKind(text: string): keyof EdgeTrialWebSocketDirection {
        const typeId = TYPE_ID.exec(text)?.[1] ?? '';
        if (typeId === EDGE_TRIAL_DATA_TYPE_ID) {
            this.trialMessageIds.add(MESSAGE_ID.exec(text)![1]!);
            return 'data';
        }
        const isConfirmation = CONFIRMATION_TYPE.test(typeId) &&
            this.trialMessageIds.has(CONTROLLED_MESSAGE_ID.exec(text)?.[1] ?? '');
        return isConfirmation ? 'confirmations' : 'other';
    }
}

function createNoCounts(): EdgeTrialWebSocketDirection {
    return { data: { frames: 0, bytes: 0 }, confirmations: { frames: 0, bytes: 0 }, other: { frames: 0, bytes: 0 } };
}
