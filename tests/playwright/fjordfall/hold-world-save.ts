export async function holdWorldSave(afterArchive = false) {
    const acquired = Promise.withResolvers<void>();
    const unlocked = Promise.withResolvers<void>();
    void navigator.locks.request('fjordfall-worlds', () => {
        acquired.resolve();
        return unlocked.promise;
    });
    // A new placement first archives a version, then commits the world under the same lock.
    if (afterArchive) {
        document.dispatchEvent(new Event('release-save'));
    }
    document.addEventListener('release-save', () => unlocked.resolve(), { once: true });
    await acquired.promise;
}
