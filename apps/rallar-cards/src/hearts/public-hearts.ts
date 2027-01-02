import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';
import { requireEpoch, requireExactKeys, requireOneOf, requireRecord } from '@shared/api/exact-object-decoding.ts';

import { isCard } from '../card-deck.ts';
import { seats, type Seat } from '../card-seats.ts';
import type { Play } from './hearts-rules.ts';
import type { HeartsMatch } from './replay-hearts-match.ts';

/** What people outside the room see of a match: no more than what lies open on the table. */
export interface PublicHearts extends ApiJsonObject {
    readonly phase: HeartsMatch['phase'];
    readonly handNumber: number;
    /** Null also while nobody has shown the 2 of clubs. */
    readonly turn: Seat | null;
    readonly trick: readonly PublicPlay[];
    readonly lastTrick: readonly PublicPlay[];
    readonly penalties: readonly number[];
    readonly scores: readonly number[];
    readonly winner: Seat | null;
}

interface PublicPlay extends Play, ApiJsonObject {}

const FIELDS = ['phase', 'handNumber', 'turn', 'trick', 'lastTrick', 'penalties', 'scores', 'winner'];
const PHASES = ['deal', 'pass', 'play', 'over'] as const;

/** Names every field that leaves the room. Who has passed is not among them. */
export function toPublicHearts({ phase, handNumber, table, scores, winner }: HeartsMatch): PublicHearts {
    return {
        phase,
        handNumber,
        turn: table.turn ?? null,
        trick: table.trick.map(toPublicPlay),
        lastTrick: table.lastTrick.map(toPublicPlay),
        penalties: seats.map((seat) => table.penalties[seat]),
        scores: seats.map((seat) => scores[seat]),
        winner
    };
}

/** Takes what `toPublicHearts` gives and throws for anything else. */
export function decodePublicHearts(view: ApiJsonObject): PublicHearts {
    requireExactKeys(view, FIELDS, 'Public Hearts');
    requireEpoch(view.handNumber, 'Hand number');
    return {
        phase: requireOneOf(view.phase, PHASES, 'Phase'),
        handNumber: view.handNumber,
        turn: decodeSeat(view.turn),
        trick: decodeTrick(view.trick),
        lastTrick: decodeTrick(view.lastTrick),
        penalties: decodePoints(view.penalties),
        scores: decodePoints(view.scores),
        winner: decodeSeat(view.winner)
    };
}

function toPublicPlay({ seat, card }: Play): PublicPlay {
    return { seat, card };
}

function decodeTrick(value: ApiJsonValue): readonly PublicPlay[] {
    const plays = requireList(value).map(decodePlay);
    if (new Set(plays.map(({ seat }) => seat)).size !== plays.length) {
        throw new TypeError('A seat plays one card to a trick');
    }
    return plays;
}

function decodePlay(value: ApiJsonValue): PublicPlay {
    const play = requireRecord(value, 'Play');
    requireExactKeys(play, ['seat', 'card'], 'Play');
    const seat = seats.find((seat) => seat === play.seat);
    if (seat === undefined || !isCard(play.card)) {
        throw new TypeError('A play has a seat and a card');
    }
    return { seat, card: play.card };
}

function decodeSeat(value: ApiJsonValue): Seat | null {
    const seat = seats.find((seat) => seat === value);
    if (seat === undefined && value !== null) {
        throw new TypeError('Seat is invalid');
    }
    return seat ?? null;
}

/** One number for each seat. */
function decodePoints(value: ApiJsonValue): readonly number[] {
    const points = requireList(value);
    if (points.length !== seats.length) {
        throw new TypeError('Every seat has points');
    }
    return points.map((point) => {
        requireEpoch(point, 'Points');
        return point;
    });
}

function requireList(value: ApiJsonValue): readonly ApiJsonValue[] {
    if (!Array.isArray(value)) {
        throw new TypeError('Expected a list');
    }
    return value;
}
