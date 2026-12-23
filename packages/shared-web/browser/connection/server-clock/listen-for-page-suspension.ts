import type { BrowserPageLifecycleFlush } from '../../al-runtime/browser-page-lifecycle-flush.ts';

/** Hears a page that is hidden, frozen or left: its timers and network can no longer be relied on. */
export function listenForPageSuspension(
    { document, window }: BrowserPageLifecycleFlush.Page,
    suspended: () => void,
    options: AddEventListenerOptions
): void {
    document?.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            suspended();
        }
    }, options);
    document?.addEventListener('freeze', suspended, options);
    window?.addEventListener('pagehide', suspended, options);
}
