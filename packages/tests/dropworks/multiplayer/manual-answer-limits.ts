import { vi } from 'vitest';

export interface ManualAnswerLimits {
    /** The room's time to answer is over for every request sent so far. */
    expire(): void;
}

/** Takes over the time limits of the room's requests; `vi.restoreAllMocks` gives them back. */
export function takeAnswerLimits(): ManualAnswerLimits {
    const limits: AbortController[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
        const limit = new AbortController();
        limits.push(limit);
        return limit.signal;
    });
    return {
        expire: () => {
            for (const limit of limits.splice(0)) {
                limit.abort(new DOMException('signal timed out', 'TimeoutError'));
            }
        }
    };
}

/** A request nobody answers: it ends only with its signal, as a fetch does. */
export function waitUnanswered(signal: AbortSignal | undefined): Promise<never> {
    return new Promise((_resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason);
        }
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
}
