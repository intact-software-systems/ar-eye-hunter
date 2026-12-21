export interface PerTestWebLockNames {
    /** From now on the page's locks are a new test's: holds a page of an earlier test never released are not seen. */
    startFreshNames(): void;
}

/**
 * The process's Web Locks, under a name prefix each test renews. A page of an earlier test, such as a tab left connected
 * in an older module graph, keeps holding its session's lock; under the prefix it no longer reaches this test's pages.
 */
export function installPerTestWebLockNames(): PerTestWebLockNames {
    const locks = globalThis.navigator.locks;
    let testCount = 0;
    let prefix = 'test-0:';
    const toTestLocks = (snapshot: LockManagerSnapshot): LockManagerSnapshot => ({
        held: (snapshot.held ?? []).flatMap((lock) => lock.name?.startsWith(prefix) ? [{ ...lock, name: lock.name.slice(prefix.length) }] : []),
        pending: (snapshot.pending ?? []).flatMap((lock) => lock.name?.startsWith(prefix) ? [{ ...lock, name: lock.name.slice(prefix.length) }] : [])
    });
    const testLocks = {
        request: (name: string, ...rest: unknown[]) => (locks.request as (...args: unknown[]) => Promise<unknown>).call(locks, prefix + name, ...rest),
        query: async () => toTestLocks(await locks.query())
    };
    Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, get: () => testLocks });
    return {
        startFreshNames: () => {
            testCount += 1;
            prefix = `test-${testCount}:`;
        }
    };
}
