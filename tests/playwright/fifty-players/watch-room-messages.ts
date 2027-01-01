import type { Page } from '@playwright/test';

import type { MessageTimes } from './machine-run.ts';

interface SentMessage {
    readonly sender: Page;
    readonly atEpochMs: number;
    readonly times: MessageTimesDraft;
    arrived: boolean;
}

interface MessageTimesDraft {
    readonly arrivedAfterMs: number[];
    neverArrived: number;
}

/** The parts of a message on the WebSocket that tell whose it is and whether it is for the room. */
interface MessageFrame {
    readonly id?: { readonly msgId?: string; };
    readonly targets?: { readonly groupRef?: unknown; };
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

    follow(page: Page): void {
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

    private noteSent(sender: Page, payload: string | Buffer): void {
        const { times } = this;
        const message = toMessageFrame(payload);
        const msgId = message?.id?.msgId;
        if (
            times !== undefined && msgId !== undefined && message?.targets?.groupRef !== undefined &&
            !this.sent.has(msgId)
        ) {
            this.sent.set(msgId, { sender, atEpochMs: Date.now(), times, arrived: false });
            times.neverArrived++;
        }
    }

    private noteReceived(receiver: Page, payload: string | Buffer): void {
        const message = this.sent.get(toMessageFrame(payload)?.id?.msgId ?? '');
        if (message === undefined || message.sender === receiver) {
            return;
        }
        message.times.arrivedAfterMs.push(Date.now() - message.atEpochMs);
        message.times.neverArrived -= Number(!message.arrived);
        message.arrived = true;
    }
}

function createMessageTimes(): MessageTimesDraft {
    return { arrivedAfterMs: [], neverArrived: 0 };
}

function toMessageFrame(payload: string | Buffer): MessageFrame | undefined {
    try {
        return JSON.parse(String(payload));
    }
    catch {
        return undefined;
    }
}
