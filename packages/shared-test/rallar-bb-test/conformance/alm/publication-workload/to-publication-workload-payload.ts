import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';

import type { RallarBlackBoxTestRecord } from '../../../rallar-black-box-test-contracts.ts';

import { computePublicationWorkloadFrameCount } from './compute-publication-workload-plan.ts';
import type { PublicationWorkloadParameters } from './validate-publication-workload-parameters.ts';

/** No other command of a run sends this type: a subscriber counts every message of it on its page's inbound log. */
export const PUBLICATION_WORKLOAD_FRAME_TYPE_ID = 'room.publication-workload.frame.v1';

/** The receipted messages an observed window sends beside its frames. No figure of a frame counts one. */
export const PUBLICATION_WORKLOAD_COMMAND_TYPE_ID = 'room.publication-workload.command.v1';

/**
 * The payload field that carries the instant of the send, which a receiver's sample age is read from: on the clock the
 * point states, the publisher's own or the API's.
 */
export const PUBLICATION_WORKLOAD_SENT_AT_FIELD = 'sentAtEpochMs';

/** A loop child resolves a string that is exactly one placeholder to a number, so each serialises as bare digits. */
const SEQUENCE_PLACEHOLDER = '{loop.iteration}';
const SENT_AT_PLACEHOLDER = '{loop.atEpochMs}';

/** An epoch in milliseconds has 13 digits from September 2001 to November 2286. */
const WIDEST_SENT_AT_EPOCH_MS = 9_999_999_999_999;

/** The serialised bytes of the payload with no filler, at the frame count as the widest sequence number. */
export function computePublicationWorkloadMinimumPayloadBytes(frameCount: number): number {
    return computeUtf8ByteLength(JSON.stringify(toPayloadFields(frameCount, WIDEST_SENT_AT_EPOCH_MS, '')));
}

/**
 * Defined for a point `validatePublicationWorkloadParameters` passes, and for the commands of a window
 * `validatePublicationWorkloadWindow` passes, their interval standing for the publish interval. The filler brings the last frame to
 * `payloadBytes`; an earlier frame is smaller by the digits its sequence number lacks.
 */
export function toPublicationWorkloadPayload(
    parameters: Pick<PublicationWorkloadParameters, 'windowMs' | 'publishIntervalMs' | 'payloadBytes'>
): RallarBlackBoxTestRecord {
    const frameCount = computePublicationWorkloadFrameCount(parameters);
    const fillerBytes = parameters.payloadBytes - computePublicationWorkloadMinimumPayloadBytes(frameCount);
    return toPayloadFields(SEQUENCE_PLACEHOLDER, SENT_AT_PLACEHOLDER, 'x'.repeat(fillerBytes));
}

function toPayloadFields(
    sequence: number | string,
    sentAtEpochMs: number | string,
    pad: string
): RallarBlackBoxTestRecord {
    return { seq: sequence, [PUBLICATION_WORKLOAD_SENT_AT_FIELD]: sentAtEpochMs, pad };
}
