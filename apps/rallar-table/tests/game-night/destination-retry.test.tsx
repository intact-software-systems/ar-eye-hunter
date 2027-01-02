// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import * as court from '@shared-react/temporary-game/use-room-match.ts';
import * as seats from '@shared-web/game/temporary-game-seat.ts';

import { TableCourt } from '../../src/game-night/destination/table-court.tsx';
import type { RoundView } from '../../src/game-night/round.ts';
import { scope } from '../../src/table-participants.ts';

class RoundSocket {
    static opened: RoundSocket[] = [];
    onopen?: () => void;
    onmessage?: (event: { data: string; }) => void;
    onclose?: (event: { code: number; }) => void;
    sent = '';

    constructor() {
        RoundSocket.opened.push(this);
    }

    send(message: string) {
        this.sent = message;
    }

    close() {
        this.onclose?.({ code: 1006 });
    }
}

afterEach(() => {
    RoundSocket.opened = [];
    vi.restoreAllMocks();
    history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
});

async function openCourt(ownMove: court.RoomMatch['view']['ownMove']) {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('WebSocket', RoundSocket);
    history.replaceState(null, '', '/table-court/four-in-a-row?game=court');
    vi.spyOn(seats, 'enterTemporaryGame').mockResolvedValue({
        roomRef: { ...scope, groupId: 'court' },
        sessionId: 'player',
        invitationSecret: undefined,
        court: { activity: 'four-in-a-row', matchId: 'event', returnUrl: '/' }
    });
    const initial: court.RoomMatch = {
        view: {
            status: 'playing',
            seat: 1,
            isFull: true,
            hasRead: true,
            share: null,
            isConnected: true,
            error: null,
            moves: [],
            ownMove,
            refusal: null
        },
        play: () => {},
        deal: () => {},
        pass: () => {},
        playAgain: () => {},
        seatEnd: null,
        reconnect: null
    };
    const match = vi.spyOn(court, 'useRoomMatch').mockReturnValue(initial);
    await import('../../src/game-night/round-table.tsx');
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => root.render(<TableCourt />));
    return { root, container, match, initial };
}

it('distinguishes automatic round reports from moves and stops waiting once the seat ends', async () => {
    const { root, container, match, initial } = await openCourt('sending');
    try {
        expect(container.textContent).toContain('Four in a Row');
        expect(container.textContent).not.toContain('Sending your move');
        const view = { ...initial.view, isFull: false, ownMove: 'unanswered' as const };
        match.mockReturnValue({ ...initial, view });
        await act(async () => root.render(<TableCourt />));
        expect(container.textContent).not.toMatch(/your own move still counts|Your move has not arrived/);
        match.mockReturnValue({ ...initial, view: { ...initial.view, refusal: 'number-conflict' } });
        await act(async () => root.render(<TableCourt />));
        expect(container.textContent).not.toContain('Your move did not count');
        match.mockReturnValue({ ...initial, view: { ...initial.view, status: 'agreed' } });
        await act(async () => root.render(<TableCourt />));
        expect(container.textContent).toContain('Both players confirmed');
        const disconnected = { ...initial.view, isConnected: false, error: 'Room closed', seat: null };
        match.mockReturnValue({ ...initial, view: disconnected, reconnect: () => {} });
        await act(async () => root.render(<TableCourt />));
        expect(container.textContent).toContain('Room closed');
        expect(container.textContent).toContain('Play here');
        match.mockReturnValue({ ...initial, view: disconnected, seatEnd: 'Your seat at this table has ended.' });
        await act(async () => root.render(<TableCourt />));
        expect(container.textContent).toContain('Your seat at this table has ended.');
        expect(container.textContent).not.toMatch(/Room closed|Play here|Waiting for opponent/);
    }
    finally {
        await act(async () => root.unmount());
    }
});

it.each(['referee', 'list while offline', 'list while online'])('resumes the round seen via %s even after denial', async (source) => {
    const { root, container, match, initial } = await openCourt(source === 'referee' ? 'sending' : null);
    const view: RoundView = {
        game: 'four-in-a-row',
        ready: 2,
        seat: 0,
        paused: false,
        interrupted: false,
        match: {
            id: 'round',
            history: [],
            revision: 1,
            position: { side: 0, columns: [[], [], [], [], [], [], []] }
        }
    };

    try {
        const [first] = RoundSocket.opened;
        first.onopen?.();
        expect(JSON.parse(first.sent)).toMatchObject({ reconnect: false });
        if (source === 'referee') {
            await act(async () => first.onmessage?.({ data: JSON.stringify(view) }));
        }
        if (source === 'list while offline') {
            await act(async () => first.close());
        }
        if (source !== 'referee') {
            const moves = [{ number: 1, seat: 2, acceptedAtEpochMs: 1, value: 'round' }];
            match.mockReturnValue({ ...initial, view: { ...initial.view, moves } });
            await act(async () => root.render(<TableCourt />));
        }
        if (source !== 'list while offline') {
            await act(async () => first.close());
        }
        expect(container.textContent).toContain('Reconnect');
        await act(async () => container.querySelector('button')?.click());
        const second = RoundSocket.opened[1];
        second.onopen?.();
        expect(JSON.parse(second.sent)).toMatchObject({ matchId: 'event', reconnect: true });
        await act(async () => second.onclose?.({ code: 4001 }));
        await act(async () => container.querySelector('button')?.click());
        const third = RoundSocket.opened[2];
        third.onopen?.();
        expect(JSON.parse(third.sent)).toMatchObject({ matchId: 'event', reconnect: true });
    }
    finally {
        await act(async () => root.unmount());
    }
});
