// @vitest-environment happy-dom

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { startPageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import { createRallarFacade, type RallarFacade } from '@shared-web/browser/rallar.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { OnlineMatch } from '../../../apps/grumpy-town/src/online/online-match.ts';
import { configureTestCacheRepositories } from '../configure-test-cache-repositories.ts';
import { createSignallingPageReload, createTabStorage } from '../shared-web/page-reload/page-reload-fixtures.ts';

const TOWN: GroupRef = { applicationId: 'grumpy-town', workspaceId: 'friends', groupId: 'square' };

/** An unconnected page whose rooms answer the room the test selects, its caches empty. */
function openTownPage() {
    let selected: GroupRef | undefined;
    const base = createRallarFacade();
    const browser: RallarFacade = { ...base, rooms: { ...base.rooms, selected: () => selected } };
    const facade = createSignallingPageReload();
    const reload = vi.fn<() => void>();
    const match = new OnlineMatch({
        root: document.createElement('div'),
        browser,
        pageReload: startPageReloadAtSafePoint({ pageReload: facade, reload, tabStorage: createTabStorage() }),
        onLeave: () => {},
        onSolo: () => {}
    });
    return {
        match,
        reload,
        signal: () => facade.signal(),
        select: (room: GroupRef | undefined) => {
            selected = room;
            match.reconcile();
        }
    };
}

describe('a Grumpy Town page reload', () => {
    let opened: ReturnType<typeof openTownPage> | undefined;

    beforeAll(() => {
        configureTestCacheRepositories();
    });

    afterEach(() => {
        opened?.match.stop();
        opened = undefined;
    });

    it('reloads a signalled page once it is outside a room, not while its room holds no settled match', () => {
        opened = openTownPage();
        opened.select(TOWN);
        opened.signal();
        expect(opened.reload).not.toHaveBeenCalled();

        opened.select(undefined);

        expect(opened.reload).toHaveBeenCalledTimes(1);
    });

    it('holds a signal once the page leaves its match for solo play', () => {
        opened = openTownPage();
        opened.select(undefined);
        opened.match.stop();

        opened.signal();

        expect(opened.reload).not.toHaveBeenCalled();
    });
});
