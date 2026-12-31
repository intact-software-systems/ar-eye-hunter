import {
    ranks,
    suitNames,
    type Card
} from '../card-deck.ts';
import { type Seat } from '../card-seats.ts';

export interface Play {
    readonly seat: Seat;
    readonly card: Card;
}

export interface TrickState {
    readonly trick: readonly Play[];
    readonly tricksPlayed: number;
    readonly heartsBroken: boolean;
}

export function computePlayError(state: TrickState, cards: readonly Card[], card: Card): string | undefined {
    if (!cards.includes(card)) {
        return 'Choose a card in your hand.';
    }
    const lead = state.trick[0];
    if (!lead) {
        if (state.tricksPlayed === 0 && card !== '♣2') {
            return 'Open with the 2 of clubs.';
        }
        if (!state.heartsBroken && card.startsWith('♥') && cards.some((other) => !other.startsWith('♥'))) {
            return 'Hearts are unbroken. Lead another suit.';
        }
        return undefined;
    }

    const suit = lead.card[0];
    if (card[0] !== suit && cards.some((other) => other[0] === suit)) {
        return `Follow suit with ${suitNames[suit]}.`;
    }
    if (state.tricksPlayed === 0 && computePenalty(card) > 0 && cards.some((other) => computePenalty(other) === 0)) {
        return 'Save penalty cards until after the first trick.';
    }
    return undefined;
}

export function computePenalty(card: Card): number {
    return card === '♠Q' ? 13 : card.startsWith('♥') ? 1 : 0;
}

export function resolveTrickWinner(trick: readonly Play[]): Seat {
    let highest = trick[0];
    for (const play of trick) {
        if (play.card[0] === highest.card[0] && computeRank(play.card) > computeRank(highest.card)) {
            highest = play;
        }
    }
    return highest.seat;
}

function computeRank(card: Card): number {
    return ranks.findIndex((rank) => card.slice(1) === rank);
}
