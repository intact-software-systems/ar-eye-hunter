import { requireExactOptionalKeys, requireRecord } from '../exact-object-decoding.ts';

import { decodeEventMatchFormat, type EventMatchFormat } from './event-match.ts';

export interface MatchmakingPolicy {
    readonly eventFormats?: readonly EventMatchFormat[];
    readonly players: number;
    /** Only applications offering whole-party opponents list their eligible roster sizes. */
    readonly opposingPartySizes?: readonly number[];
    readonly searchTimeoutMs: number;
    readonly confirmationTimeoutMs: number;
    readonly maxSearching: number;
}

export function decodeMatchmakingPolicy(value: unknown): MatchmakingPolicy {
    const policy = requireRecord(value, 'Matchmaking policy');
    requireExactOptionalKeys({
        value: policy,
        required: ['players', 'searchTimeoutMs', 'confirmationTimeoutMs', 'maxSearching'],
        optional: ['opposingPartySizes', 'eventFormats'],
        label: 'Matchmaking policy'
    });
    const players = decodeBoundedInteger(policy.players, [2, 16], 'Matchmaking players');
    return {
        players,
        ...('eventFormats' in policy ? { eventFormats: decodeFormats(policy.eventFormats) } : {}),
        ...('opposingPartySizes' in policy
            ? { opposingPartySizes: decodeSizes(policy.opposingPartySizes, players) }
            : {}),
        searchTimeoutMs: decodeBoundedInteger(policy.searchTimeoutMs, [1000, 600_000], 'Search timeout'),
        confirmationTimeoutMs: decodeBoundedInteger(
            policy.confirmationTimeoutMs,
            [1000, 120_000],
            'Confirmation timeout'
        ),
        maxSearching: decodeBoundedInteger(policy.maxSearching, [16, 1024], 'Search capacity')
    };
}

function decodeFormats(value: unknown): EventMatchFormat[] {
    if (!Array.isArray(value) || !value.length || value.length > 32) {
        throw new TypeError('Expected between one and 32 opposing event formats');
    }
    const formats = Array.from(value, decodeEventMatchFormat);
    if (new Set(formats.map((format) => format.activity)).size !== formats.length) {
        throw new TypeError('Each event activity requires a distinct identifier');
    }
    return formats;
}

function decodeSizes(value: unknown, players: number): number[] {
    if (!Array.isArray(value) || value.length === 0 || value.length > 7) {
        throw new TypeError('Expected a nonempty list of opposing party sizes');
    }
    const sizes = Array.from(value, decodeOpposingPartySize);
    if (new Set(sizes).size !== sizes.length || sizes.some((size) => size > players)) {
        throw new TypeError('Opposing party sizes must be distinct and fit the application party capacity');
    }
    return sizes;
}

export function decodeOpposingPartySize(value: unknown): number {
    return decodeBoundedInteger(value, [2, 8], 'Opposing party size');
}

function decodeBoundedInteger(value: unknown, range: readonly [number, number], label: string): number {
    const [minimum, maximum] = range;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
        throw new TypeError(`${label} must be an integer from ${minimum} to ${maximum}`);
    }
    return value;
}
