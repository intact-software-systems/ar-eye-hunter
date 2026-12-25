const SETTLE_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 5;

/** Reads until there is a value. The bound is time and not a count of reads, so a slow machine only waits longer. */
export async function waitFor<T>(
    label: string,
    read: () => Promise<T | undefined>,
    timeoutMs: number = SETTLE_TIMEOUT_MS
): Promise<T> {
    const deadline = performance.now() + timeoutMs;
    do {
        const value = await read();
        if (value !== undefined) {
            return value;
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
    while (performance.now() < deadline);
    throw new Error(`Timed out after ${timeoutMs} ms waiting for ${label}`);
}

export async function waitUntil(
    label: string,
    isSettled: () => boolean | Promise<boolean>,
    timeoutMs: number = SETTLE_TIMEOUT_MS
): Promise<void> {
    await waitFor(label, async () => (await isSettled()) || undefined, timeoutMs);
}
