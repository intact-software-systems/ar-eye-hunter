export async function checkOffline() {
    if (!navigator.serviceWorker || !import.meta.env.PROD) {
        return false;
    }
    try {
        const workers = navigator.serviceWorker;
        const registration = await workers.register('./worker.js', { scope: './', updateViaCache: 'none' });
        const active = registration.active ?? (await workers.ready).active;
        if (!active) {
            return false;
        }
        const channel = new MessageChannel();
        const ready = new Promise<boolean>((resolve) => {
            channel.port1.onmessage = (event) => resolve(event.data === true);
        });
        active.postMessage('check-installation', [channel.port2]);
        return await ready;
    }
    catch {
        return false;
    }
}
