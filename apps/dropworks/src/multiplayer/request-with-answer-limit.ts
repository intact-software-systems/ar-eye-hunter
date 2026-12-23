const ROOM_ANSWER_LIMIT_MS = 15_000;

/**
 * Sends one or more requests to the room that share one limit: without an answer by then they have failed, so what waits
 * behind them goes on. The room may still apply a save given up this way. The seat's own signal ends them as well.
 */
export async function requestWithAnswerLimit<T>(
    seatSignal: AbortSignal,
    request: (signal: AbortSignal) => Promise<T>
): Promise<T> {
    const limit = AbortSignal.timeout(ROOM_ANSWER_LIMIT_MS);
    try {
        return await request(AbortSignal.any([seatSignal, limit]));
    }
    catch (error) {
        // The browser words its own timeout for developers; a player reads this one.
        throw limit.aborted && !seatSignal.aborted
            ? new Error('The room did not answer in time.', { cause: error })
            : error;
    }
}
