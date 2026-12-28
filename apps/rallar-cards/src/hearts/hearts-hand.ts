import { computeShuffledOrder } from '@shared/random/compute-shuffled-order.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    computePenalty,
    computePlayError,
    ranks,
    resolveTrickWinner,
    seats,
    suits,
    type Card,
    type Play,
    type Seat,
    type TrickState
} from './hearts-rules.ts';

export interface HeartsHand {
    readonly hands: readonly (readonly Card[])[];
    readonly passes: readonly (readonly Card[])[];
    readonly table: HeartsTable;
}

export interface HeartsTable extends TrickState {
    readonly turn: Seat | undefined;
    readonly direction: 'left' | 'right' | 'across' | 'hold';
    readonly lastTrick: readonly Play[];
    readonly penalties: readonly number[];
}

export interface PrivateHand {
    readonly cards: readonly Card[];
    readonly pass: readonly Card[];
}

const directions = ['left', 'right', 'across', 'hold'] as const;
const deck = suits.flatMap((suit) => ranks.map((rank): Card => `${suit}${rank}`));

export function computeHeartsOrder(random: () => number): readonly Card[] {
    return computeShuffledOrder(deck, random);
}

export function dealHearts(order: readonly Card[], handNumber: number): Either<string, HeartsHand> {
    if (!Number.isSafeInteger(handNumber) || handNumber < 1) {
        return Either.ofLeft('Start at hand one.');
    }
    if (order.length !== deck.length || !deck.every((card) => order.includes(card))) {
        return Either.ofLeft('Deal exactly one of each card.');
    }
    const hands = seats.map((seat) => order.filter((_, index) => index % 4 === seat));
    const direction = directions[(handNumber - 1) % 4];
    return Either.ofRight({
        hands,
        passes: seats.map(() => []),
        table: {
            turn: direction === 'hold' ? seats.find((seat) => hands[seat].includes('♣2')) : undefined,
            direction,
            trick: [],
            lastTrick: [],
            tricksPlayed: 0,
            heartsBroken: false,
            penalties: [0, 0, 0, 0]
        }
    });
}

export function toPrivateHand(hand: HeartsHand, seat: Seat): PrivateHand {
    return { cards: hand.hands[seat], pass: hand.passes[seat] };
}

export function passCards(hand: HeartsHand, seat: Seat, cards: readonly Card[]): Either<string, HeartsHand> {
    const { table, hands } = hand;
    if (table.direction === 'hold' || table.turn !== undefined || table.tricksPlayed > 0 || hand.passes[seat].length) {
        return Either.ofLeft('You cannot pass now.');
    }
    if (cards.length !== 3 || new Set(cards).size !== 3 || !cards.every((card) => hands[seat].includes(card))) {
        return Either.ofLeft('Select three different cards in your hand.');
    }

    const passes = hand.passes.with(seat, [...cards]);
    if (passes.some((pass) => pass.length === 0)) {
        return Either.ofRight({ ...hand, passes });
    }
    const offset = { left: 1, right: 3, across: 2 }[table.direction];
    const exchanged = seats.map((recipient) => {
        const retained = hands[recipient].filter((card) => !passes[recipient].includes(card));
        return [...retained, ...passes[(recipient + 4 - offset) % 4]];
    });
    return Either.ofRight({
        hands: exchanged,
        passes: seats.map(() => []),
        table: { ...table, turn: seats.find((player) => exchanged[player].includes('♣2')) }
    });
}

export function playCard(hand: HeartsHand, seat: Seat, card: Card): Either<string, HeartsHand> {
    if (hand.table.turn !== seat) {
        return Either.ofLeft('Wait for your turn.');
    }
    const cards = hand.hands[seat];
    const error = computePlayError(hand.table, cards, card);
    if (error) {
        return Either.ofLeft(error);
    }
    return Either.ofRight({
        ...hand,
        hands: hand.hands.with(seat, cards.filter((other) => other !== card)),
        table: computeTable(hand.table, { seat, card })
    });
}

export function computeTable(table: HeartsTable, play: Play): HeartsTable {
    const trick = [...table.trick, play];
    const heartsBroken = table.heartsBroken || play.card.startsWith('♥');
    if (trick.length < 4) {
        return { ...table, trick, heartsBroken, turn: seats[(play.seat + 1) % 4] };
    }
    const winner = resolveTrickWinner(trick);
    const penalty = trick.reduce((sum, play) => sum + computePenalty(play.card), 0);
    const tricksPlayed = table.tricksPlayed + 1;
    return {
        ...table,
        trick: [],
        lastTrick: trick,
        tricksPlayed,
        heartsBroken,
        turn: tricksPlayed === 13 ? undefined : winner,
        penalties: table.penalties.with(winner, table.penalties[winner] + penalty)
    };
}
