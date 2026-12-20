import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    type ALOrderedTrackRateLimits
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';

import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRtcConnectCommand,
    RallarBlackBoxTestWaitCommand
} from '../../rallar-black-box-test-contracts.ts';

import type {
    AlmConformanceOrderedTrackRate,
    AlmConformanceOrderedTrackRateFigure,
    AlmConformanceStepInput
} from './alm-conformance-scenario-definition.ts';
import { toCommandId } from './alm-conformance-step-identities.ts';
import { toPauseCommand } from './to-pause-command.ts';

/**
 * A figure no lane cell's sends on one ordering key reach: the most is `buffered-track-drains`'s 66, at about 13 a
 * second. A cell whose subject is ordering under a burst connects its producers at it (ruling 6, 2026-12-02), so the
 * rate refuses nothing it sends. Its room tracks stay at the shipped bound, which no cell's few keys come near.
 */
export const UNREACHED_ORDERED_TRACK_RATE: ALOrderedTrackRateLimits = Object.freeze({
    sendsPerSecond: 1_000,
    burst: 1_000,
    roomTracks: AL_ORDERED_TRACK_RATE_LIMITS.roomTracks
});

/** A cell whose sender alone sends past the shipped ordered track rate on one key, by design. */
export const RAISED_SENDER_ORDERED_TRACK_RATE: AlmConformanceOrderedTrackRate = {
    figure: 'raised',
    roles: ['sender']
};

/**
 * At the shipped figures a track's bucket refills one send in `1000 / sendsPerSecond` ms; the margin covers the
 * page's timer and clock granularity, so a send after this pause always finds a send's room in its track's bucket.
 */
export const ORDERED_TRACK_REFILL_MS = 1_000 / AL_ORDERED_TRACK_RATE_LIMITS.sendsPerSecond + 100;

/** The prologue's close names its budget, so the cell's `connected` barrier counts it among the other roles' prologues. */
export const ORDERED_TRACK_RATE_CLOSE_TIMEOUT_MS = 10_000;

/**
 * The prologue's connect at `figure`: the page closes first, so its next session reads the figure whatever an earlier
 * cell left it at; `raised` names `UNREACHED_ORDERED_TRACK_RATE`, `shipped` names no figure. A close on a page that holds
 * no session closes nothing. Undefined, the connect alone.
 */
export function toOrderedTrackRateConnectCommands(
    step: AlmConformanceStepInput,
    connect: RallarBlackBoxTestRtcConnectCommand,
    figure: AlmConformanceOrderedTrackRateFigure | undefined
): readonly RallarBlackBoxTestCommand[] {
    if (figure === undefined) {
        return [connect];
    }
    return [
        {
            kind: 'close',
            commandId: toCommandId(step, 'close-before-ordered-track-rate'),
            timeoutMs: ORDERED_TRACK_RATE_CLOSE_TIMEOUT_MS
        },
        figure === 'raised'
            ? { ...connect, rallar: { ...connect.rallar, almOrderedTrackRate: { ...UNREACHED_ORDERED_TRACK_RATE } } }
            : connect
    ];
}

/**
 * Holds the page until its track's bucket refilled one send at the shipped figures: a cell whose subject does not
 * depend on how fast its sends follow each other sends past the burst after this pause, and the figures refuse none.
 */
export function toOrderedTrackRefillPause(step: AlmConformanceStepInput, name: string): RallarBlackBoxTestWaitCommand {
    return toPauseCommand(step, `ordered-track-refill-${name}`, ORDERED_TRACK_REFILL_MS);
}
