// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';

import { startPageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import { createRallarFacade } from '@shared-web/browser/rallar.ts';

import type { TownMatchSession } from '../../../apps/grumpy-town/src/match/town-match-session.ts';
import { createTownMatch } from '../../../apps/grumpy-town/src/match/town-match.ts';
import { OnlineMatch } from '../../../apps/grumpy-town/src/online/online-match.ts';
import { createSignallingPageReload, createTabStorage } from '../shared-web/page-reload/page-reload-fixtures.ts';

const ROOM = { applicationId: 'grumpy-town', workspaceId: 'default', groupId: 'square' };
const host = { id: 'zoe', sessionId: 'zoe', displayName: 'Zoe' };
const guest = { id: 'alice', sessionId: 'alice', displayName: 'Alice' };
const match = vi.hoisted((): { view: Partial<TownMatchSession.View>; render: () => void; starts: number; } => ({ view: {}, render: () => {}, starts: 0 }));

/** The match of the room, whose view the test sets as the match's own session would; its picture needs a real screen. */
vi.mock('../../../apps/grumpy-town/src/match/town-match-session.ts', () => ({
    TownMatchSession: class {
        roomRef = ROOM;
        getView = () => match.view;
        isAtReloadSafePoint = () => false;
        onChange(listener: () => void): () => void {
            match.render = listener;
            return () => {};
        }
        start(): void {}
        stop(): void {}
        async act({ kind }: { readonly kind: string; }): Promise<void> {
            match.starts += kind === 'start' ? 1 : 0;
        }
    }
}));
vi.mock('../../../apps/grumpy-town/src/match/presentation/town-match-game.ts', () => ({
    TownMatchGame: class {
        isReady = () => true;
        getError = () => '';
        display(): void {}
        setVisible(): void {}
        render(): void {}
        stop(): void {}
    }
}));

function lobbyView(presentIds: readonly string[]): Partial<TownMatchSession.View> {
    const lobby = createTownMatch('round-1', [host, guest]).right!;
    return {
        match: { ...lobby, members: lobby.members.map((member) => ({ ...member, ready: true })) },
        localId: host.id,
        isDirector: true,
        available: true,
        recovering: false,
        waitingForLobbyPeers: false,
        isStartPending: false,
        presentIds,
        error: '',
        appointing: false,
        appointmentEligibility: { allowed: true, status: 'allowed' }
    };
}

beforeEach(() => {
    match.starts = 0;
});

it('tells the host under the controls that a pressed start was lost, until the host leaves', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<div id="match-controls"></div><button>Leave town</button>';
    const facade = createRallarFacade();
    let room: typeof ROOM | undefined = ROOM;
    const online = new OnlineMatch({
        root,
        browser: { ...facade, rooms: { ...facade.rooms, selected: () => room } },
        selectedTown: () => room,
        pageReload: startPageReloadAtSafePoint({ pageReload: createSignallingPageReload(), reload: () => {}, tabStorage: createTabStorage() }),
        onLeave: () => {},
        onSolo: () => {}
    });
    match.view = lobbyView(['zoe', 'alice']);
    online.reconcile();
    const notice = root.querySelector('#lost-start[role=status]');
    expect(notice?.textContent).toBe('');

    [...root.querySelectorAll('button')].find((button) => button.textContent === 'Start round')?.click();
    expect(match.starts).toBe(1);
    match.view = lobbyView(['zoe']);
    match.render();
    await Promise.resolve();
    match.render();
    expect(notice?.textContent).toBe('The round did not start, because the town lost sight of Alice. Press Start round again once everyone is ready.');
    expect(root.querySelector('#lost-start'), 'the same element, for a screen reader').toBe(notice);

    room = undefined;
    online.reconcile();
    expect(root.querySelector('#lost-start')).toBeNull();
    room = ROOM;
    match.view = lobbyView(['zoe', 'alice']);
    online.reconcile();
    expect(root.querySelector('#lost-start')?.textContent).toBe('');
});
