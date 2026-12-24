import workerUrl from './table-worker.ts?worker&url';

export async function startTableWorker(): Promise<ServiceWorkerRegistration | undefined> {
    try {
        return await navigator.serviceWorker?.register(workerUrl, {
            type: 'module',
            scope: '/',
            updateViaCache: 'none'
        });
    }
    catch {
        // Private browsing and device policies can deny registration without preventing play.
        return undefined;
    }
}
