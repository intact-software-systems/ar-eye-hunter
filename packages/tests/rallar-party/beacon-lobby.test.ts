// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { toTemporaryGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';

import { beaconRoomName, beaconScope, type BeaconView } from '../../../apps/rallar-party/beacon-protocol.ts';
import type { BeaconLanguage } from '../../../apps/rallar-party/src/beacon-catalogue.ts';
import BeaconEntry from '../../../apps/rallar-party/src/beacon-entry.tsx';
import { BeaconGame } from '../../../apps/rallar-party/src/beacon-race.tsx';

const roomRef = { ...beaconScope, groupId: 'shore' };
const container = document.createElement('div');
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

function renderLobby(language: BeaconLanguage, data: Partial<BeaconView>) {
    const view: BeaconView = {
        course: 'ja-romaji',
        court: false,
        host: false,
        roster: [],
        alias: null,
        ready: false,
        canStart: false,
        waiting: false,
        spectator: false,
        invitation: null,
        round: null,
        ...data
    };
    act(() =>
        root.render(createElement(BeaconGame, {
            language,
            view,
            roomRef,
            revision: 1,
            refresh: vi.fn(),
            send: vi.fn(),
            pending: false
        }))
    );
}

for (const language of ['en', 'nb', 'ja'] as const) {
    it(language + ' sends late court visitors back to Game Night and lets private visitors wait', () => {
        renderLobby(language, { waiting: true, court: true });
        expect(container.textContent).toContain('Game Night');
        expect(container.querySelector('button')).toBeNull();
        renderLobby(language, { waiting: true });
        expect(container.textContent).not.toContain('Game Night');
    });
    it(language + ' explains equal credit for both accepted spellings', () => {
        renderLobby(language, {});
        expect(container.textContent).toMatch(/shima.*sima.*5/);
    });
}

const round = {
    matchId: 'race',
    position: 1,
    opens: 1000,
    closes: 21000,
    closed: false,
    final: false,
    progress: [],
    words: [],
    confirmed: 0,
    standings: []
};

const roster = [{ alias: 'Robin', ready: true }, { alias: 'Sky', ready: false }];
const final = { ...round, closed: true, final: true, position: 5 };

it('shows the same readiness roster before play and at both private rematch entry points', () => {
    renderLobby('en', { roster });
    const ready = container.querySelector('ul')?.textContent;
    expect(ready).toContain('Robin');
    expect(ready).toContain('Keyboard ready');
    expect(ready).toContain('Sky');
    renderLobby('en', { roster, round: final });
    expect(container.querySelector('ul')?.textContent).toBe(ready);
    renderLobby('en', { roster, waiting: true, invitation: { matchId: 'race', position: 5 } });
    expect(container.querySelector('ul')?.textContent).toBe(ready);
    expect(ready).toContain('Not ready');
});

it('keeps private readiness out of games in progress, spectators and Game Night results', () => {
    renderLobby('en', { roster, round, alias: 'Sky' });
    expect(container.textContent).toContain('You · Sky');
    expect(container.querySelector('ul')).toBeNull();
    renderLobby('en', { spectator: true, round });
    expect(container.textContent).toContain('Watching');
    renderLobby('en', { spectator: true, round: final });
    expect(container.querySelector('ul')).toBeNull();
    renderLobby('en', { court: true, round: final, roster });
    expect(container.querySelector('ul')).toBeNull();
});

it('announces new heats and results in the same live region without a ticking timer', () => {
    renderLobby('en', {});
    expect(container.querySelector('[role="status"]:empty')).toBeNull();
    const status = container.querySelector('[aria-live="polite"][aria-atomic="true"]:empty');
    expect(status).not.toBeNull();
    renderLobby('en', { round });
    expect(status?.textContent).toContain('Heat 1');
    expect(status?.textContent).not.toContain('Synchronizing');
    const standings = [{ alias: 'Robin', points: 5, heatPoints: 5, rank: 1 }];
    renderLobby('en', { round: { ...round, closed: true, standings } });
    expect(status?.textContent).toContain('Robin');
    renderLobby('en', { round: { ...round, position: 2 } });
    expect(status?.textContent).toContain('Heat 2');
    renderLobby('en', { round: { ...round, position: 5, closed: true, final: true, standings } });
    expect(status?.textContent).toContain('Winners');
    expect(status?.textContent).toContain('Robin');
    expect(status?.isConnected).toBe(true);
});

it('shows the actual Japanese input mode in a private invitation before joining', async () => {
    const url = toTemporaryGameLink(location.href, roomRef, { kind: 'join', secret: 'ab'.repeat(32) });
    history.replaceState(null, '', url);
    vi.stubGlobal('fetch', async () => Response.json({ displayName: beaconRoomName('ja-kana'), capacity: 6, availableSeats: 4 }));
    await act(async () => root.render(createElement(BeaconEntry)));
    expect(container.textContent).toContain('Beacon Dash · 日本語 · かな');
    expect(container.textContent).not.toContain('ja-kana');
});
