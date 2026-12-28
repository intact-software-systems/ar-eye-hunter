export async function requestStorageLock<T>(name: string, operation: () => Promise<T>): Promise<T> {
    if (navigator.locks) {
        return navigator.locks.request(name, operation);
    }

    const connection = await acquireStorageLock(indexedDB, name);
    try {
        return await operation();
    }
    finally {
        connection.close();
    }
}

// Only the opener that advanced the version owns the lock. IndexedDB blocks the
// next upgrade until that connection closes, including when its tab goes away.
// This database has no stores. The save itself runs after the upgrade commits.
function acquireStorageLock(factory: IDBFactory, name: string): Promise<IDBDatabase> {
    const database = 'storage-lock:' + name;
    return new Promise((resolve, reject) => {
        function claim(version?: number) {
            let request: IDBOpenDBRequest;
            try {
                request = factory.open(database, version);
            }
            catch (error) {
                reject(error);
                return;
            }
            let acquired = false;
            request.onupgradeneeded = () => {
                acquired = true;
            };
            request.onsuccess = () => {
                const connection = request.result;
                if (acquired) {
                    resolve(connection);
                    return;
                }
                const next = connection.version + 1;
                connection.close();
                claim(next);
            };
            request.onerror = () => {
                if (request.error?.name === 'VersionError') {
                    // Another tab advanced past our proposed version while we waited.
                    claim();
                    return;
                }
                reject(request.error);
            };
        }
        claim();
    });
}
