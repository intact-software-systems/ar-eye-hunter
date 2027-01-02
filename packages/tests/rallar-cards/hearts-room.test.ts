import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';

import type { RoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { seatNames, seats, type Seat } from '../../../apps/rallar-cards/src/card-seats.ts';
import { HeartsRoom } from '../../../apps/rallar-cards/src/hearts-room.tsx';
import { HeartsList } from './hearts-list.ts';

const everyone = 'You can play again once all four players are here.';
const opener = 'Whoever has the 2 of clubs starts';

let list: HeartsList;

beforeEach(() => {
    list = new HeartsList(createSeededRandom(3));
});

/** The page of this seat, or of somebody who watches, with the list as it is now. */
function toPage(seat: Seat | null, view: Partial<RoomMatchView> = {}, room: Partial<RoomMatch> = {}): string {
    return renderToStaticMarkup(createElement(HeartsRoom, {
        view: {
            status: 'playing',
            isConnected: true,
            hasRead: true,
            error: null,
            isFull: true,
            canStart: false,
            canPlayAgain: false,
            list: {
                listId: 'match-first',
                openedAtEpochMs: 1,
                seats: seats.map((index) => ({ seat: index + 1, principalId: `player-${index + 1}` }))
            },
            seat: seat === null ? null : seat + 1,
            moves: list.moves,
            ownMove: null,
            refusal: null,
            share: seat === null ? null : list.share(seat),
            ...view
        },
        deal: () => {},
        pass: () => {},
        play: () => {},
        playAgain: () => {},
        start: () => {},
        reconnect: null,
        seatEnd: null,
        ...room
    }));
}

const button = (page: string, text: string) => new RegExp(`<button([^>]*)>${text}</button>`, 'u').exec(page);
const canPress = (page: string, text: string) => button(page, text)?.[1].includes('disabled') === false;
const canChoose = (page: string) => /<button(?![^>]*disabled)[^>]*aria-pressed/u.test(page);
const passAll = () => seats.forEach((seat) => list.pass(seat, list.hand(seat).slice(0, 3)));
const holder = () => seats.find((seat) => list.hand(seat).includes('♣2'))!;

describe('the Hearts page', () => {
    it.each<readonly [string, Partial<RoomMatchView>]>([
        ['Waiting for four players', { status: 'waiting-for-players', isFull: false, seat: null }],
        ['Setting up the table…', { status: 'opening', seat: null }],
        ['This match started with another version of Hearts. Reloading the page may help.', { status: 'rules-differ' }]
    ])('says "%s" and lets nobody deal', (text, view) => {
        const page = toPage(0, view);
        expect(page).toContain(text);
        expect(button(page, 'Deal cards')).toBeNull();
    });

    it('lets every seat deal, and nobody who watches', () => {
        seats.forEach((seat) => expect(canPress(toPage(seat), 'Deal cards')).toBe(true));
        expect(canPress(toPage(3, { ownMove: 'sending' }), 'Deal cards')).toBe(false);
        expect(canPress(toPage(3, { isConnected: false }), 'Deal cards')).toBe(false);
        expect(button(toPage(null), 'Deal cards')).toBeNull();
        expect(toPage(null)).toContain('Watching');
    });

    it('passes three cards, then waits for the other seats', () => {
        list.deal();
        const before = toPage(0);
        expect(before).toContain('Hand 1 · You are South');
        expect(before).toContain('Pass left');
        expect(before).toContain('Select three cards');
        expect(canChoose(before)).toBe(true);
        const passed = list.hand(0).slice(0, 3);
        list.pass(0, passed);
        const after = toPage(0);
        expect(after).toContain('Pass confirmed');
        expect(after.match(/aria-pressed="true"/gu)).toHaveLength(3);
        expect(canChoose(after)).toBe(false);
        expect(canPress(after, 'Confirm pass')).toBe(false);
        expect(canChoose(toPage(1))).toBe(true);
    });

    it('keeps the table of a player whose seat ended, and says only that', () => {
        list.deal();
        const page = toPage(null, { isConnected: false, error: 'Sign in to continue.' }, { seatEnd: 'Your seat has ended.' });
        expect(page).toContain('Your seat has ended.');
        expect(page).toContain('Hand 1');
        expect(page).not.toMatch(/Watching|Sign in|Connection lost/);
    });

    it('says that the cards are on their way while the page reads them', () => {
        list.deal();
        expect(toPage(0, { share: null })).toContain('Getting your cards…');
        expect(toPage(0)).not.toContain('Getting your cards…');
    });

    it('names nobody for the opening card, except to the one who has it', () => {
        list.deal();
        passAll();
        for (const seat of seats) {
            const page = toPage(seat);
            expect(page).toContain(opener);
            expect(page).not.toContain(' to play');
            expect(page.includes('Your turn')).toBe(seat === holder());
            expect(canChoose(page)).toBe(seat === holder());
        }
        expect(toPage(null)).toContain(opener);
    });

    it('takes a card only from the seat to play, also while another player is away', () => {
        list.deal();
        passAll();
        list.play(holder(), '♣2');
        const turn = list.match.table.turn!;
        for (const seat of seats) {
            expect(canChoose(toPage(seat))).toBe(seat === turn);
            expect(toPage(seat)).toContain(`${seatNames[turn]} to play`);
            expect(toPage(seat).includes('Your turn')).toBe(seat === turn);
        }
        const away = toPage(turn, { isFull: false });
        expect(away).toContain('Another player is away. The match goes on, and your own cards still count.');
        expect(canChoose(away)).toBe(true);
        expect(canChoose(toPage(turn, { ownMove: 'sending' }))).toBe(false);
        expect(canChoose(toPage(turn, { isConnected: false }))).toBe(false);
        expect(toPage(null)).not.toContain('aria-pressed');
    });

    it('shows the points of a finished hand, and lets every seat deal the next one', () => {
        list.playHand();
        const page = toPage(2);
        expect(page).toContain('Hand complete');
        expect(page).toContain('Last trick');
        seats.forEach((seat) => expect(page).toContain(`${list.match.table.penalties[seat]} / ${list.match.scores[seat]}`));
        expect(canPress(page, 'Next hand')).toBe(true);
        expect(button(page, 'Deal cards')).toBeNull();
    });

    it('names the winner, and plays again once the match may be followed and the room is full', () => {
        while (list.match.phase !== 'over') {
            list.playHand();
        }
        const over = { status: 'agreed', canPlayAgain: true } as const;
        const page = toPage(1, over);
        expect(page).toContain(`${seatNames[list.match.winner!]} wins`);
        expect(page).toContain('The result counts. At least three of the four pages confirmed it.');
        expect(button(page, 'Next hand')).toBeNull();
        expect(canPress(page, 'Play again')).toBe(true);
        const away = toPage(1, { ...over, isFull: false });
        expect(canPress(away, 'Play again')).toBe(false);
        expect(away).toContain(everyone);
        expect(page).not.toContain(everyone);
        expect(canPress(toPage(1, { ...over, isConnected: false }), 'Play again')).toBe(false);
        const closed = toPage(1, { ...over, canPlayAgain: false, isFull: false });
        expect(button(closed, 'Play again')).toBeNull();
        expect(closed).not.toContain(everyone);
        expect(button(toPage(1, { ...over, status: 'opening' }), 'Play again')).toBeNull();
    });

    it('says that three of the four pages are enough while it waits for them', () => {
        while (list.match.phase !== 'over') {
            list.playHand();
        }
        expect(toPage(1, { status: 'report-missing' })).toContain('The result counts once three of the four pages confirmed it.');
    });

    it('plays again after a match of another version once it may be followed, and never deals in it', () => {
        const page = toPage(0, { status: 'rules-differ', canPlayAgain: true });
        expect(canPress(page, 'Play again')).toBe(true);
        expect(button(page, 'Deal cards')).toBeNull();
        expect(button(toPage(0, { status: 'rules-differ' }), 'Play again')).toBeNull();
    });

    it('lets newcomers start anew once every player of an unfinished match left', () => {
        for (const isDealt of [false, true]) {
            if (isDealt) {
                list.deal();
            }
            expect(button(toPage(null), 'Play again')).toBeNull();
            expect(canPress(toPage(null, { canPlayAgain: true }), 'Play again')).toBe(true);
            expect(canPress(toPage(null, { canPlayAgain: true, isFull: false }), 'Play again')).toBe(false);
        }
    });
});
