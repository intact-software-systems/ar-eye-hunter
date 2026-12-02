import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    type ALOrderedTrackRateLimits
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';

import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestMessagesReceivedCommand,
    RallarBlackBoxTestWaitCommand
} from '../../rallar-black-box-test-contracts.ts';

import { CONNECT_READINESS_TIMEOUT_MS } from './alm-conformance-budgets.ts';
import type { AlmConformanceStepInput } from './alm-conformance-scenario-definition.ts';
import { toLimitsReconnectCommands } from './to-limits-reconnect-commands.ts';
import { toPauseCommand } from './to-pause-command.ts';

/**
 * A figure no lane cell's sends on one ordering key reach: the most is `buffered-track-drains`'s 66, at about 13 a
 * second. A cell whose subject is ordering under a burst reconnects its producer with it (ruling 6, 2026-12-02), so the
 * shipped figures refuse nothing it sends.
 */
export const UNREACHED_ORDERED_TRACK_RATE: ALOrderedTrackRateLimits = Object.freeze({
    sendsPerSecond: 1_000,
    burst: 1_000
});

/**
 * At the shipped figures a track's bucket refills one send in `1000 / sendsPerSecond` ms; the margin covers the
 * page's timer and clock granularity, so a send after this pause always finds a send's room in its track's bucket.
 */
export const ORDERED_TRACK_REFILL_MS = 1_000 / AL_ORDERED_TRACK_RATE_LIMITS.sendsPerSecond + 100;

/** The page closes and connects again at `UNREACHED_ORDERED_TRACK_RATE`; a session reads its figures once. */
export function toRaisedOrderedTrackRateCommands(step: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return toLimitsReconnectCommands(step, 'ordered-track-rate-raised', {
        almOrderedTrackRate: { ...UNREACHED_ORDERED_TRACK_RATE }
    });
}

/**
 * A page that waits while the producer reconnects at the raised figure opens its window before that reconnect, so it
 * also owns one RTC readiness budget, as `toReconnectedArrivalsCommand` does.
 */
export function toAfterRaisedOrderedTrackRateWait<
    TWait extends RallarBlackBoxTestMessagesReceivedCommand | RallarBlackBoxTestWaitCommand,
>(wait: TWait): TWait {
    const timeoutMs = (wait.timeoutMs ?? 0) + CONNECT_READINESS_TIMEOUT_MS;
    return 'windowMs' in wait && wait.windowMs !== undefined
        ? { ...wait, windowMs: wait.windowMs + CONNECT_READINESS_TIMEOUT_MS, timeoutMs }
        : { ...wait, timeoutMs };
}

/**
 * Holds the page until its track's bucket refilled one send at the shipped figures: a cell whose subject does not
 * depend on how fast its sends follow each other sends past the burst after this pause, and the figures refuse none.
 */
export function toOrderedTrackRefillPause(step: AlmConformanceStepInput, name: string): RallarBlackBoxTestWaitCommand {
    return toPauseCommand(step, `ordered-track-refill-${name}`, ORDERED_TRACK_REFILL_MS);
}
