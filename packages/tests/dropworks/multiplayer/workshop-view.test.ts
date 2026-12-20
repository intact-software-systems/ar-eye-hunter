// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';

import { startPageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';

import { FIXED_CHALLENGES } from '../../../../apps/dropworks/src/challenges/challenge-catalog.ts';
import type { WorkshopConnection } from '../../../../apps/dropworks/src/multiplayer/workshop-connection.ts';
import type { WorkshopRound } from '../../../../apps/dropworks/src/multiplayer/workshop-round.ts';
import { WorkshopView } from '../../../../apps/dropworks/src/multiplayer/workshop-view.ts';
import { createSignallingPageReload, createTabStorage } from '../../shared-web/page-reload/page-reload-fixtures.ts';

/** The board as the view reads it: its page elements, and a player, overlay and scene that draw nothing. */
function createBoard(): WorkshopView.Board {
    const element = <K extends keyof HTMLElementTagNameMap>(tag: K) => document.createElement(tag);
    return {
        page: {
            roomStatus: element('p'),
            challenge: element('select'),
            shuffleRelay: element('button'),
            previousBoard: element('button'),
            nextBoard: element('button'),
            difficulty: element('select'),
            surprise: element('button'),
            sharing: element('p'),
            phase: element('p'),
            outcome: element('p'),
            status: element('p')
        },
        player: { world: undefined, clear: () => {} },
        input: {
            pending: new Map(),
            paint: () => {},
            reset: () => {},
            getReservation: () => undefined,
            clearPointer: () => {},
            showPeer: () => {}
        },
        refresh: () => {},
        startDrop: () => {},
        showMotion: () => {},
        selectChallenge: () => {},
        replaceStrokes: () => {},
        showComicResult: () => {},
        getChallenge: () => FIXED_CHALLENGES.drawbridge
    };
}

function toRound(mode: WorkshopRound.Mode, epoch = 1): WorkshopConnection.Round {
    return {
        state: {
            board: 'drawbridge',
            epoch,
            revision: 1,
            mode,
            ready: [],
            players: ['host', 'guest'],
            seen: {},
            frozenSequence: 0,
            result: mode === 'finished' ? 'berthed' : '',
            strokes: []
        },
        finishedMotion: null,
        hasIncompatiblePeers: false,
        undoing: false
    };
}

/** A seat's view on a page the platform signalled out of date. */
function openSignalledView() {
    const facade = createSignallingPageReload();
    const reload = vi.fn<() => void>();
    const view = new WorkshopView({
        board: createBoard(),
        localOnly: false,
        pageReload: startPageReloadAtSafePoint({ pageReload: facade, reload, tabStorage: createTabStorage() })
    });
    facade.signal();
    return { view, reload };
}

describe('a workshop seat\'s page reload', () => {
    it('keeps a signalled seat on the result of its finished round, and reloads it when its host opens the next attempt', () => {
        const { view, reload } = openSignalledView();

        view.showEntered();
        view.showAppointment(false);
        view.showRound(toRound('drawing'), true);
        view.showRound(toRound('running'), true);
        view.showWaitingForHost();
        view.showRound(toRound('finished'), true);
        view.showRound(toRound('finished'), true);
        expect(reload).not.toHaveBeenCalled();

        view.showRound(toRound('drawing', 2), true);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('reloads a signalled page that tells its player to reload for another workshop version', () => {
        const { view, reload } = openSignalledView();
        view.showRound(toRound('drawing'), true);

        view.showIncompatible();

        expect(reload).toHaveBeenCalledTimes(1);
    });
});
