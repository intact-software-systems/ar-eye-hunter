import type { OnDirectWebSocketServerMessageCallback } from '../../queue-message-callbacks.ts';

/** What takes the authorized messages that skip the inbound runtime: those of a direct topic, and those passed on fast. */
export class WsQueueBoxServerDirectCallbacks {
    readonly #byTopicId = new Map<string, OnDirectWebSocketServerMessageCallback>();
    #fast: OnDirectWebSocketServerMessageCallback | undefined;

    setTopic(topicId: string, callback: OnDirectWebSocketServerMessageCallback): void {
        this.#byTopicId.set(topicId, callback);
    }

    setFast(callback: OnDirectWebSocketServerMessageCallback): void {
        this.#fast = callback;
    }

    getTopic(topicId: string): OnDirectWebSocketServerMessageCallback | undefined {
        return this.#byTopicId.get(topicId);
    }

    getFast(): OnDirectWebSocketServerMessageCallback | undefined {
        return this.#fast;
    }
}
