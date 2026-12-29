import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys, requireRecord } from '@shared/api/exact-object-decoding.ts';

import type { HeartsTable, PrivateHand } from './hearts-hand.ts';
import {
    ranks,
    seats,
    suits,
    type Card,
    type Play,
    type Seat
} from './hearts-rules.ts';

export const scope = { applicationId: 'rallar-cards', workspaceId: 'default' };
export const seatNames = ['South', 'West', 'North', 'East'] as const;

export interface PublicHeartsView {
    readonly trick: readonly Play[];
    readonly penalties: readonly number[];
    readonly scores: readonly number[];
}

export interface HeartsView {
    readonly interrupted: boolean;
    readonly online: number;
    readonly canDeal: boolean;
    readonly event: boolean;
    readonly seat: Seat | null;
    readonly match: string;
    readonly number: number;
    readonly table: HeartsTable | null;
    readonly hand: PrivateHand | null;
    readonly scores: readonly number[];
    readonly winner: Seat | null;
    readonly ready: number;
    readonly voted: boolean;
}

export function isPublicHeartsView(value: unknown): value is PublicHeartsView {
    return isApiJsonObject(value) && hasExactKeys(value, ['trick', 'penalties', 'scores']) &&
        isScore(value.penalties) && isScore(value.scores) &&
        Array.isArray(value.trick) && value.trick.length <= seats.length &&
        value.trick.every((play) =>
            isApiJsonObject(play) && hasExactKeys(play, ['seat', 'card']) && isSeat(play.seat) && isCard(play.card)
        );
}

export function isCard(value: unknown): value is Card {
    return typeof value === 'string' && suits.some((suit) => value[0] === suit) &&
        ranks.some((rank) => value.slice(1) === rank);
}

export function isSeat(value: unknown): value is Seat {
    return typeof value === 'number' && seats.some((seat) => seat === value);
}

export function isScore(value: unknown): value is readonly number[] {
    return Array.isArray(value) && value.length === 4 && value.every((n) => Number.isSafeInteger(n) && n >= 0);
}

export function decodeHeartsView(raw: unknown): HeartsView {
    const value = requireRecord(raw, 'Hearts view');
    if (
        !hasExactKeys(value, [
            'interrupted',
            'online',
            'canDeal',
            'event',
            'seat',
            'match',
            'number',
            'table',
            'hand',
            'scores',
            'winner',
            'ready',
            'voted'
        ]) ||
        typeof value.interrupted !== 'boolean' || !Number.isInteger(value.online) || typeof value.event !== 'boolean' ||
        typeof value.canDeal !== 'boolean' ||
        (value.seat !== null && !isSeat(value.seat)) ||
        typeof value.match !== 'string' || !Number.isSafeInteger(value.number) || !isScore(value.scores) ||
        (value.winner !== null && !isSeat(value.winner)) || !Number.isInteger(value.ready) ||
        typeof value.voted !== 'boolean'
    ) {
        throw new TypeError('Invalid game');
    }
    if (value.hand !== null) {
        const hand = requireRecord(value.hand, 'Hand');
        if (
            value.seat === null || !Array.isArray(hand.cards) || !hand.cards.every(isCard) ||
            !Array.isArray(hand.pass) || !hand.pass.every(isCard)
        ) {
            throw new TypeError('Invalid hand');
        }
    }
    if (value.table !== null) {
        const table = requireRecord(value.table, 'Hearts table');
        if (
            (table.turn !== undefined && !isSeat(table.turn)) || !isScore(table.penalties) ||
            typeof table.heartsBroken !== 'boolean' ||
            !Number.isInteger(table.tricksPlayed) ||
            !['left', 'right', 'across', 'hold'].includes(String(table.direction)) ||
            ![table.trick, table.lastTrick].every((trick) =>
                Array.isArray(trick) && trick.every((play) => play && isSeat(play.seat) && isCard(play.card))
            )
        ) {
            throw new TypeError('Invalid trick');
        }
    }
    return raw as HeartsView;
}
