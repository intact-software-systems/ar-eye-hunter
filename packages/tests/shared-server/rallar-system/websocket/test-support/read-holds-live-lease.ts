/** The WebSocket lifecycle's own-lease port for a test that does not exercise fencing: the process holds its lease. */
export function readHoldsLiveLease(): Promise<boolean> {
    return Promise.resolve(true);
}
