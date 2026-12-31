// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';

import { startPageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';

import { FIXED_CHALLENGES } from '../../../../apps/dropworks/src/challenges/challenge-catalog.ts';
import type { DrawingContribution } from '../../../../apps/dropworks/src/drawing/drawing-event.ts';
import type { WorkshopConnection } from '../../../../apps/dropworks/src/multiplayer/workshop-connection.ts';
import type { WorkshopRound } from '../../../../apps/dropworks/src/multiplayer/workshop-round.ts';
import { WorkshopView } from '../../../../apps/dropworks/src/multiplayer/workshop-view.ts';
import { createSignallingPageReload, createTabStorage } from '../../shared-web/page-reload/page-reload-fixtures.ts';

/** The board as the view reads it: its page elements, and a player, overlay and scene that draw nothing. */
function createBoard(): WorkshopView.Board {
    const element = <K extends keyof HTMLElementTagNameMap>(tag: K) => document.createElement(tag);
    const pending: WorkshopView.Board['input']['pending'] = new Map();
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
            pending,
            paint: () => {},
            reset: () => pending.clear(),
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
        undoing: false,
        kept: []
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
        view.showWaiting('host');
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

/** A drawing of the round's attempt that still waits to be saved. */
const WAITING = {
    kind: 'finish',
    attempt: 1,
    strokeId: 'ramp',
    style: 'paint',
    packed: [1, 2, 3, 4]
} as const satisfies DrawingContribution;

function openView() {
    const board = createBoard();
    const view = new WorkshopView({
        board,
        localOnly: false,
        pageReload: startPageReloadAtSafePoint({
            pageReload: createSignallingPageReload(),
            reload: () => {},
            tabStorage: createTabStorage()
        })
    });
    view.showAppointment(false);
    const status = () => board.page.status.textContent;
    const roomStatus = () => board.page.roomStatus.textContent;
    return { view, status, roomStatus, waiting: () => [...board.input.pending.keys()] };
}

describe('the ink a workshop seat sees waiting', () => {
    it('stays from round to round until it is saved, and shows again after a pause', () => {
        const { view, status, waiting } = openView();
        const round = { ...toRound('drawing'), kept: [WAITING] };
        view.showRound(round, true);
        expect(waiting()).toEqual(['ramp']);
        expect(status()).toBe('Confirming your shape…');
        view.showWaiting('host');
        expect(status()).toBe('Drawing interrupted. Checking the board for your shape.');
        view.showRound(round, true);
        expect(waiting()).toEqual(['ramp']);
        view.showRound(toRound('drawing'), true);
        expect(waiting()).toEqual([]);
        expect(status()).toBe('Draw anywhere. The shapes drop when everyone is ready.');
    });

    it('is not drawn over the same shape in the round, while its device still keeps it', () => {
        const { view, waiting } = openView();
        const round = toRound('drawing');
        const { strokeId, style, packed } = WAITING;
        view.showRound({ ...round, state: { ...round.state, strokes: [{ strokeId, owner: 'guest', style, packed }] }, kept: [WAITING] }, true);
        expect(waiting()).toEqual([]);
    });

    it('ends the problem of a waiting shape once it is saved, and keeps that of a refused one', () => {
        const { view, status } = openView();
        view.showRound({ ...toRound('drawing'), kept: [WAITING] }, true);
        view.showProblem({ message: 'The server did not answer.', strokeId: 'ramp', isRetried: true });
        view.showRound({ ...toRound('drawing'), kept: [WAITING] }, true);
        expect(status()).toBe('Shape not confirmed. The server did not answer.');
        view.showRound(toRound('drawing'), true);
        expect(status()).toBe('Draw anywhere. The shapes drop when everyone is ready.');
        view.showProblem({ message: 'Board full', strokeId: 'ramp', isRetried: false });
        view.showRound(toRound('drawing'), true);
        expect(status()).toBe('Shape not confirmed. Board full');
    });
});

it('tells a player whose own connection is gone that the page is still trying, and not to wait for the host', () => {
    const { view, roomStatus } = openView();
    view.showRound(toRound('running'), true);

    view.showWaiting('connection');
    expect(roomStatus()).toBe('No connection to the room right now. Still trying to connect you…');
    expect(view.getHostWaitText()).toBe('Reconnecting');

    view.stopWaitingForConnection();
    expect(roomStatus()).toBe('Waiting for the host to reconnect…');
    expect(view.getHostWaitText()).toBe('Waiting for host');
});

it('leaves the board as it is when the connection it was not waiting for opens', () => {
    const { view, roomStatus } = openView();
    const opened = roomStatus();
    view.stopWaitingForConnection();
    expect(roomStatus()).toBe(opened);

    view.showWaiting('connection');
    view.showRound(toRound('drawing'), true);
    const shown = roomStatus();
    view.stopWaitingForConnection();
    expect(roomStatus()).toBe(shown);
});

it('says that the seat has ended in place of the wait for the host and of the shape being checked', () => {
    const { view, status, roomStatus } = openView();
    view.showRound({ ...toRound('drawing'), kept: [WAITING] }, true);
    view.showWaiting('host');
    expect(roomStatus()).toBe('Waiting for the host to reconnect…');
    expect(view.getHostWaitText()).toBe('Waiting for host');

    view.showSeatEnded();

    expect(roomStatus()).toBe('Your seat in this workshop has ended.');
    expect(status()).toBe('Go back to solo, or open a new invitation to join again.');
    expect(view.getHostWaitText()).toBe('Seat ended');
    expect(view.isWaiting()).toBe(true);
});
