import { checkOffline } from '../../creature/check-offline.ts';

export function waitForPages(worker: EventTarget & { state: string; }): Promise<boolean> {
    return new Promise((resolve) => {
        function finish(ready: boolean) {
            clearTimeout(timer);
            worker.removeEventListener('statechange', check);
            resolve(ready);
        }
        function check() {
            if (worker.state === 'activated') {
                finish(true);
            }
            if (worker.state === 'redundant') {
                finish(false);
            }
        }
        const timer = setTimeout(() => finish(false), 30000);
        worker.addEventListener('statechange', check);
        check();
    });
}

export async function checkPages() {
    try {
        if (!await checkOffline()) {
            return false;
        }
        const registration = await navigator.serviceWorker.ready;
        const latest = registration.installing ?? registration.waiting ?? registration.active;
        if (!latest || !await waitForPages(latest)) {
            return false;
        }
        const page = new URL('sketchbook.html', registration.scope);
        const [html, script] = await Promise.all([caches.match(page.href), caches.match(import.meta.url)]);
        return !!html && !!script && (await html.text()).includes(new URL(import.meta.url).pathname);
    }
    catch {
        return false;
    }
}
