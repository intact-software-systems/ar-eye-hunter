import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';

import { CourtBoard } from '../../src/checkers/checkers-court.tsx';

const playing: RoomMatchView = {
    status: 'playing',
    isConnected: true,
    hasRead: true,
    error: null,
    isFull: true,
    presentPlayerIds: ['red', 'black'],
    isWatching: false,
    canStart: false,
    canPlay: true,
    canPlayAgain: false,
    list: {
        listId: 'match',
        openedAtEpochMs: 1,
        seats: [{ seat: 1, principalId: 'red' }, { seat: 2, principalId: 'black' }]
    },
    seat: 1,
    moves: [],
    ownMove: null,
    refusal: null,
    share: null
};
const resigned = [{ number: 1, seat: 2, acceptedAtEpochMs: 1, value: { resign: true } }];
const away = 'Your opponent is away. The game waits for them, and your own move still counts.';

const toPage = (
    view: Partial<RoomMatchView>,
    reconnect: (() => void) | null = null,
    seatEnd: string | null = null
): string =>
    renderToStaticMarkup(
        <CourtBoard view={{ ...playing, ...view }} play={() => {}} reconnect={reconnect} seatEnd={seatEnd} />
    );
const canMove = (page: string): boolean => /<button[^>]*aria-label="c3 [^>]*>/u.exec(page)?.[0].includes('disabled') === false;

describe('the Checkers court', () => {
    it.each<readonly [string, Partial<RoomMatchView>]>([
        ['Waiting for opponent', { canPlay: false, status: 'waiting-for-players', isFull: false, seat: null }],
        ['Setting up the board…', { canPlay: false, status: 'opening', seat: null }],
        ['This match started with another version of Checkers. Reloading the page may help.', { canPlay: false, status: 'rules-differ' }],
        ['Opponent’s turn', { seat: 2 }],
        ['Sending your move…', { canPlay: false, ownMove: 'sending' }],
        ['Your move has not arrived yet. Trying again…', { canPlay: false, ownMove: 'unanswered' }],
        ['Connection lost. Trying again…', { canPlay: false, isConnected: false }],
        ['Connecting…', { canPlay: false, isConnected: false, hasRead: false }],
        ['The room is full.', { canPlay: false, isConnected: false, error: 'The room is full.' }],
        ['You won', { canPlay: false, status: 'reporting', moves: resigned }],
        ['Saving the result…', { canPlay: false, status: 'reporting', moves: resigned }],
        ['You lost', { canPlay: false, status: 'agreed', moves: resigned, seat: 2 }],
        ['Waiting for your opponent’s page to confirm the result.', { canPlay: false, status: 'report-missing', moves: resigned }],
        ['Both players confirmed the result.', { canPlay: false, status: 'agreed', moves: resigned }],
        ['You and your opponent have different results, so this game gives no points.', {
            canPlay: false,
            status: 'disputed',
            moves: resigned
        }]
    ])('says "%s" and takes no move', (text, view) => {
        const page = toPage(view);
        expect(page).toContain(text);
        expect(canMove(page)).toBe(false);
    });

    it('says only that the seat ended once it did', () => {
        const page = toPage({ canPlay: false, isConnected: false, seat: null, error: 'Sign in to continue.' }, null, 'Your seat has ended.');
        expect(page).toContain('Your seat has ended.');
        expect(page).not.toMatch(/Sign in|Connection lost|Your turn|Opponent’s turn/);
        expect(canMove(page)).toBe(false);
    });

    it('takes the move of the player whose turn it is, also while the opponent is away', () => {
        expect(toPage({})).toContain('Your turn');
        expect(toPage({})).not.toContain(away);
        expect(canMove(toPage({}))).toBe(true);
        expect(toPage({ isFull: false })).toContain(away);
        expect(canMove(toPage({ isFull: false }))).toBe(true);
    });

    it.each<readonly [NonNullable<RoomMatchView['refusal']>, string]>([
        ['number-conflict', 'Your move did not count, because another move came first.'],
        ['move-limit', 'Your move did not count, because this game has reached its longest length.'],
        ['list-too-large', 'Your move did not count, because this game has reached its longest length.'],
        ['not-seated', 'Your move did not count.']
    ])('explains a move refused as %s, and takes another', (refusal, text) => {
        const page = toPage({ refusal });
        expect(page).toContain('<p role="alert">' + text + '</p>');
        expect(canMove(page)).toBe(true);
    });

    it('offers the way back only to a page that does not return by itself', () => {
        expect(toPage({ isConnected: false })).not.toContain('Play here');
        expect(toPage({ isConnected: false }, () => {})).toContain('Play here');
        expect(toPage({ isConnected: false }, () => {})).not.toContain('Trying again');
    });

    it('says why the page is not connected, also where it offers the way back', () => {
        const page = toPage({ isConnected: false, error: 'The room is full.' }, () => {});
        expect(page).toContain('The room is full.');
        expect(page).toContain('Play here');
    });
});
