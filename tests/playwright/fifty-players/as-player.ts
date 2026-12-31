/** Does one step on the page of one player, counted from 1, and names both when it fails. */
export async function asPlayer<T>(player: number, step: string, work: () => Promise<T>): Promise<T> {
    try {
        return await work();
    }
    catch (error) {
        const { message, stack } = error as Error;
        const named = new Error(`player ${player} could not ${step}: ${message}`, { cause: error });
        // The place that failed says more than this one.
        named.stack = stack;
        throw named;
    }
}
