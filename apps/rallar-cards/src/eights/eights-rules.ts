import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    dealCards,
    isCard,
    isSuit,
    type Card,
    type Suit
} from '../card-deck.ts';
import { seats, type Seat } from '../card-seats.ts';

export interface EightsDiscard {
    readonly top: Card;
    readonly suit: Suit;
}

export interface EightsHand extends EightsDiscard {
    readonly hands: readonly (readonly Card[])[];
    readonly stock: readonly Card[];
    readonly turn: Seat;
    readonly passes: number;
    readonly scores: readonly number[] | null;
}

export type EightsMove = { readonly kind: 'draw' | 'pass'; } | {
    readonly kind: 'play';
    readonly card: Card;
    readonly suit?: Suit;
};

export function isEightsMove(value: unknown): value is EightsMove {
    if (!isApiJsonObject(value)) {
        return false;
    }
    if (value.kind === 'draw' || value.kind === 'pass') {
        return hasExactKeys(value, ['kind']);
    }
    return value.kind === 'play' && isCard(value.card) && (value.card.endsWith('8')
        ? hasExactKeys(value, ['kind', 'card', 'suit']) && isSuit(value.suit)
        : hasExactKeys(value, ['kind', 'card']));
}

export function dealEights(order: readonly Card[]): EightsHand {
    const top = order[20];
    return {
        hands: dealCards(order.slice(0, 20)),
        top,
        suit: top[0] as Suit,
        stock: order.slice(21),
        turn: 0,
        passes: 0,
        scores: null
    };
}

export function canPlay(discard: EightsDiscard, card: Card) {
    return card.endsWith('8') || card[0] === discard.suit || card.slice(1) === discard.top.slice(1);
}

export function computeEightsTurn(hand: EightsHand, move: EightsMove): Either<string, EightsHand> {
    if (hand.scores || !isEightsMove(move)) {
        return Either.ofLeft('Choose a valid move.');
    }
    const { hands, stock, turn } = hand;
    const cards = hands[turn];
    const next = seats[(turn + 1) % seats.length];
    if (move.kind === 'play') {
        const { card } = move;
        if (!cards.includes(card) || !canPlay(hand, card)) {
            return Either.ofLeft('Match rank or suit, or play an eight.');
        }
        const remaining = hands.with(turn, cards.filter((other) => other !== card));
        return Either.ofRight({
            top: card,
            suit: move.suit ?? card[0] as Suit,
            stock,
            turn: next,
            passes: 0,
            hands: remaining,
            scores: cards.length === 1 ? remaining.map(computePenalty) : null
        });
    }
    if (cards.some((card) => canPlay(hand, card))) {
        return Either.ofLeft('Play a matching card.');
    }
    if (stock.length) {
        return move.kind === 'draw'
            ? Either.ofRight({
                ...hand,
                hands: hands.with(turn, [...cards, stock[0]]),
                turn: next,
                stock: stock.slice(1)
            })
            : Either.ofLeft('Draw one card.');
    }
    if (move.kind !== 'pass') {
        return Either.ofLeft('The stock is empty. Pass your turn.');
    }
    const passes = hand.passes + 1;
    return Either.ofRight({
        ...hand,
        turn: next,
        passes,
        scores: passes === seats.length ? hands.map(computePenalty) : null
    });
}

function computePenalty(cards: readonly Card[]) {
    return cards.reduce((sum, card) => {
        const rank = card.slice(1);
        const points = rank === '8' ? 50 : rank === 'A' ? 1 : Number(rank) || 10;
        return sum + points;
    }, 0);
}
