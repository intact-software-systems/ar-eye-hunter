import type { WindowSpan } from './wire-meter.ts';

/** One stretch of holding one key. */
export interface WalkLeg extends WindowSpan {
    /** How far the player moved the way the key points, and below 0 for the other way. */
    readonly distanceAlongKey: number;
}

/** A player at a wall still shifted by up to 0.2. */
const MINIMUM_LEG_DISTANCE = 1;

/**
 * How much of the window the player spent on legs that moved them as their key said. One whose one key does nothing gets
 * at most about half: they coast the wrong way through every second leg.
 */
export function computeWalkedShare(legs: readonly WalkLeg[], window: WindowSpan): number {
    const walkedMs = legs
        .filter(({ distanceAlongKey }) => distanceAlongKey >= MINIMUM_LEG_DISTANCE)
        .map(({ fromMs, toMs }) => Math.min(toMs, window.toMs) - Math.max(fromMs, window.fromMs))
        .reduce((total, insideMs) => total + Math.max(insideMs, 0), 0);
    return walkedMs / (window.toMs - window.fromMs);
}
