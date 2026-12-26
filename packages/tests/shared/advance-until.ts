import { vi } from 'vitest';

import { settlePendingWebCrypto } from './pending-web-crypto.ts';

/** The real `setTimeout`, read before a suite installs its fake timers. */
const REAL_SET_TIMEOUT = globalThis.setTimeout;

/** One drain cycle per event-loop turn: enough for every hop's lock grants under a loaded runner. */
const DRAIN_MAX_CYCLES = 200;

/**
 * A clock step `advanceSettlingWebCrypto` waits for WebCrypto after: far shorter than any wait a receipt or a gap arms,
 * so an operation started inside a long advance arms its timers before they are passed.
 */
const WEB_CRYPTO_STEP_MS = 250;

/** The most settlements one step waits for before the operations they start count as never ending. */
const SETTLE_MAX_ROUNDS = 100;

/** The most turns of one drain that WebCrypto takes off its budget: more than the operations of any fixture's room. */
const DRAIN_MAX_SETTLEMENTS = 1_000;

/**
 * Runs the due fake timers without moving the clock, yields one real event-loop turn, which a Web Locks grant needs,
 * and waits for every WebCrypto operation then pending. True when one was: what awaited it has yet to run.
 */
export async function runEventLoopTurn(): Promise<boolean> {
    await vi.advanceTimersByTimeAsync(0);
    await new Promise<void>((resolve) => REAL_SET_TIMEOUT(resolve, 0));
    return await settlePendingWebCrypto();
}

/**
 * Runs event-loop turns until `condition` holds or the cycle budget runs out. A turn that waited for WebCrypto is no
 * cycle of the budget, up to `DRAIN_MAX_SETTLEMENTS` of them. It never throws: the caller's assertion states what did not
 * happen.
 */
export async function drainUntil(condition: () => boolean | Promise<boolean>, maxCycles = DRAIN_MAX_CYCLES): Promise<void> {
    let cycles = 0;
    let settlements = 0;
    while (cycles < maxCycles && !(await condition())) {
        if (await runEventLoopTurn() && settlements < DRAIN_MAX_SETTLEMENTS) {
            settlements += 1;
        }
        else {
            cycles += 1;
        }
    }
}

/**
 * Moves fake time on in `stepMs` steps until `condition` holds, draining real event-loop turns after each step, so work
 * that waits on real asynchronous APIs (WebCrypto signs and verifies) completes as fake time passes. It never throws:
 * the caller's assertion states what did not happen.
 */
export async function advanceUntil(
    condition: () => boolean | Promise<boolean>,
    stepMs = 100,
    maxSteps = 20
): Promise<void> {
    for (let step = 0; step < maxSteps && !(await condition()); step++) {
        await vi.advanceTimersByTimeAsync(stepMs);
        await drainUntil(condition, 20);
    }
}

/**
 * Moves the fake clock on by `milliseconds` in steps of at most `WEB_CRYPTO_STEP_MS`, and after each step waits for
 * every pending WebCrypto operation, running the timers each settlement left due. One long advance would pass the times
 * that work awaiting a late operation would have armed. An advance of 0 is one step: it runs the timers due now and
 * waits for the operations they start.
 */
export async function advanceSettlingWebCrypto(milliseconds: number): Promise<void> {
    if (milliseconds < 0) {
        throw new Error(`An advance cannot go back: milliseconds ${milliseconds}`);
    }
    let advanced = 0;
    do {
        const step = Math.min(WEB_CRYPTO_STEP_MS, milliseconds - advanced);
        await vi.advanceTimersByTimeAsync(step);
        await settleWebCryptoAndDueTimers();
        advanced += step;
    }
    while (advanced < milliseconds);
}

async function settleWebCryptoAndDueTimers(): Promise<void> {
    for (let round = 0; await settlePendingWebCrypto(); round += 1) {
        if (round === SETTLE_MAX_ROUNDS) {
            throw new Error(`WebCrypto operations were still pending after ${SETTLE_MAX_ROUNDS} settlements at ${new Date().toISOString()}`);
        }
        await vi.advanceTimersByTimeAsync(0);
    }
}

/**
 * Waits `milliseconds` of real time whatever fake timers a suite installed, as work outside the event loop (a WebCrypto
 * sign on a loaded machine) does.
 */
export async function waitRealTime(milliseconds: number): Promise<void> {
    await new Promise<void>((resolve) => REAL_SET_TIMEOUT(resolve, milliseconds));
}
