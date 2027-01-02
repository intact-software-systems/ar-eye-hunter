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

/** A rule against a card, which holds while the hand has one of the cards that `isBetter` names. */
interface PlayRule {
    readonly error: string;
    readonly isBetter: (card: Card) => boolean;
}

/** Every rule against this card at this point of the hand. Everyone sees the trick, so everyone finds the same rules. */
export function findPlayRules(state: TrickState, card: Card): readonly PlayRule[] {
    const lead = state.trick[0];
    const isFirstTrick = state.tricksPlayed === 0;
    if (!lead) {
        if (isFirstTrick && card !== '♣2') {
            return [{ error: 'Open with the 2 of clubs.', isBetter: (other) => other === '♣2' }];
        }
        return !state.heartsBroken && card.startsWith('♥')
            ? [{
                error: 'Hearts are unbroken. Lead another suit.',
                isBetter: (other) => !other.startsWith('♥')
            }]
            : [];
    }
    const suit = lead.card[0];
    const rules: PlayRule[] = [];
    if (card[0] !== suit) {
        rules.push({ error: `Follow suit with ${suitNames[suit]}.`, isBetter: (other) => other[0] === suit });
    }
    if (isFirstTrick && computePenalty(card) > 0) {
        rules.push({
            error: 'Save penalty cards until after the first trick.',
            isBetter: (other) => computePenalty(other) === 0
        });
    }
    return rules;
}

export function computePlayError(state: TrickState, cards: readonly Card[], card: Card): string | undefined {
    return cards.includes(card)
        ? findPlayRules(state, card).find(({ isBetter }) => cards.some(isBetter))?.error
        : 'Choose a card in your hand.';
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
