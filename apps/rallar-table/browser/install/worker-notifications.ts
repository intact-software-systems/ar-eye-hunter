import type { Page } from '@playwright/test';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

export interface ShownNotification {
    readonly title: string;
    readonly body: string;
    readonly tag: string;
}

interface TestWorker {
    readonly clients: object;
    readonly WindowClient: { readonly prototype: object; };
}

/**
 * A headless browser shows no notifications. So the worker and the pages keep them in a cache instead: call it before a
 * page of the player opens. The worker's own code stays real.
 */
export async function keepNotifications(page: Page): Promise<void> {
    await page.context().addInitScript(() => {
        if (!location.origin.startsWith('http')) {
            return;
        }
        ServiceWorkerRegistration.prototype.getNotifications = async () => {
            const shown = await caches.open('test-notifications');
            return await Promise.all((await shown.keys()).map(async (key) => {
                const notification = await (await shown.match(key))?.json();
                return { ...notification, close: () => void shown.delete(key) };
            }));
        };
    });
}

/** What the device shows now. */
export async function readNotifications(page: Page): Promise<readonly ShownNotification[]> {
    return await page.evaluate(async () =>
        (await (await navigator.serviceWorker.ready).getNotifications()).map(({ title, body, tag }) => ({
            title,
            body,
            tag
        }))
    );
}

/** Hands the worker of the page a message of the push service, a text as it stands. Answers how many notifications it showed for it. */
export async function push(page: Page, message: ApiJsonValue): Promise<number> {
    const worker = await readWorker(page);
    return await worker.evaluate(async (text) => {
        let count = 0;
        Object.defineProperty(ServiceWorkerRegistration.prototype, 'showNotification', {
            configurable: true,
            async value(title: string, options: NotificationOptions) {
                count++;
                const shown = await caches.open('test-notifications');
                await shown.put('/' + options.tag, Response.json({ title, ...options }));
            }
        });
        const pending: Promise<void>[] = [];
        dispatchEvent(Object.assign(new Event('push'), {
            data: { json: () => JSON.parse(text) },
            waitUntil: (task: Promise<void>) => pending.push(task)
        }));
        await Promise.all(pending);
        return count;
    }, typeof message === 'string' ? message : JSON.stringify(message));
}

/** Taps every notification that is shown. Answers the addresses that the worker opens in a new window. */
export async function tapNotifications(page: Page): Promise<readonly string[]> {
    const worker = await readWorker(page);
    return await worker.evaluate(async () => {
        const opened: string[] = [];
        const { clients, WindowClient } = globalThis as typeof globalThis & TestWorker;
        // A synthetic tap has no user activation, which a real one brings for both calls.
        Object.defineProperty(WindowClient.prototype, 'focus', {
            configurable: true,
            async value() {
                return this;
            }
        });
        Object.defineProperty(clients, 'openWindow', {
            configurable: true,
            async value(url: string) {
                opened.push(url);
                return null;
            }
        });
        const shown = await caches.open('test-notifications');
        const pending: Promise<void>[] = [];
        for (const key of await shown.keys()) {
            const { data } = await (await shown.match(key))!.json();
            await shown.delete(key);
            dispatchEvent(Object.assign(new Event('notificationclick'), {
                notification: { data, close() {} },
                waitUntil: (task: Promise<void>) => pending.push(task)
            }));
        }
        await Promise.all(pending);
        return opened;
    });
}

async function readWorker(page: Page) {
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    return page.context().serviceWorkers()[0];
}
