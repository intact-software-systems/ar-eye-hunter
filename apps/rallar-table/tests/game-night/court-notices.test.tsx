import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';

import { CourtNotices } from '../../src/game-night/destination/court-notices.tsx';

const playing: RoomMatchView = {
    status: 'playing',
    isConnected: true,
    error: null,
    isFull: true,
    seat: 2,
    moves: [{ number: 1, seat: 1, acceptedAtEpochMs: 1, value: 'round' }],
    ownMove: null,
    refusal: null
};

function notices(changes: Partial<RoomMatchView>, reconnect: (() => void) | null = null) {
    return renderToStaticMarkup(<CourtNotices manualMoves={false} view={{ ...playing, ...changes }} reconnect={reconnect} />);
}

it('does not report automatic round bookkeeping as the player’s turn', () => {
    expect.soft(notices({ refusal: 'number-conflict' })).not.toContain('Your move did not count');
    expect.soft(notices({ isFull: false })).not.toContain('your own move still counts');
    expect.soft(notices({ ownMove: 'sending' })).not.toContain('Sending your move');
    expect.soft(notices({ ownMove: 'unanswered' })).not.toContain('Your move has not arrived');
});

it('keeps result and connection feedback on refereed courts', () => {
    expect.soft(notices({ status: 'agreed' })).toContain('Both players confirmed');
    const disconnected = notices({ isConnected: false, error: 'Room closed' }, () => {});
    expect(disconnected).toContain('Room closed');
    expect(disconnected).toContain('Play here');
});
