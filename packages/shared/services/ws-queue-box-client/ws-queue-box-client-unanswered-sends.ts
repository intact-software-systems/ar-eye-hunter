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

/**
 * How long a silent server is given. The page looks again every 2 s after it admitted the send, and hands the copy over
 * a little after that, so 10 s would end just after the fifth look: this makes it the look at 10 s, then at 20 s.
 */
const ANSWER_WAIT_MS = 9_000;
/** A send keeps its place past its second hand-over, which comes at the look at 10 s. */
const PLACE_KEPT_MS = 2 * ANSWER_WAIT_MS;

/**
 * The sends handed to the page's WebSocket that the server may still answer. An open WebSocket keeps its order and
 * loses nothing, so a second copy behind the first only makes the queue longer. A copy is awaited no more once
 * - the server answered it, or a send handed over after it: the server read this one too and said nothing, as it does
 *   for a refusal past its budget;
 * - the WebSocket was replaced; or
 * - its wait ran out.
 */
export class WsQueueBoxClientUnansweredSends {
    #socket: WebSocket | undefined;
    /**
     * When each send was last handed over, in the order of their first hand-overs: an answer to a send that was handed
     * over twice may be to its first copy, and then says nothing about the sends in between.
     */
    readonly #sentAtMs = new Map<string, number>();

    recordSent({ msgId, socket, nowMs }: WsQueueBoxClientUnansweredSends.Send): void {
        if (this.#socket !== socket) {
            this.#socket = socket;
            this.#sentAtMs.clear();
        }
        for (const [sentMsgId, sentAtMs] of this.#sentAtMs) {
            if (nowMs - sentAtMs < PLACE_KEPT_MS) {
                break;
            }
            this.#sentAtMs.delete(sentMsgId);
        }
        this.#sentAtMs.set(msgId, nowMs);
    }

    /** The server named this send in a receipt, a refusal or any other control. */
    recordAnswered(msgId: string): void {
        if (!this.#sentAtMs.has(msgId)) {
            return;
        }
        for (const sentMsgId of this.#sentAtMs.keys()) {
            this.#sentAtMs.delete(sentMsgId);
            if (sentMsgId === msgId) {
                return;
            }
        }
    }

    isAwaited({ msgId, socket, nowMs }: WsQueueBoxClientUnansweredSends.Question): boolean {
        const sentAtMs = socket === this.#socket ? this.#sentAtMs.get(msgId) : undefined;
        return sentAtMs !== undefined && nowMs - sentAtMs < ANSWER_WAIT_MS;
    }
}
