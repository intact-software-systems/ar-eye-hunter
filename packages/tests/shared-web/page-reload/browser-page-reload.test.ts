import { describe, expect, it } from 'vitest';

import { BrowserPageReload } from '@shared-web/browser/page-reload/browser-page-reload.ts';
import type { RallarPageReloadSignal } from '@shared-web/browser/page-reload/rallar-page-reload-facade.ts';
import type { ALStorageEvent } from '@shared/alm/storage/al-storage-event.ts';
import type { ALStorageUnavailable } from '@shared/alm/storage/al-storage-unavailable.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';

const PAGE: PlatformBuild = { id: 'a'.repeat(40), committedAtEpochMs: 1_000 };
const SERVER: PlatformBuild = { id: 'b'.repeat(40), committedAtEpochMs: 2_000 };
const LATER_SERVER: PlatformBuild = { id: 'c'.repeat(40), committedAtEpochMs: 3_000 };

const SUPERSEDED: ALStorageUnavailable = {
    cause: 'superseded',
    detail: 'ALM storage "rallar-al-runtime:app:workspace" does not match its required schema: schema identity differs'
};

/** What a store of the page states when its next open meets the database another build reclaimed under it. */
function toFailing(
    storeId: string,
    lastFailure: ALStorageUnavailable = SUPERSEDED
): Extract<ALStorageEvent, { kind: 'health'; }> {
    return { kind: 'health', storeId, status: 'failing', lastFailure, lastRecoveryPointAtMs: 1, oldestUnsavedAgeMs: undefined };
}

/** One browser tab's sessionStorage, which survives a reload of the page in it. */
function createTabStorage(): Pick<Storage, 'getItem' | 'setItem'> & { readonly items: Map<string, string>; } {
    const items = new Map<string, string>();
    return {
        items,
        getItem: (key) => items.get(key) ?? null,
        setItem: (key, value) => {
            items.set(key, value);
        }
    };
}

/** A tab whose sessionStorage the browser denies, as in a sandboxed frame or with site data blocked. */
const REFUSING_TAB: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: () => {
        throw new DOMException('denied', 'SecurityError');
    },
    setItem: () => {
        throw new DOMException('denied', 'SecurityError');
    }
};

/** A page instance in the tab: a fresh load, or a reload onto the bundle the CDN serves. */
function openPage(tabStorage: Pick<Storage, 'getItem' | 'setItem'>, pageBuild: PlatformBuild | null = PAGE) {
    const pageReload = new BrowserPageReload({ pageBuild, tabStorage });
    const signals: RallarPageReloadSignal[] = [];
    pageReload.facade.onSignal((signal) => {
        signals.push(signal);
    });
    return { pageReload, signals };
}

describe('the page reload signal', () => {
    it('signals a page older than its server once, and keeps answering that it is stale', () => {
        const { pageReload, signals } = openPage(createTabStorage());
        expect(pageReload.facade.state()).toEqual({ stale: null });

        pageReload.serverBuildSink(SERVER);
        pageReload.serverBuildSink(SERVER);

        const signal = { reason: 'server-build-newer', pageBuild: PAGE, serverBuild: SERVER };
        expect(signals).toEqual([signal]);
        expect(pageReload.facade.state()).toEqual({ stale: signal });
    });

    it('stays quiet after a reload onto the same old bundle, until the server runs a later build', () => {
        const tabStorage = createTabStorage();
        const first = openPage(tabStorage);
        first.pageReload.serverBuildSink(SERVER);
        expect(first.signals).toHaveLength(1);

        // The app reloads on the signal; the CDN still serves the page's old bundle to the same tab.
        const reloaded = openPage(tabStorage);
        reloaded.pageReload.serverBuildSink(SERVER);
        expect(reloaded.signals).toEqual([]);
        expect(reloaded.pageReload.facade.state()).toEqual({
            stale: { reason: 'server-build-newer', pageBuild: PAGE, serverBuild: SERVER }
        });

        reloaded.pageReload.serverBuildSink(LATER_SERVER);
        expect(reloaded.signals).toEqual([
            { reason: 'server-build-newer', pageBuild: PAGE, serverBuild: LATER_SERVER }
        ]);
    });

    it('signals again in a new tab', () => {
        openPage(createTabStorage()).pageReload.serverBuildSink(SERVER);

        const newTab = openPage(createTabStorage());
        newTab.pageReload.serverBuildSink(SERVER);

        expect(newTab.signals).toHaveLength(1);
    });

    it('does not signal a server build committed before one already signalled in the tab', () => {
        const { pageReload, signals } = openPage(createTabStorage());
        pageReload.serverBuildSink(LATER_SERVER);
        pageReload.serverBuildSink(SERVER);

        expect(signals).toEqual([{ reason: 'server-build-newer', pageBuild: PAGE, serverBuild: LATER_SERVER }]);
        expect(pageReload.facade.state()).toEqual({ stale: { reason: 'server-build-newer', pageBuild: PAGE, serverBuild: SERVER } });
    });

    it.each(
        [
            ['the page states no build', null, SERVER],
            ['the server states no build', PAGE, null],
            ['the server runs the page build', PAGE, PAGE],
            ['the server runs an earlier build', SERVER, PAGE]
        ] as const
    )('never signals when %s', (_label, pageBuild, serverBuild) => {
        const { pageReload, signals } = openPage(createTabStorage(), pageBuild);
        pageReload.serverBuildSink(serverBuild);

        expect(signals).toEqual([]);
        expect(pageReload.facade.state()).toEqual({ stale: null });
    });

    it('answers that the page is current again once the server runs its build', () => {
        const { pageReload } = openPage(createTabStorage());
        pageReload.serverBuildSink(SERVER);
        pageReload.serverBuildSink(PAGE);

        expect(pageReload.facade.state()).toEqual({ stale: null });
    });

    it.each(
        [
            ['refuses to be read and written', REFUSING_TAB],
            ['refuses to be read', { ...createTabStorage(), getItem: REFUSING_TAB.getItem }],
            ['refuses to be written', { getItem: () => null, setItem: REFUSING_TAB.setItem }]
        ] as const
    )('never signals a page whose tab storage %s, and still answers that it is stale', (_label, tabStorage) => {
        const { pageReload, signals } = openPage(tabStorage);
        pageReload.serverBuildSink(SERVER);
        expect(pageReload.facade.state()).toEqual({
            stale: { reason: 'server-build-newer', pageBuild: PAGE, serverBuild: SERVER }
        });
        pageReload.storageSink(toFailing('outbound'));

        expect(signals).toEqual([]);
        expect(pageReload.facade.state()).toEqual({ stale: { reason: 'storage-reclaimed', pageBuild: PAGE } });
    });

    it('ignores a remembered value that is not a build', () => {
        const tabStorage = createTabStorage();
        openPage(tabStorage).pageReload.serverBuildSink(SERVER);
        for (const key of tabStorage.items.keys()) {
            tabStorage.items.set(key, '{"id":"not a commit"}');
        }

        const reloaded = openPage(tabStorage);
        reloaded.pageReload.serverBuildSink(SERVER);

        expect(reloaded.signals).toHaveLength(1);
    });
});

describe('the page reload signal of reclaimed storage', () => {
    it('signals a page whose storage another build reclaimed once, and keeps answering that it is stale', () => {
        const { pageReload, signals } = openPage(createTabStorage());

        pageReload.storageSink(toFailing('outbound'));
        pageReload.storageSink(toFailing('inbound'));

        const signal = { reason: 'storage-reclaimed', pageBuild: PAGE };
        expect(signals).toEqual([signal]);
        expect(pageReload.facade.state()).toEqual({ stale: signal });
    });

    it('signals no other storage event', () => {
        const { pageReload, signals } = openPage(createTabStorage());

        pageReload.storageSink(toFailing('outbound', { cause: 'quota', detail: 'QuotaExceededError' }));
        pageReload.storageSink({ ...toFailing('outbound'), status: 'healthy' });
        pageReload.storageSink({ kind: 'persist', outcome: 'granted' });
        pageReload.storageSink({
            kind: 'reset',
            storeId: 'outbound',
            event: {
                dbName: 'rallar-al-runtime:app:workspace',
                schemaId: 'rallar-alm-newer-build',
                reason: 'schema-mismatch',
                foundSchemaId: 'rallar-alm-older-build',
                deletedRecords: 3
            }
        });

        expect(signals).toEqual([]);
        expect(pageReload.facade.state()).toEqual({ stale: null });
    });

    // Two tabs on two bundles reclaim each other at every load (docs/rallar-alm-upgrade-rule.md), so an app that reloads
    // on the signal would loop: the tab is signalled once.
    it('stays quiet after a reload whose storage is reclaimed again, and still answers that it is stale', () => {
        const tabStorage = createTabStorage();
        openPage(tabStorage).pageReload.storageSink(toFailing('outbound'));

        const reloaded = openPage(tabStorage);
        reloaded.pageReload.storageSink(toFailing('outbound'));

        expect(reloaded.signals).toEqual([]);
        expect(reloaded.pageReload.facade.state()).toEqual({ stale: { reason: 'storage-reclaimed', pageBuild: PAGE } });
    });

    // The tab reloaded onto another bundle, which a later reclaim superseded in turn: that bundle has not been told.
    it('signals again after a reload onto another bundle whose storage is reclaimed', () => {
        const tabStorage = createTabStorage();
        openPage(tabStorage).pageReload.storageSink(toFailing('outbound'));

        const reloaded = openPage(tabStorage, SERVER);
        reloaded.pageReload.storageSink(toFailing('outbound'));
        reloaded.pageReload.storageSink(toFailing('inbound'));
        const reloadedAgain = openPage(tabStorage, SERVER);
        reloadedAgain.pageReload.storageSink(toFailing('outbound'));

        expect(reloaded.signals).toEqual([{ reason: 'storage-reclaimed', pageBuild: SERVER }]);
        expect(reloadedAgain.signals).toEqual([]);
    });

    // A local build has no build to compare; it is remembered as its own.
    it('tells a local build from a built one after a reload', () => {
        const tabStorage = createTabStorage();
        openPage(tabStorage, null).pageReload.storageSink(toFailing('outbound'));

        const built = openPage(tabStorage);
        built.pageReload.storageSink(toFailing('outbound'));
        const local = openPage(tabStorage, null);
        local.pageReload.storageSink(toFailing('outbound'));

        expect(built.signals).toHaveLength(1);
        expect(local.signals).toHaveLength(1);
    });

    it('signals again in a new tab', () => {
        openPage(createTabStorage()).pageReload.storageSink(toFailing('outbound'));

        const newTab = openPage(createTabStorage());
        newTab.pageReload.storageSink(toFailing('outbound'));

        expect(newTab.signals).toHaveLength(1);
    });

    // A reclaim compares no builds: the other build's schema replaced this page's storage whatever either build is.
    it('signals a page built without a build', () => {
        const { pageReload, signals } = openPage(createTabStorage(), null);

        pageReload.storageSink(toFailing('outbound'));

        expect(signals).toEqual([{ reason: 'storage-reclaimed', pageBuild: null }]);
    });

    it('signals a newer server build and reclaimed storage each once, and answers the reclaim while it lasts', () => {
        const tabStorage = createTabStorage();
        const { pageReload, signals } = openPage(tabStorage);

        pageReload.serverBuildSink(SERVER);
        pageReload.storageSink(toFailing('outbound'));
        pageReload.serverBuildSink(LATER_SERVER);
        expect(pageReload.facade.state()).toEqual({ stale: { reason: 'storage-reclaimed', pageBuild: PAGE } });
        pageReload.serverBuildSink(PAGE);

        expect(signals).toEqual([
            { reason: 'server-build-newer', pageBuild: PAGE, serverBuild: SERVER },
            { reason: 'storage-reclaimed', pageBuild: PAGE },
            { reason: 'server-build-newer', pageBuild: PAGE, serverBuild: LATER_SERVER }
        ]);
        expect(pageReload.facade.state()).toEqual({ stale: { reason: 'storage-reclaimed', pageBuild: PAGE } });

        const reloaded = openPage(tabStorage);
        reloaded.pageReload.storageSink(toFailing('outbound'));
        reloaded.pageReload.serverBuildSink(LATER_SERVER);
        expect(reloaded.signals).toEqual([]);
    });
});
