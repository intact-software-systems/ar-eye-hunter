import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { isALFastMessage } from '../../../al-contracts/publication/is-al-fast-message.ts';
import type { OnDirectWebSocketServerMessageCallback } from '../../queue-message-callbacks.ts';

/** What takes the authorized messages that skip the inbound runtime: those of a direct topic, and those sent as fast. */
export class WsQueueBoxServerDirectCallbacks {
    readonly #byTopicId = new Map<string, OnDirectWebSocketServerMessageCallback>();
    #fast: OnDirectWebSocketServerMessageCallback | undefined;

    setTopic(topicId: string, callback: OnDirectWebSocketServerMessageCallback): void {
        this.#byTopicId.set(topicId, callback);
    }

    setFast(callback: OnDirectWebSocketServerMessageCallback): void {
        this.#fast = callback;
    }

    /** A fast message is the fast callback's whatever its topic. */
    read(message: ALMessage): OnDirectWebSocketServerMessageCallback | undefined {
        return isALFastMessage(message) ? this.#fast : this.#byTopicId.get(message.route.topicId);
    }
}
