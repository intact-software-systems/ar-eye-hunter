import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { openCourtAlertClick, readCourtAlertClick } from '@shared-web/browser/rooms/events/court-alert-click.ts';
import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';

import { followPickupAlert } from '../../../../../examples/pickup-event/follow-pickup-alert.ts';

interface PickupClick {
    readonly notification: { readonly data: CourtAlertMessage; close(): void; };
    waitUntil(work: Promise<void>): void;
}

const scope = 'https://example.com/pickup/';
const lobby = { applicationId: 'club', workspaceId: 'park', groupId: 'event' };
const launch: CourtAlertMessage = { type: 'rallar-court-ready', lobby, offerRevision: 2, tag: 'b'.repeat(32) };

afterEach(() => vi.unstubAllGlobals());

function launchUrl(message: CourtAlertMessage) {
    return scope + '#' + new URLSearchParams({ courtAlert: JSON.stringify(message) });
}

async function clickPickupAlert(urls: readonly string[], storage: Parameters<typeof readCourtAlertClick>[0] | undefined) {
    const effects: string[] = [];
    const listeners = new Map<string, (event: PickupClick) => void>();
    vi.stubGlobal('self', {
        registration: { scope },
        get caches() {
            if (!storage) {
                throw new DOMException('Blocked', 'SecurityError');
            }
            return storage;
        },
        clients: {
            matchAll: async () =>
                urls.map((url) => ({
                    url,
                    postMessage: (message: string) => effects.push(message),
                    focus: async () => effects.push(url)
                })),
            openWindow: async (url: string) => effects.push(url)
        },
        addEventListener: (type: string, listener: (event: PickupClick) => void) => listeners.set(type, listener)
    });
    vi.resetModules();
    const worker = '../../../../../examples/pickup-event/worker.ts';
    await import(worker);
    const pending: Promise<void>[] = [];
    listeners.get('notificationclick')?.({
        notification: { data: launch, close() {} },
        waitUntil: (work) => pending.push(work)
    });
    await Promise.all(pending);
    return effects;
}

it('opens the scoped pickup invitation even when reading worker cache storage is denied', async () => {
    expect(await clickPickupAlert([scope + '?event=event'], undefined)).toEqual([launchUrl(launch)]);
});

it('opens the tapped pickup event when warm tabs belong to another event or have no event', async () => {
    const { storage } = createClickStorage();
    expect(await clickPickupAlert([scope + '?event=other', scope], storage)).toEqual([launchUrl(launch)]);
});

it('wakes the matching pickup event even when another event is the most recent tab', async () => {
    const { storage } = createClickStorage();
    const matching = scope + '?event=event';
    expect(await clickPickupAlert([scope + '?event=other', matching], storage)).toEqual(['rallar:court-alert-opened', matching]);
    expect(await readCourtAlertClick(storage, scope, lobby)).toEqual(launch);
});

function openPage(storage: Parameters<typeof readCourtAlertClick>[0], message = launch) {
    const location = new URL(launchUrl(message));
    vi.stubGlobal('location', location);
    vi.stubGlobal('history', { replaceState: (_state: null, _unused: string, url: URL) => location.href = url.href });
    vi.stubGlobal('window', Object.assign(new EventTarget(), { caches: storage }));
    vi.stubGlobal('document', new EventTarget());
    vi.stubGlobal('caches', storage);
    const alerts = followPickupAlert({
        lobby,
        signal: new AbortController().signal,
        event: {
            getState: () => ({ view: null, busy: false, retryPending: false, error: null }),
            refresh: async () => {}
        },
        reportError: (error) => {
            throw new Error(error);
        }
    });
    return { alerts, location };
}

it.each(['SecurityError', 'QuotaExceededError'])('allows a direct launch and dismissal despite %s', async (name) => {
    const { alerts, location } = openPage({
        open: async () => {
            throw new DOMException('Unavailable', name);
        }
    });
    await alerts.refresh();
    expect(alerts.current()).toEqual(launch);
    await alerts.dismiss();
    expect(location.hash).toBe('');
    expect(alerts.current()).toBeNull();
});

function createClickStorage() {
    const rows = new Map<string, Response>();
    const cache: Pick<Cache, 'match' | 'delete' | 'put'> = {
        match: async (key) => rows.get(String(key))?.clone(),
        put: async (key, value) => {
            rows.set(String(key), value);
        },
        delete: async (key) => rows.delete(String(key))
    };
    const storage = { open: async () => cache };
    const click = (message: CourtAlertMessage) =>
        openCourtAlertClick({
            scope,
            storage,
            message,
            windows: async () => [],
            openWindow: async () => null
        });
    return { storage, click };
}

it('keeps an older stored click from overriding the launch or resurfacing after dismissal', async () => {
    const { storage, click } = createClickStorage();
    await click({ ...launch, offerRevision: 1, tag: 'a'.repeat(32) });
    const { alerts } = openPage(storage);
    await alerts.refresh();
    expect(alerts.current()).toEqual(launch);
    await alerts.dismiss();
    await alerts.refresh();
    expect(alerts.current()).toBeNull();
});

it('resumes a newer click and preserves a third click arriving before dismissal', async () => {
    const { storage, click } = createClickStorage();
    const next = { ...launch, offerRevision: 3, tag: 'c'.repeat(32) };
    await click(next);
    const { alerts } = openPage(storage);
    await alerts.refresh();
    expect(alerts.current()).toEqual(next);
    const latest = { ...launch, offerRevision: 4, tag: 'd'.repeat(32) };
    await click(latest);
    await alerts.dismiss();
    expect(await readCourtAlertClick(storage, scope, lobby)).toEqual(latest);
});

it('leaves an alert belonging to a different workspace untouched', async () => {
    const { storage } = createClickStorage();
    const other = { ...launch, lobby: { ...lobby, workspaceId: 'other' } };
    const { alerts, location } = openPage(storage, other);
    await alerts.refresh();
    expect(alerts.current()).toBeNull();
    await alerts.dismiss();
    expect(location.href).toBe(launchUrl(other));
});

it('surfaces unexpected cache failures', async () => {
    const failure = new Error('Unexpected error');
    const { alerts } = openPage({
        open: async () => {
            throw failure;
        }
    });
    await expect(alerts.refresh()).rejects.toBe(failure);
});

it('keeps a newer launch that arrives during dismissal', async () => {
    const { storage } = createClickStorage();
    const { alerts, location } = openPage(storage);
    await alerts.refresh();
    const pending = alerts.dismiss();
    const next = { ...launch, offerRevision: 3, tag: 'c'.repeat(32) };
    location.href = launchUrl(next);
    await pending;
    expect(location.href).toBe(launchUrl(next));
    await alerts.refresh();
    expect(alerts.current()).toEqual(next);
});

it.each(['deletion', 'denied open'])('dismisses the same offer despite a refresh during cache %s', async (operation) => {
    const { storage, click } = createClickStorage();
    await click(launch);
    const { alerts, location } = openPage(storage);
    await alerts.refresh();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    if (operation === 'deletion') {
        const cache = await storage.open();
        const remove = cache.delete;
        cache.delete = async (key) => {
            started.resolve();
            await release.promise;
            return remove(key);
        };
    }
    else {
        vi.spyOn(storage, 'open').mockImplementationOnce(async () => {
            started.resolve();
            await release.promise;
            throw new DOMException('Blocked', 'SecurityError');
        });
    }
    const pending = alerts.dismiss();
    await started.promise;
    await alerts.refresh();
    release.resolve();
    await pending;
    expect(location.hash).toBe('');
    expect(alerts.current()).toBeNull();
    await alerts.refresh();
    expect(alerts.current()).toBeNull();
});

it('ignores an old cache read that completes after dismissal and accepts a later offer', async () => {
    const { storage, click } = createClickStorage();
    await click(launch);
    const { alerts } = openPage(storage);
    const cache = await storage.open();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const match = cache.match;
    vi.spyOn(cache, 'match').mockImplementationOnce(match).mockImplementationOnce(async (key) => {
        const result = await match(key);
        started.resolve();
        await release.promise;
        return result;
    });
    const refresh = alerts.refresh();
    await started.promise;
    await alerts.dismiss();
    release.resolve();
    await refresh;
    expect(alerts.current()).toBeNull();
    const newer = { ...launch, offerRevision: 3, tag: 'c'.repeat(32) };
    await click(newer);
    await alerts.refresh();
    expect(alerts.current()).toEqual(newer);
});
