import { requireEpoch, requireExactKeys, requireOneOf, requireRecord } from '@shared/api/exact-object-decoding.ts';

export const sketchScope = { applicationId: 'rallar-party-sketch', workspaceId: 'default' };
export const sketchCapacity = 2;
export const side = 12;
export const roundLength = 120000;
export const guesses = 3;

export interface SketchRound {
    readonly opens: number;
    readonly closes: number;
    readonly pixels: string | null;
    readonly attempts: number;
    readonly outcome: 'open' | 'solved' | 'missed' | 'timeout';
}

export interface SketchView {
    readonly role: 'artist' | 'guesser' | 'watcher' | 'waiting';
    readonly ready: boolean;
    readonly prompt: string | null;
    readonly round: SketchRound | null;
}

export function canReadPrompt(role: SketchView['role'], round: SketchRound): boolean {
    return role === 'artist' || role === 'guesser' && round.outcome !== 'open';
}

export function isDrawing(value: unknown): value is string {
    return typeof value === 'string' && value.length === side * side && /^[01]+$/.test(value) && value.includes('1');
}

export function isGuess(value: unknown): value is string {
    return typeof value === 'string' && /^[a-z]{1,24}$/.test(value);
}

export function decodeSketchRound(value: unknown): SketchRound {
    const row = requireRecord(value, 'Sketch round');
    requireExactKeys(row, ['opens', 'closes', 'pixels', 'attempts', 'outcome'], 'Sketch round');
    const { opens, closes, pixels, attempts } = row;
    const outcome = requireOneOf(row.outcome, ['open', 'solved', 'missed', 'timeout'], 'Outcome');
    requireEpoch(opens, 'Start');
    requireEpoch(closes, 'End');
    requireEpoch(attempts, 'Attempts');
    if (
        closes !== opens + roundLength || pixels !== null && !isDrawing(pixels) ||
        attempts > guesses || !pixels && attempts !== 0 ||
        outcome === 'solved' && attempts === 0 || outcome === 'missed' && attempts !== guesses ||
        attempts === guesses && (outcome === 'open' || outcome === 'timeout')
    ) {
        throw new TypeError('Invalid Sketch round');
    }
    return { opens, closes, pixels, attempts, outcome };
}

export function decodeSketchView(value: unknown): SketchView {
    const row = requireRecord(value, 'Sketch view');
    requireExactKeys(row, ['role', 'ready', 'prompt', 'round'], 'Sketch view');
    const { ready, prompt } = row;
    const role = requireOneOf(row.role, ['artist', 'guesser', 'watcher', 'waiting'], 'Seat');
    const round = row.round === null ? null : decodeSketchRound(row.round);
    const reveal = round && canReadPrompt(role, round);
    if (
        typeof ready !== 'boolean' || ready && (role !== 'artist' || round) || role === 'waiting' && round ||
        (reveal ? !isGuess(prompt) : prompt !== null)
    ) {
        throw new TypeError('Invalid Sketch view');
    }
    return { role, ready, prompt: typeof prompt === 'string' ? prompt : null, round };
}
