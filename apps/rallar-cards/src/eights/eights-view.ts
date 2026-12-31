import { hasExactKeys, requireRecord } from '@shared/api/exact-object-decoding.ts';

import {
    isCard,
    isSuit,
    type Card
} from '../card-deck.ts';
import {
    isScore,
    isSeat,
    type Seat
} from '../card-seats.ts';
import type { EightsDiscard } from './eights-rules.ts';

export const eightsScope = { applicationId: 'rallar-cards-eights', workspaceId: 'default' };

export interface EightsTable extends EightsDiscard {
    readonly stock: number;
    readonly counts: readonly number[];
    readonly scores: readonly number[] | null;
    readonly turn: Seat;
}

export interface EightsView {
    readonly online: number;
    readonly interrupted: boolean;
    readonly canDeal: boolean;
    readonly seat: Seat | null;
    readonly table: EightsTable | null;
    readonly hand: readonly Card[] | null;
}

export function decodeEightsView(raw: unknown): EightsView {
    const value = requireRecord(raw, 'Crazy Eights');
    if (
        !hasExactKeys(value, ['online', 'interrupted', 'canDeal', 'seat', 'table', 'hand']) ||
        !Number.isSafeInteger(value.online) || typeof value.interrupted !== 'boolean' ||
        typeof value.canDeal !== 'boolean' ||
        (value.seat === null
            ? value.hand !== null
            : !isSeat(value.seat) || value.hand !== null && (!Array.isArray(value.hand) || !value.hand.every(isCard)))
    ) {
        throw new TypeError('Invalid Crazy Eights view');
    }
    if (value.table !== null) {
        const table = requireRecord(value.table, 'Discard');
        if (
            !hasExactKeys(table, ['stock', 'counts', 'scores', 'turn', 'top', 'suit']) ||
            !Number.isSafeInteger(table.stock) || !isScore(table.counts) || !isSeat(table.turn) ||
            !isCard(table.top) || !isSuit(table.suit) || (table.scores !== null && !isScore(table.scores))
        ) {
            throw new TypeError('Invalid Crazy Eights table');
        }
    }
    return raw as EightsView;
}
