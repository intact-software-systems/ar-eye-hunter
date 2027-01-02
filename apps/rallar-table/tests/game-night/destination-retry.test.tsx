// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import * as court from '@shared-react/temporary-game/use-court-match.ts';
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

it.each(['referee', 'list while offline', 'list while online'])('resumes the round seen via %s even after denial', async (source) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('WebSocket', RoundSocket);
    history.replaceState(null, '', '/table-court/four-in-a-row?game=court');
    vi.spyOn(seats, 'enterTemporaryGame').mockResolvedValue({
        roomRef: { ...scope, groupId: 'court' },
        sessionId: 'player',
        invitationSecret: undefined,
        court: { activity: 'four-in-a-row', matchId: 'event', returnUrl: '/' }
    });
    const initial: court.CourtMatch = {
        view: {
            status: 'playing',
            seat: 1,
            isFull: true,
            isConnected: true,
            error: null,
            moves: [],
            ownMove: source === 'referee' ? 'sending' : null,
            refusal: null
        },
        play: () => {},
        reconnect: null
    };
    const match = vi.spyOn(court, 'useCourtMatch').mockReturnValue(initial);
    await import('../../src/game-night/round-table.tsx');
    const container = document.createElement('div');
    const root = createRoot(container);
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
        await act(async () => root.render(<TableCourt />));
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
