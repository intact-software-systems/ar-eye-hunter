export interface BeaconQueue {
    readonly index: number;
    readonly words: readonly string[];
}

/** A refreshed view can acknowledge some, all, or more than this tab queued. */
export function reconcileBeaconQueue(queue: BeaconQueue, confirmed: number): BeaconQueue {
    if (confirmed === queue.index) {
        return queue;
    }
    return { index: confirmed, words: queue.words.slice(Math.max(0, confirmed - queue.index)) };
}

export function enqueueBeaconWord(queue: BeaconQueue, word: string): BeaconQueue {
    return queue.words.length >= 8 ? queue : { index: queue.index, words: [...queue.words, word] };
}

export function nextBeaconBatch(queue: BeaconQueue) {
    return { index: queue.index, words: queue.words.slice(0, 4) };
}
