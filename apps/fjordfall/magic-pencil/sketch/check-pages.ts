type PageStatus = 'ready' | 'update' | 'online';

export async function checkPages(): Promise<PageStatus> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    const expired = new Promise<PageStatus>((resolve) => {
        controller.signal.addEventListener('abort', () => resolve('online'), { once: true });
    });
    try {
        return await Promise.race([checkInstallation(controller.signal), expired]);
    }
    catch {
        return 'online';
    }
    finally {
        clearTimeout(timeout);
        controller.abort();
    }
}

async function checkInstallation(signal: AbortSignal): Promise<PageStatus> {
    if (!navigator.serviceWorker) {
        return 'online';
    }
    const registration = await navigator.serviceWorker.register('/worker.js', { scope: '/', updateViaCache: 'none' });
    const worker = registration.installing ?? registration.waiting ?? registration.active;
    if (signal.aborted || !worker || !await waitForActivation(worker, signal)) {
        return 'online';
    }
    if (!await hasManifest(worker, signal)) {
        return 'online';
    }
    const status = await checkCache(registration.scope);
    return registration.active === worker && !registration.installing && !registration.waiting ? status : 'online';
}

function waitForActivation(worker: ServiceWorker, signal: AbortSignal): Promise<boolean> {
    return new Promise((resolve) => {
        function check() {
            if (worker.state === 'activated' || worker.state === 'redundant' || signal.aborted) {
                worker.removeEventListener('statechange', check);
                signal.removeEventListener('abort', check);
                resolve(worker.state === 'activated' && !signal.aborted);
            }
        }
        worker.addEventListener('statechange', check);
        signal.addEventListener('abort', check);
        check();
    });
}

async function hasManifest(worker: ServiceWorker, signal: AbortSignal): Promise<boolean> {
    const channel = new MessageChannel();
    try {
        return await new Promise<boolean>((resolve) => {
            channel.port1.onmessage = (event) => resolve(event.data === true);
            channel.port1.onmessageerror = () => resolve(false);
            signal.addEventListener('abort', () => resolve(false), { once: true });
            worker.postMessage('check-installation', [channel.port2]);
        });
    }
    finally {
        channel.port1.close();
        channel.port2.close();
    }
}

async function checkCache(scope: string): Promise<PageStatus> {
    const page = new URL('sketchbook.html', scope);
    const current = new URL(import.meta.url);
    if (page.origin !== location.origin || current.origin !== location.origin) {
        return 'online';
    }
    const html = await caches.match(page.href);
    if (
        !html?.ok ||
        (html.url &&
            ![page.href, new URL('/sketchbook', scope).href, new URL('/sketchbook/', scope).href].includes(html.url))
    ) {
        return 'online';
    }
    const source = await html.text();
    const entry = source.match(/<script\b(?=[^>]*\btype=["']module["'])[^>]*\bsrc=["']([^"']+)["']/i)?.[1];
    if (!entry || !source.includes('id="paper"') || !source.includes('Sketchbook')) {
        return 'online';
    }
    const script = new URL(entry, page);
    if (script.origin !== location.origin) {
        return 'online';
    }
    const cached = await caches.match(script.href);
    if (!cached?.ok || cached.redirected || (cached.url && cached.url !== script.href)) {
        return 'online';
    }
    if (script.pathname === current.pathname) {
        return 'ready';
    }
    return !source.includes(current.pathname) && !await caches.match(current.href) ? 'update' : 'online';
}
