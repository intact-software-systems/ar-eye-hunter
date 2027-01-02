import { toError } from '@shared/resilience/to-error.ts';

import { isCourtAlertStorageUnavailable } from './is-court-alert-storage-unavailable.ts';

export interface AlertClickStorage {
    open(name: string): Promise<Pick<Cache, 'match' | 'put' | 'delete'>>;
}

interface AlertWindow {
    readonly url: string;
    focus(): Promise<object>;
    postMessage(message: string): void;
}

/** What a service worker has for a tapped notification. The first window at the address of the app gets the tap. */
export interface AlertClickBrowser {
    readonly scope: string;
    readonly storage: AlertClickStorage | undefined;
    readonly windows: () => Promise<readonly AlertWindow[]>;
    readonly openWindow: (url: string) => Promise<object | null>;
}

interface OpenAlertWindowInput {
    readonly target: URL;
    /** Tells an open window to read what `store` wrote. */
    readonly signal: string;
    /** Runs before the app is activated. A Home Screen launch can disregard the navigation URL. */
    readonly store: (storage: AlertClickStorage) => Promise<void>;
}

/** Brings an open window of the app to the front, or opens `target` in a new one. */
export async function openAlertWindow(browser: AlertClickBrowser, input: OpenAlertWindowInput): Promise<void> {
    const { target, signal } = input;

    // A warm client only gets a signal and would recover a stale alert if persistence failed.
    if (await writeAlertClick(browser, input)) {
        const existing = (await browser.windows()).find((client) => {
            const url = new URL(client.url);
            return url.origin === target.origin && url.pathname === target.pathname;
        });
        if (existing) {
            existing.postMessage(signal);
            try {
                await existing.focus();
                return;
            }
            catch {
                // The app may have closed after clients.matchAll.
            }
        }
    }
    await browser.openWindow(target.href);
}

async function writeAlertClick(
    browser: AlertClickBrowser,
    { store }: Pick<OpenAlertWindowInput, 'store'>
): Promise<boolean> {
    try {
        const storage = browser.storage;
        if (!storage) {
            return false;
        }
        await store(storage);
        return true;
    }
    catch (error) {
        if (isCourtAlertStorageUnavailable(toError(error))) {
            return false;
        }
        throw error;
    }
}
