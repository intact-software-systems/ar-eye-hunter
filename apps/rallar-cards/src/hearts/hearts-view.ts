import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';

import { isCard } from '../card-deck.ts';
import {
    isScore,
    isSeat,
    seats,
    type Seat
} from '../card-seats.ts';
import type { HeartsTable, PrivateHand } from './hearts-hand.ts';
import type { Play } from './hearts-rules.ts';

export const scope = { applicationId: 'rallar-cards', workspaceId: 'default' };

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
