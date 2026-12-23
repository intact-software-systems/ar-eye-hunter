/** The wait a refusal's `Retry-After` states, as seconds or as a date, or undefined where it states none. */
export function readRetryAfterMs(headers: Headers | undefined, nowMs: number): number | undefined {
    const raw = headers?.get('retry-after');
    if (!raw) {
        return undefined;
    }
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) {
        return seconds * 1_000;
    }
    const retryAt = Date.parse(raw);
    return Number.isFinite(retryAt) ? Math.max(0, retryAt - nowMs) : undefined;
}
