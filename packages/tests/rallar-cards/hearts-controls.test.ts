// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import { computeDeckOrder } from '../../../apps/rallar-cards/src/card-deck.ts';
import HeartsEntry from '../../../apps/rallar-cards/src/hearts-entry.tsx';
import { HeartsRoom } from '../../../apps/rallar-cards/src/hearts-room.tsx';
import { dealHearts, toPrivateHand } from '../../../apps/rallar-cards/src/hearts/hearts-hand.ts';
import { scope } from '../../../apps/rallar-cards/src/hearts/hearts-view.ts';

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
    expect(dialog?.textContent).toContain('Crazy Eights');
});

it('sorts the dealt hand by suit and rank and reports progress beside selected cards until the player can confirm a pass', async () => {
    const dealt = dealHearts(computeDeckOrder(() => 0.25), 1).right!;
    await act(() =>
        root.render(createElement(HeartsRoom, {
            roomRef: { ...scope, groupId: 'room' },
            revision: 1,
            pending: false,
            refresh: async () => {},
            send: () => {},
            view: {
                interrupted: false,
                online: 4,
                canDeal: false,
                event: false,
                seat: 0,
                match: 'game',
                number: 1,
                table: dealt.table,
                hand: toPrivateHand(dealt, 0),
                scores: [0, 0, 0, 0],
                winner: null,
                ready: 0,
                voted: false
            }
        }))
    );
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
});
