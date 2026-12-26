export function age(now: number, observedAt: number | undefined): string {
    if (observedAt === undefined) {
        return 'unknown';
    }
    const elapsed = Math.max(0, now - observedAt);
    return (elapsed > 30000 ? 'stale · ' : '') + Math.floor(elapsed / 1000) + 's ago';
}

export function count(value: number | undefined) {
    return value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : 'unknown';
}
