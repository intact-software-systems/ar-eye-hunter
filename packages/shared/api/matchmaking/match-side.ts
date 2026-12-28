import { requireOneOf } from '../exact-object-decoding.ts';

export const MATCH_SIDES = ['a', 'b'] as const;
export type MatchSide = (typeof MATCH_SIDES)[number];

export function decodeMatchSide(value: unknown): MatchSide {
    return requireOneOf(value, MATCH_SIDES, 'Match side');
}
