// @vitest-environment happy-dom
import type { RoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import { ranks, toSortedHand } from '../../../apps/rallar-cards/src/card-deck.ts';
import { seats, type Seat } from '../../../apps/rallar-cards/src/card-seats.ts';
import { HeartsEntry } from '../../../apps/rallar-cards/src/hearts-entry.tsx';
import { HeartsRoom } from '../../../apps/rallar-cards/src/hearts-room.tsx';
import { HeartsList } from './hearts-list.ts';

const container = document.createElement('div');
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

it('explains the opening lead, pass rotation and penalties in the library rules', async () => {
    await act(() => root.render(createElement(HeartsEntry)));
    const rules = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'How to play');
    await act(() => rules?.click());
    const dialog = container.querySelector('dialog[open]');
    expect(dialog?.textContent).toContain('2 of clubs');
    expect(dialog?.textContent).toContain('left, right, then across');
    expect(dialog?.textContent).toContain('queen of spades costs 13');
});

it('sorts the dealt hand by suit and rank and reports progress beside selected cards until the player can confirm a pass', async () => {
    const list = new HeartsList(createSeededRandom(1));
    list.deal();
    const passes: object[] = [];
    await showRoom(list, 0, { pass: (deal, values) => passes.push({ deal, values }) });
    const cards = container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]');
    const suits = ['clubs', 'diamonds', 'spades', 'hearts'];
    const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'Jack', 'Queen', 'King', 'Ace'];
    const positions = Array.from(cards, (card) => {
        const [rank, suit] = card.getAttribute('aria-label')!.split(' of ');
        return suits.indexOf(suit) * ranks.length + ranks.indexOf(rank);
    });
    expect(positions).toHaveLength(13);
    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
    const confirm = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Confirm pass');
    for (const [index, count] of [[0, 1], [1, 2], [1, 1], [1, 2], [2, 3]]) {
        await act(() => cards[index].click());
        const status = Array.from(container.querySelectorAll('[role=status]')).find((node) => node.textContent?.includes(cards[0].getAttribute('aria-label')!));
        expect(status?.textContent).toContain(count + ' of 3');
        expect(confirm?.disabled).toBe(count !== 3);
    }
    await act(() => confirm?.click());
    expect(passes).toEqual([{ deal: 1, values: toSortedHand(list.hand(0)).slice(0, 3) }]);
});

it('plays a discard with the cards that the hand must lack for it', async () => {
    const list = new HeartsList(createSeededRandom(1));
    const suits = (['♣', '♦', '♠', '♥'] as const).map((suit) => ranks.map((rank) => `${suit}${rank}` as const));
    list.deal(undefined, suits.flat());
    seats.forEach((seat) => list.pass(seat, suits[seat].slice(0, 3)));
    // West has the three lowest clubs now and opens; North has only spades and diamonds.
    list.play(1, '♣2');
    const plays: object[] = [];
    await showRoom(list, 2, { play: (value, proof) => plays.push({ value, proof }) });
    await act(() => container.querySelector<HTMLButtonElement>('[aria-label="Ace of spades"]')?.click());
    const confirm = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Play card');
    await act(() => confirm?.click());
    const lacks = ranks.slice(1).map((rank) => `♣${rank}`);
    expect(plays).toEqual([{ value: { card: '♠A' }, proof: { deal: 1, holds: ['♠A'], lacks } }]);
});

async function showRoom(list: HeartsList, seat: Seat, actions: Partial<RoomMatch>) {
    await act(() =>
        root.render(createElement(HeartsRoom, {
            view: {
                status: 'playing',
                isConnected: true,
                hasRead: true,
                error: null,
                isFull: true,
                presentPlayerIds: seats.map((index) => `player-${index + 1}`),
                isWatching: false,
                canStart: false,
                canPlay: true,
                canPlayAgain: false,
                list: {
                    listId: 'match-first',
                    openedAtEpochMs: 1,
                    seats: seats.map((index) => ({ seat: index + 1, principalId: `player-${index + 1}` }))
                },
                seat: seat + 1,
                moves: list.moves,
                ownMove: null,
                refusal: null,
                share: list.share(seat)
            },
            deal: () => {},
            pass: () => {},
            play: () => {},
            playAnywhere: () => {},
            playAgain: () => {},
            start: () => {},
            reconnect: null,
            seatEnd: null,
            ...actions
        }))
    );
}
