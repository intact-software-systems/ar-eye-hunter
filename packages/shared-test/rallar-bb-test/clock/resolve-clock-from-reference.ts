import { Either } from '@shared/resilience/Either.ts';

import type { RallarBlackBoxTestCommandOutcome, RallarBlackBoxTestState } from '../rallar-black-box-test-contracts.ts';

import type { RallarBlackBoxClockReading } from './compute-rallar-black-box-clock-offset.ts';
import { decodeRallarBlackBoxClockReading } from './decode-rallar-black-box-clock-reading.ts';

/**
 * The reading the successful `clock.offset` of that id returned. The left is the outcome of the command that names it:
 * with no measured clock it would stamp or age on the agent's own, which no reader could tell from the API's.
 */
export function resolveClockFromReference(
    commandId: string,
    resultCache: RallarBlackBoxTestState['resultCache']
): Either<RallarBlackBoxTestCommandOutcome, RallarBlackBoxClockReading> {
    const result = resultCache[commandId];
    const reading = result?.ok === true ? decodeRallarBlackBoxClockReading(result.value) : undefined;
    return reading === undefined
        ? Either.ofLeft({
            status: 'failed',
            error: {
                code: 'RALLAR_BLACK_BOX_CLOCK_REFERENCE_UNRESOLVED',
                message: `clockFrom names ${commandId}, and no earlier clock.offset of that id returned an offset.`
            },
            nextStatus: 'failed'
        })
        : Either.ofRight(reading);
}
