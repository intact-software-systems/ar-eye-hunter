import { describe, expect, it } from 'vitest';

import { BrowserPageReload } from '@shared-web/browser/page-reload/browser-page-reload.ts';
import type { RallarPageReloadSignal } from '@shared-web/browser/page-reload/rallar-page-reload-facade.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';

const PAGE: PlatformBuild = { id: 'a'.repeat(40), committedAtEpochMs: 1_000 };
const SERVER: PlatformBuild = { id: 'b'.repeat(40), committedAtEpochMs: 2_000 };
const LATER_SERVER: PlatformBuild = { id: 'c'.repeat(40), committedAtEpochMs: 3_000 };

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
        expect(reloaded.pageReload.facade.state().stale?.serverBuild).toEqual(SERVER);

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

        expect(signals.map((signal) => signal.serverBuild)).toEqual([LATER_SERVER]);
        expect(pageReload.facade.state().stale?.serverBuild).toEqual(SERVER);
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

    it('signals once per page when the tab storage refuses to remember', () => {
        const refusing = {
            getItem: (): string | null => {
                throw new Error('storage disabled');
            },
            setItem: (): void => {
                throw new Error('storage disabled');
            }
        };
        const { pageReload, signals } = openPage(refusing);
        pageReload.serverBuildSink(SERVER);
        pageReload.serverBuildSink(SERVER);

        expect(signals).toHaveLength(1);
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
