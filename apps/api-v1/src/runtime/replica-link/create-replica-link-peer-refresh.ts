/**
 * Reads the peers and applies them, one read at a time. A request made while a read is in flight is answered by
 * one further read that starts after it: the read in flight may have started before what the request is about
 * was written.
 */
export function createReplicaLinkPeerRefresh<Peers>(
    read: () => Promise<Peers>,
    apply: (peers: Peers) => void
): () => Promise<void> {
    let inFlight: Promise<void> | undefined;
    let next: Promise<void> | undefined;
    const run = (): Promise<void> => {
        const current = read().then(apply).finally(() => {
            inFlight = undefined;
        });
        inFlight = current;
        return current;
    };
    return () => {
        if (inFlight === undefined) {
            return run();
        }
        next ??= inFlight.catch(() => undefined).then(() => {
            next = undefined;
            return run();
        });
        return next;
    };
}
