import { openCourtAlertClick } from '@shared-web/browser/rooms/events/court-alert-click.ts';
import { courtReadyNotification } from '@shared-web/browser/rooms/events/court-alert-notification.ts';
import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';

import {
    isTurnAlert,
    openTurnAlertClick,
    toTurnAlertNotification,
    TURN_ALERT_SHOWN
} from '../kept-table/turn-alerts/turn-alert-click.ts';
import { FRIEND_PLAY_QUESTION, friendPlayLock } from '../online/friend-play-lock.ts';
import { isTableRoom } from '../table-participants.ts';
import { alertSupport } from './alert-support.ts';

declare const self: ServiceWorkerGlobalScope;

// The production build supplies the release. Development has no immutable bundle.
declare const tableRelease: {
    readonly version: string;
    readonly assets: Readonly<Record<string, string>>;
};

const prefix = 'rallar-table-library-';
const release = typeof tableRelease === 'undefined' ? undefined : tableRelease;
const cacheName = prefix + release?.version;

/** A browser lets the worker focus or open a window only for a short time after a tap, in Firefox for one second. */
const longestAnswerMs = 800;

self.addEventListener('install', (event) => {
    if (release) {
        event.waitUntil(
            writeLibrary(release.assets).catch((error) => {
                // Reject incomplete updates so the working library stays active. On first install,
                // notifications and the retry page remain useful even if storage is denied.
                if (self.registration.active) {
                    throw error;
                }
            })
        );
    }
});

// Let updates wait for open games to finish before the new worker takes over.
self.addEventListener('activate', (event) => event.waitUntil(activateLibrary()));

self.addEventListener('message', (event) => {
    if (event.data === 'table:match-calls' && event.source && 'id' in event.source) {
        event.ports[0]?.postMessage(event.source.id);
    }
    for (const { question, answer } of Object.values(alertSupport)) {
        if (event.data === question) {
            event.ports[0]?.postMessage(answer);
        }
    }
});

self.addEventListener('push', (event) => {
    const notification = readNotification(event.data);
    if (notification) {
        event.waitUntil(showTableNotification(notification));
    }
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const message = event.notification.data;
    if (message?.kind === 'table:match-call') {
        event.waitUntil(openMatchCall(message.clientId, message.tag));
    }
    else if (isTurnAlert(message)) {
        event.waitUntil(openTurnAlertClick({ ...toAlertClick(message), windows: readFriendPlayWindows }));
    }
    else if (message?.type === 'rallar-court-ready') {
        event.waitUntil(openCourtAlertClick(toAlertClick<CourtAlertMessage>(message)));
    }
});

self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin) {
        return;
    }
    if (request.mode === 'navigate' && url.pathname === '/') {
        const network = fetch(request);
        event.respondWith(network.catch(readOfflineLibrary));
        if (release) {
            event.waitUntil(network.then(repairLibrary, () => undefined));
        }
    }
    else if (release && url.pathname !== '/' && !url.search && Object.hasOwn(release.assets, url.pathname)) {
        event.respondWith(fetch(request).catch(async () => await readAsset(url.pathname) ?? Response.error()));
    }
});

function toAlertClick<Message>(message: Message) {
    return {
        message,
        scope: self.registration.scope,
        // The browser may deny access on property read. Keep that read inside the SDK storage boundary.
        get storage() {
            return self.caches;
        },
        windows: readWindows,
        openWindow: (url: string) => self.clients.openWindow(url)
    };
}

interface TableNotification {
    readonly title: string;
    readonly options: NotificationOptions;
}

/** Undefined for a message of another application, and for one that this release does not know. */
function readNotification(push: PushMessageData | null): TableNotification | undefined {
    try {
        const message = push?.json();
        if (isTurnAlert(message)) {
            return toTurnAlertNotification(message);
        }
        const { options } = courtReadyNotification(message);
        return isTableRoom(options.data.lobby)
            ? { title: 'Your table is ready', options: { ...options, body: 'Open Game Night to check your seat.' } }
            : undefined;
    }
    catch {
        return undefined;
    }
}

/**
 * Also while the game is in view: Safari ends the subscription of a worker that receives three messages without a
 * notification, and makes no exception for a visible page. The page that shows the game closes it again.
 */
async function showTableNotification({ title, options }: TableNotification) {
    await self.registration.showNotification(title, options);
    if (isTurnAlert(options.data)) {
        for (const tab of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
            tab.postMessage(TURN_ALERT_SHOWN);
        }
    }
}

/** A TV screen has no seats. */
async function readWindows() {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    return tabs.filter(({ url }) => !['display', 'station'].some((screen) => new URL(url).searchParams.has(screen)));
}

/** The tab that holds friend play comes first, because no other tab can open the table. */
async function readFriendPlayWindows() {
    const tabs = await readWindows();
    const { held = [] } = await self.navigator.locks.query();
    if (!held.some(({ name }) => name === friendPlayLock)) {
        return tabs;
    }
    const holder = await findFriendPlayHolder(tabs);
    return holder ? [holder, ...tabs.filter((tab) => tab !== holder)] : tabs;
}

/**
 * The lock names its holder by another id than the worker does, so the tabs answer for themselves. A tab that the phone
 * put to sleep keeps the lock and does not answer, so after a while the first silent tab counts as the holder.
 */
async function findFriendPlayHolder(tabs: readonly WindowClient[]): Promise<WindowClient | undefined> {
    const holder = Promise.withResolvers<WindowClient | undefined>();
    const silent = new Set(tabs);
    void Promise.all(tabs.map(async (tab) => {
        if (await holdsFriendPlay(tab)) {
            holder.resolve(tab);
        }
        silent.delete(tab);
    })).then(() => holder.resolve(undefined));
    setTimeout(() => holder.resolve(tabs.find((tab) => silent.has(tab))), longestAnswerMs);
    return await holder.promise;
}

async function holdsFriendPlay(tab: WindowClient): Promise<boolean> {
    const answer = Promise.withResolvers<boolean>();
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }) => {
        answer.resolve(data === true);
        port1.close();
    };
    tab.postMessage(FRIEND_PLAY_QUESTION, [port2]);
    return await answer.promise;
}

async function repairLibrary(response: Response) {
    if (release && response.ok && !await readAsset('/')) {
        await writeLibrary(release.assets).catch(() => undefined);
    }
}

async function writeLibrary(assets: Readonly<Record<string, string>>) {
    const requests = Object.entries(assets).map(([path, integrity]) =>
        new Request(path, {
            credentials: 'omit',
            redirect: 'error',
            cache: 'no-cache',
            integrity
        })
    );
    const library = await self.caches.open(cacheName);
    await library.addAll(requests);
}

async function activateLibrary() {
    await self.clients.claim();
    if (!release || !await readAsset('/')) {
        return;
    }
    for (const name of await self.caches.keys()) {
        if (name.startsWith(prefix) && name !== cacheName) {
            await self.caches.delete(name);
        }
    }
}

async function readAsset(path: string) {
    try {
        return await self.caches.match(path, { cacheName });
    }
    catch {
        return undefined;
    }
}

async function readOfflineLibrary(): Promise<Response> {
    if (release) {
        const library = await readAsset('/');
        if (library) {
            return library;
        }
    }
    return offlinePage();
}

async function openMatchCall(clientId: string, tag: string) {
    const tab = await self.clients.get(clientId);
    if (tab && 'focus' in tab && typeof tab.focus === 'function') {
        tab.postMessage({ kind: 'table:match-call', tag });
        // A background tab can still receive the call when browser policy denies focus.
        await tab.focus().catch(() => undefined);
    }
}

function offlinePage(): Response {
    return new Response(
        `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rallar Table · Offline</title>
<style>
body { color:#082f21; background:#fcf7ed; margin:15vh auto; width:min(85%,28rem); font:18px/1.5 system-ui }
h1 { font: bold 2.5rem Georgia,serif }
button { padding:.7em 1.4em; font:inherit; color:#fcf7ed; background:#082f21; border:0; border-radius:11px }
</style>
<main>
<p>Rallar Table</p>
<h1>You’re offline</h1>
<p>Reconnect to the network to open your table.</p>
<button onclick="location.reload()">Retry</button>
</main>
</html>`,
        {
            status: 503,
            headers: { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store' }
        }
    );
}
