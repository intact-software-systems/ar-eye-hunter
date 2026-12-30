export namespace WsQueueBoxClientUnansweredSends {
    export interface Send {
        readonly msgId: string;
        readonly socket: WebSocket;
        readonly nowMs: number;
    }

    export interface Question {
        readonly msgId: string;
        /** The page's WebSocket now; undefined while it has none. */
        readonly socket: WebSocket | undefined;
        readonly nowMs: number;
    }
}

/** How long a silent server is given: a third of a command's 30 s, so its three tries still fit its life. */
const ANSWER_WAIT_MS = 10_000;

/**
 * The sends handed to the page's WebSocket that the server may still answer. An open WebSocket keeps its order and
 * loses nothing, so a second copy behind the first only makes the queue longer. A copy is awaited no more once the
 * server refused it, the WebSocket was replaced, or its wait ran out, which covers a frame the server took and never
 * answered. It holds only the current WebSocket's sends of the last `ANSWER_WAIT_MS`.
 */
export class WsQueueBoxClientUnansweredSends {
    #socket: WebSocket | undefined;
    /** When each send was last handed over, oldest first. */
    readonly #sentAtMs = new Map<string, number>();

    recordSent({ msgId, socket, nowMs }: WsQueueBoxClientUnansweredSends.Send): void {
        if (this.#socket !== socket) {
            this.#socket = socket;
            this.#sentAtMs.clear();
        }
        for (const [sentMsgId, sentAtMs] of this.#sentAtMs) {
            if (nowMs - sentAtMs < ANSWER_WAIT_MS) {
                break;
            }
            this.#sentAtMs.delete(sentMsgId);
        }
        this.#sentAtMs.delete(msgId);
        this.#sentAtMs.set(msgId, nowMs);
    }

    recordRefused(msgId: string): void {
        this.#sentAtMs.delete(msgId);
    }

    isAwaited({ msgId, socket, nowMs }: WsQueueBoxClientUnansweredSends.Question): boolean {
        const sentAtMs = socket === this.#socket ? this.#sentAtMs.get(msgId) : undefined;
        return sentAtMs !== undefined && nowMs - sentAtMs < ANSWER_WAIT_MS;
    }
}
