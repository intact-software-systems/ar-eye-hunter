import { parseALWireText } from '../../../packages/shared/al-contracts/wire-form/parse-al-wire-text.ts';
import type { GroupRef } from '../../../packages/shared/api/group-types.ts';
import type { MessageTimes } from './machine-run.ts';

interface FrameSource {
    on(event: 'framesent' | 'framereceived', listener: (frame: { readonly payload: string | Buffer; }) => void): void;
}

/** The part of a Playwright page that the times need. */
interface SocketSource {
    on(event: 'websocket', listener: (socket: FrameSource) => void): void;
}

interface SentMessage {
    /** The sender, and each page the message reached. */
    readonly seenBy: Set<SocketSource>;
    readonly atEpochMs: number;
    readonly times: MessageTimesDraft;
}

interface MessageTimesDraft {
    readonly arrivedAfterMs: number[];
    unseen: number;
}

/** The parts of a message on the WebSocket that tell whose it is and whether it is for the room. */
interface MessageFrame {
    readonly id?: { readonly msgId?: string; };
    readonly targets?: { readonly groupRef?: GroupRef; };
}

/**
 * Times what the players of one room send each other through the server, from the sender's socket to the receiver's.
 * All pages of a room run on one machine, so one clock tells both times.
 */
export class RoomMessages {
    private readonly sent = new Map<string, SentMessage>();
    private readonly whileGathering = createMessageTimes();
    private readonly whilePlaying = createMessageTimes();
    private times: MessageTimesDraft | undefined = this.whileGathering;

    follow(page: SocketSource): void {
        page.on('websocket', (socket) => {
            socket.on('framesent', ({ payload }) => this.noteSent(page, payload));
            socket.on('framereceived', ({ payload }) => this.noteReceived(page, payload));
        });
    }

    startPlay(): void {
        this.times = this.whilePlaying;
    }

    /** What is sent from here on belongs to neither: the room waits, or is lost. */
    pause(): void {
        this.times = undefined;
    }

    toRecord(): { readonly whileGathering: MessageTimes; readonly whilePlaying: MessageTimes; } {
        return { whileGathering: this.whileGathering, whilePlaying: this.whilePlaying };
    }

    private noteSent(sender: SocketSource, payload: string | Buffer): void {
        const { times } = this;
        const message = toMessageFrame(payload);
        const msgId = message?.id?.msgId;
        if (
            times !== undefined && msgId !== undefined && message?.targets?.groupRef !== undefined &&
            !this.sent.has(msgId)
        ) {
            this.sent.set(msgId, { seenBy: new Set([sender]), atEpochMs: Date.now(), times });
            times.unseen++;
        }
    }

    private noteReceived(receiver: SocketSource, payload: string | Buffer): void {
        const message = this.sent.get(toMessageFrame(payload)?.id?.msgId ?? '');
        if (message === undefined || message.seenBy.has(receiver)) {
            return;
        }
        message.times.arrivedAfterMs.push(Date.now() - message.atEpochMs);
        message.times.unseen -= Number(message.seenBy.size === 1);
        message.seenBy.add(receiver);
    }
}

function createMessageTimes(): MessageTimesDraft {
    return { arrivedAfterMs: [], unseen: 0 };
}

function toMessageFrame(payload: string | Buffer): MessageFrame | undefined {
    try {
        return parseALWireText(String(payload)) as MessageFrame;
    }
    catch {
        return undefined;
    }
}
