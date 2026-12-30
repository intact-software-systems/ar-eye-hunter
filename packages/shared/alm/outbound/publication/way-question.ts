/** How much longer than the quickest answer one may take before what went before the question counts as waiting. */
const LATE_ANSWER_MS = 100;

/**
 * One way out of a page, judged by questions that travel it behind the values: an answer comes after everything sent
 * before its question, so a late one tells of a queue wherever it stands. The quickest answer is the time of the way
 * with nothing on it. At most one question is open.
 */
export class WayQuestion {
    #openSinceMs: number | undefined;
    #quickestAnswerMs = Number.POSITIVE_INFINITY;

    isOpen(): boolean {
        return this.#openSinceMs !== undefined;
    }

    recordAsked(nowMs: number): void {
        this.#openSinceMs = nowMs;
    }

    recordAnswered(nowMs: number): void {
        if (this.#openSinceMs !== undefined) {
            this.#quickestAnswerMs = Math.min(this.#quickestAnswerMs, nowMs - this.#openSinceMs);
            this.#openSinceMs = undefined;
        }
    }

    /** False before the first answer: nothing says yet how long the free way takes. */
    isAnswerLate(nowMs: number): boolean {
        return this.#openSinceMs !== undefined &&
            nowMs - this.#openSinceMs >= this.#quickestAnswerMs + LATE_ANSWER_MS;
    }
}
