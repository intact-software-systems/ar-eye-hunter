import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';

import { replayCourts } from '../../../src/game-night/destination/replay-courts.ts';

const { CourtTable } = await replayCourts.checkers();

const playing: RoomMatchView = {
    status: 'playing',
    isConnected: true,
    hasRead: true,
    error: null,
    isFull: true,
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
        <CourtTable name="Checkers" view={{ ...playing, ...view }} play={() => {}} reconnect={reconnect} seatEnd={seatEnd} />
    );
const canMove = (page: string): boolean => /<button[^>]*aria-label="c3 [^>]*>/u.exec(page)?.[0].includes('disabled') === false;
const canResign = (page: string): boolean => /<button([^>]*)>Resign</u.exec(page)?.[1].includes('disabled') === false;

describe('the Checkers court', () => {
    it.each<readonly [string, Partial<RoomMatchView>]>([
        ['Waiting for opponent', { status: 'waiting-for-players', isFull: false, seat: null }],
        ['Setting up the board…', { status: 'opening', seat: null }],
        ['This game started with another version of Checkers. Reload the page.', { status: 'rules-differ' }],
        ['Opponent’s turn', { seat: 2 }],
        ['Sending your move…', { ownMove: 'sending' }],
        ['Your move has not arrived yet. Trying again…', { ownMove: 'unanswered' }],
        ['Connection lost. Trying again…', { isConnected: false }],
        ['Connecting…', { isConnected: false, hasRead: false }],
        ['The room is full.', { isConnected: false, error: 'The room is full.' }],
        ['You won', { status: 'reporting', moves: resigned }],
        ['Saving the result…', { status: 'reporting', moves: resigned }],
        ['You lost', { status: 'agreed', moves: resigned, seat: 2 }],
        ['Waiting for your opponent’s page to confirm the result.', { status: 'report-missing', moves: resigned }],
        ['Both players confirmed the result.', { status: 'agreed', moves: resigned }],
        ['You and your opponent have different results, so this game gives no points.', {
            status: 'disputed',
            moves: resigned
        }]
    ])('says "%s" and takes no move', (text, view) => {
        const page = toPage(view);
        expect(page).toContain(text);
        expect(canMove(page)).toBe(false);
    });

    it('says only that the seat ended once it did', () => {
        const page = toPage({ isConnected: false, seat: null, error: 'Sign in to continue.' }, null, 'Your seat has ended.');
        expect(page).toContain('Your seat has ended.');
        expect(page).not.toMatch(/Sign in|Connection lost|Your turn|Opponent’s turn/);
        expect(canMove(page)).toBe(false);
    });

    it('takes no resignation while a move is on its way, and one in either turn otherwise', () => {
        expect(canResign(toPage({ ownMove: 'sending' }))).toBe(false);
        expect(canResign(toPage({ ownMove: 'unanswered' }))).toBe(false);
        expect(canResign(toPage({}))).toBe(true);
        expect(canResign(toPage({ seat: 2 }))).toBe(true);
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
