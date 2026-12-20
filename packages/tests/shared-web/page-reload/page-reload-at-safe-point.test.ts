import { describe, expect, it, vi } from 'vitest';

import { BrowserPageReload } from '@shared-web/browser/page-reload/browser-page-reload.ts';
import { startPageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';

import { createTabStorage, REFUSING_TAB_STORAGE } from './page-reload-fixtures.ts';

const PAGE: PlatformBuild = { id: 'a'.repeat(40), committedAtEpochMs: 1_000 };
const SERVER: PlatformBuild = { id: 'b'.repeat(40), committedAtEpochMs: 2_000 };

/** A page of build PAGE in a fresh tab, and an app reloading it at its safe point. */
function openPage() {
    const pageReload = new BrowserPageReload({ pageBuild: PAGE, tabStorage: createTabStorage() });
    const reload = vi.fn<() => void>();
    const atSafePoint = startPageReloadAtSafePoint({ pageReload: pageReload.facade, reload, tabStorage: createTabStorage() });
    return {
        atSafePoint,
        reload,
        signalNewerServer: () => pageReload.serverBuildSink(SERVER),
        signalReclaimedStorage: () =>
            pageReload.storageSink({
                kind: 'health',
                storeId: 'browser-ws-client:session-1',
                status: 'failing',
                lastFailure: { cause: 'superseded', detail: 'another build reclaimed the database' },
                lastRecoveryPointAtMs: 1,
                oldestUnsavedAgeMs: undefined
            })
    };
}

describe('a page reload at the app\'s safe point', () => {
    it('waits for the safe point after a signal, then reloads once', () => {
        const { atSafePoint, reload, signalNewerServer } = openPage();
        atSafePoint.reloadIfSafe(false);

        signalNewerServer();
        atSafePoint.reloadIfSafe(false);
        expect(reload).not.toHaveBeenCalled();

        atSafePoint.reloadIfSafe(true);
        atSafePoint.reloadIfSafe(true);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('reloads at the signal when the app already stated a safe point', () => {
        const { atSafePoint, reload, signalNewerServer } = openPage();
        atSafePoint.reloadIfSafe(true);
        expect(reload).not.toHaveBeenCalled();

        signalNewerServer();

        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('reloads at a moment the app holds safe only when the page holds a signal, leaving the app\'s check unsafe', () => {
        const { atSafePoint, reload, signalNewerServer } = openPage();
        atSafePoint.reloadIfSafe(false);

        expect(atSafePoint.reloadIfSignalled()).toBe(false);
        signalNewerServer();
        expect(reload).not.toHaveBeenCalled();

        expect(atSafePoint.reloadIfSignalled()).toBe(true);
        expect(atSafePoint.reloadIfSignalled()).toBe(false);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('states whether it holds a signal it has not reloaded on, so an app can prepare its reload first', () => {
        const { atSafePoint, signalNewerServer } = openPage();
        atSafePoint.reloadIfSafe(false);
        expect(atSafePoint.isSignalled()).toBe(false);

        signalNewerServer();
        expect(atSafePoint.isSignalled()).toBe(true);

        atSafePoint.reloadIfSignalled();
        expect(atSafePoint.isSignalled()).toBe(false);
    });

    it('treats a page whose app has stated nothing yet as unsafe', () => {
        const { atSafePoint, reload, signalNewerServer } = openPage();

        signalNewerServer();
        expect(reload).not.toHaveBeenCalled();

        atSafePoint.reloadIfSafe(true);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('never reloads without a signal', () => {
        const { atSafePoint, reload } = openPage();

        atSafePoint.reloadIfSafe(true);
        atSafePoint.reloadIfSafe(false);
        atSafePoint.reloadIfSafe(true);

        expect(reload).not.toHaveBeenCalled();
    });

    it('reloads on reclaimed storage as on a newer server build', () => {
        const { atSafePoint, reload, signalReclaimedStorage } = openPage();
        atSafePoint.reloadIfSafe(true);

        signalReclaimedStorage();

        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('reloads once when both reasons are signalled', () => {
        const { atSafePoint, reload, signalNewerServer, signalReclaimedStorage } = openPage();

        signalNewerServer();
        signalReclaimedStorage();
        atSafePoint.reloadIfSafe(true);

        expect(reload).toHaveBeenCalledTimes(1);
    });

    // A host still serving the old bundle reloads the tab onto it, so a page that forgets the signal would loop.
    it('never reloads a page of a tab that cannot remember the signal, across its page lives', () => {
        for (let pageLife = 0; pageLife < 3; pageLife += 1) {
            const pageReload = new BrowserPageReload({ pageBuild: PAGE, tabStorage: REFUSING_TAB_STORAGE });
            const reload = vi.fn<() => void>();
            startPageReloadAtSafePoint({ pageReload: pageReload.facade, reload, tabStorage: REFUSING_TAB_STORAGE })
                .reloadIfSafe(true);
            pageReload.serverBuildSink(SERVER);

            expect(reload).not.toHaveBeenCalled();
        }
    });

    it('does nothing once stopped, a signal it already held included', () => {
        const held = openPage();
        held.signalNewerServer();
        held.atSafePoint.stop();
        held.atSafePoint.reloadIfSafe(true);
        expect(held.reload).not.toHaveBeenCalled();

        const later = openPage();
        later.atSafePoint.reloadIfSafe(true);
        later.atSafePoint.stop();
        later.signalNewerServer();
        expect(later.reload).not.toHaveBeenCalled();
    });

    describe('the page a reload opens', () => {
        /** A page in the given tab whose app is at its safe point, and the quiet page a reload of it opens next. */
        function openPageIn(tabStorage: ReturnType<typeof createTabStorage>) {
            const pageReload = new BrowserPageReload({ pageBuild: PAGE, tabStorage });
            const atSafePoint = startPageReloadAtSafePoint({ pageReload: pageReload.facade, reload: () => {}, tabStorage });
            atSafePoint.reloadIfSafe(true);
            return { atSafePoint, signalNewerServer: () => pageReload.serverBuildSink(SERVER) };
        }

        it('knows a signal reloaded it, and the page after it does not', () => {
            const tab = createTabStorage();
            const first = openPageIn(tab);
            expect(first.atSafePoint.wasOpenedBySignal()).toBe(false);
            first.signalNewerServer();

            expect(openPageIn(tab).atSafePoint.wasOpenedBySignal()).toBe(true);
            expect(openPageIn(tab).atSafePoint.wasOpenedBySignal()).toBe(false);
        });

        it('takes a reload with no signal held for a reload by hand', () => {
            const tab = createTabStorage();
            openPageIn(tab).atSafePoint.reloadIfSignalled();

            expect(openPageIn(tab).atSafePoint.wasOpenedBySignal()).toBe(false);
        });

        it('never knows a signal reloaded it in a tab that refuses its storage', () => {
            const pageReload = new BrowserPageReload({ pageBuild: PAGE, tabStorage: createTabStorage() });
            const reload = vi.fn<() => void>();
            startPageReloadAtSafePoint({ pageReload: pageReload.facade, reload, tabStorage: REFUSING_TAB_STORAGE })
                .reloadIfSafe(true);
            pageReload.serverBuildSink(SERVER);
            expect(reload).toHaveBeenCalledTimes(1);

            const next = startPageReloadAtSafePoint({ pageReload: pageReload.facade, reload, tabStorage: REFUSING_TAB_STORAGE });
            expect(next.wasOpenedBySignal()).toBe(false);
        });
    });
});
