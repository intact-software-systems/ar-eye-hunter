/**
 * Shared Web Locks that mark a name for as long as a context of the origin lives: each holder holds the name in
 * shared mode, so holders never wait for each other, and the runtime releases a hold when its context closes.
 */
export interface SharedLockHolds {
    /** Whether a context of this origin holds the named lock. */
    readHeld(name: string): Promise<boolean>;
    /**
     * Holds the named lock, shared with every other holder, until the answered release runs or the context closes. The
     * release settles once the name is free of this hold; a hold the runtime refuses marks nothing.
     */
    startSharedHold(name: string): () => Promise<void>;
}

/** The runtime's `navigator.locks` as shared holds; undefined where the runtime has no Web Locks or cannot query them. */
export function readSharedLockHolds(): SharedLockHolds | undefined {
    const locks = globalThis.navigator?.locks;
    if (typeof locks?.request !== 'function' || typeof locks.query !== 'function') {
        return undefined;
    }
    return {
        readHeld: async (name) => {
            const { held = [] } = await locks.query();
            return held.some((lock) => lock.name === name);
        },
        startSharedHold: (name) => {
            const hold = Promise.withResolvers<void>();
            const released = locks.request(name, { mode: 'shared' }, async () => await hold.promise).catch(() => {});
            return async () => {
                hold.resolve();
                await released;
            };
        }
    };
}
