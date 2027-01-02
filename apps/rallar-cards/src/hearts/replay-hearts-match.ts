import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import type { RoomDeal, RoomPassRule } from '@shared/api/room-move-lists/room-deal.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import type { RoomShare } from '@shared/api/room-move-lists/room-shares.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import { deck, isCard, isDeck, type Card } from '../card-deck.ts';
import { seats, type Seat } from '../card-seats.ts';
import { findPlayRules } from './hearts-rules.ts';
import { computeScores } from './hearts-scores.ts';
import {
    computeTable,
    createHeartsTable,
    passOffsets,
    type HeartsTable
} from './hearts-table.ts';

/** What a seated player adds to the list for a card. Its proof says that the seat holds the card and may play it. */
export interface HeartsMove {
    readonly card: Card;
}

/** The match as everyone sees it, without any hand. */
export interface HeartsMatch {
    readonly phase: 'deal' | 'pass' | 'play' | 'over';
    /** Counted from one; zero before the first deal. */
    readonly handNumber: number;
    /** The number of the deal in play; null in the phases `deal` and `over`. */
    readonly deal: number | null;
    /** The hand in play, or the last one. Nobody has the turn until somebody shows the 2 of clubs. */
    readonly table: HeartsTable;
    readonly passedSeats: readonly Seat[];
    /** The cards of this deal that were played. */
    readonly playedCards: readonly Card[];
    /** The points of the finished hands. */
    readonly scores: readonly number[];
    readonly winner: Seat | null;
}

const handSize = 13;

const newMatch: HeartsMatch = {
    phase: 'deal',
    handNumber: 0,
    deal: null,
    table: createHeartsTable(1),
    passedSeats: [],
    playedCards: [],
    scores: [0, 0, 0, 0],
    winner: null
};

/** The list takes any value, so each page skips what the rules do not allow, and all pages get the same match. */
export function replayHeartsMatch(moves: readonly RoomMoveList.Move[]): HeartsMatch {
    return moves.reduce(applyMove, newMatch);
}

/** Each seat's rank in seat order, or null while the match goes on. Seats with the same points share a rank. */
export function computeHeartsRanks(moves: readonly RoomMoveList.Move[]): readonly number[] | null {
    const { winner, scores } = replayHeartsMatch(moves);
    return winner === null ? null : scores.map((points) => 1 + scores.filter((other) => other < points).length);
}

/** The number of the deal in play, or null while there is none. */
export function findHeartsDeal(moves: readonly RoomMoveList.Move[]): number | null {
    return replayHeartsMatch(moves).deal;
}

/** The only deal that counts next. */
export function computeNextHeartsDeal({ handNumber }: HeartsMatch): RoomDeal {
    return { values: deck, handSize, pass: toPassRule(createHeartsTable(handNumber + 1)) };
}

/** What a seat must lack to play this card now. Cards already played do not matter, because everyone saw them. */
export function computeRequiredLacks({ table, playedCards }: HeartsMatch, card: Card): readonly Card[] {
    const rules = findPlayRules(table, card);
    return rules.length === 0
        ? []
        : deck.filter((other) => rules.some(({ isBetter }) => isBetter(other)) && !playedCards.includes(other));
}

/** The cards that the seat of this share still has. A share keeps the cards that the seat played. */
export function toHeartsHand({ playedCards }: HeartsMatch, { values }: RoomShare): readonly Card[] {
    return values.filter(isCard).filter((card) => !playedCards.includes(card));
}

function applyMove(match: HeartsMatch, move: RoomMoveList.Move): HeartsMatch {
    switch (match.phase) {
        case 'deal':
            return move.dealt ? applyDeal(match, move.number, move.dealt) : match;
        case 'pass':
            return move.passed?.deal === match.deal ? applyPass(match, toSeat(move)) : match;
        case 'play':
            return applyPlay(match, move);
        case 'over':
            return match;
    }
}

/** Later deals of the same hand do not count, so nobody who saw a bad hand can deal again. */
function applyDeal(match: HeartsMatch, number: number, dealt: RoomDeal): HeartsMatch {
    const handNumber = match.handNumber + 1;
    const table = createHeartsTable(handNumber);
    return isDeck(dealt.values) && dealt.handSize === handSize && jsonEquals(dealt.pass, toPassRule(table))
        ? {
            ...match,
            phase: dealt.pass ? 'pass' : 'play',
            handNumber,
            deal: number,
            table,
            passedSeats: [],
            playedCards: []
        }
        : match;
}

function applyPass(match: HeartsMatch, seat: Seat): HeartsMatch {
    const passedSeats = [...match.passedSeats, seat];
    return { ...match, passedSeats, phase: passedSeats.length === seats.length ? 'play' : 'pass' };
}

function applyPlay(match: HeartsMatch, move: RoomMoveList.Move): HeartsMatch {
    const card = readPlayedCard(match, move);
    if (card === null) {
        return match;
    }
    const table = computeTable(match.table, { seat: toSeat(move), card });
    const played = { ...match, table, playedCards: [...match.playedCards, card] };
    if (table.tricksPlayed < handSize) {
        return played;
    }
    const { hand, total, winner } = computeScores(table.penalties, match.scores);
    return {
        ...played,
        phase: winner === undefined ? 'deal' : 'over',
        deal: null,
        table: { ...table, penalties: hand },
        scores: total,
        winner: winner ?? null
    };
}

/** The card that this move plays by the rules, or null. The server checked its proof against the seat's hidden hand. */
function readPlayedCard(match: HeartsMatch, { seat, value, proof }: RoomMoveList.Move): Card | null {
    const { table: { turn }, deal, playedCards } = match;
    if (proof?.deal !== deal || !isApiJsonObject(value) || !hasExactKeys(value, ['card']) || !isCard(value.card)) {
        return null;
    }
    const { card } = value;
    const isInTurn = turn === undefined ? card === '♣2' : turn === seat - 1;
    return isInTurn && proof!.holds.includes(card) && !playedCards.includes(card) &&
            computeRequiredLacks(match, card).every((other) => proof!.lacks.includes(other))
        ? card
        : null;
}

function toPassRule({ direction }: HeartsTable): RoomPassRule | null {
    return direction === 'hold' ? null : { count: 3, offset: passOffsets[direction] };
}

function toSeat({ seat }: RoomMoveList.Move): Seat {
    return seat - 1 as Seat;
}
