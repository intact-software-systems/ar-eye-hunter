import { computeShuffledOrder } from '@shared/random/compute-shuffled-order.ts';

import { seats } from './card-seats.ts';

export const suits = ['♣', '♦', '♠', '♥'] as const;
export const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;
export type Suit = typeof suits[number];
export type Card = `${typeof suits[number]}${typeof ranks[number]}`;
export const suitNames: Readonly<Record<string, string>> = {
    '♣': 'clubs',
    '♦': 'diamonds',
    '♠': 'spades',
    '♥': 'hearts'
};
export const deck: readonly Card[] = suits.flatMap((suit) => ranks.map((rank): Card => `${suit}${rank}`));
const rankNames: Readonly<Record<string, string>> = { J: 'Jack', Q: 'Queen', K: 'King', A: 'Ace' };

export function toCardName(card: Card): string {
    const rank = card.slice(1);
    return `${rankNames[rank] ?? rank} of ${suitNames[card[0]]}`;
}

/** The cards of one hand by suit, then from low to high. */
export function toSortedHand(hand: readonly Card[]): readonly Card[] {
    return deck.filter((card) => hand.includes(card));
}

export function isCard(value: unknown): value is Card {
    return typeof value === 'string' && isSuit(value[0]) &&
        ranks.some((rank) => value.slice(1) === rank);
}

export function computeDeckOrder(random: () => number): readonly Card[] {
    return computeShuffledOrder(deck, random);
}

export function isSuit(value: unknown): value is Suit {
    return typeof value === 'string' && suits.some((suit) => suit === value);
}

export function isDeck(order: readonly string[]) {
    return order.length === deck.length && deck.every((card) => order.includes(card));
}

export function dealCards(order: readonly Card[]) {
    return seats.map((seat) => order.filter((_, index) => index % seats.length === seat));
}
