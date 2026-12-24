const OUTCOME_POLL_MS = 25;

/** Whether `read` answered true before the time ran out; an outcome that never arrives is an observation, not an error. */
export async function waitForOutcome(read: () => boolean, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (!read()) {
        if (Date.now() >= deadline) {
            return false;
        }
        await pauseFor(OUTCOME_POLL_MS);
    }
    return true;
}

export async function pauseFor(durationMs: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, durationMs)));
}
