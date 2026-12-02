import type { TransportFaultLoss } from '@shared/transport-faults/seeded-transport-fault-action.ts';
import { SeededTransportFaultDraws } from '@shared/transport-faults/seeded-transport-fault-draws.ts';

import type { PublicationWorkloadParameters } from './validate-publication-workload-parameters.ts';

/** Names this count's own sequence only: a sequence depends on its seed alone, never on its fault id. */
const DRAWS_FAULT_ID = 'publication-workload-seeded-drop-count';

/**
 * One publisher's frames, of its first `frameCount`, that no subscriber is to get. Only over `ws` is a dropped frame
 * lost: the socket never writes it, and nothing sends it again. Over the RTC carriers a dropped send is a refusal, and the
 * publisher's page submits the frame to that next hop again, so every frame is expected, later.
 */
export function computePublicationWorkloadLostFrameCount(
    parameters: Pick<PublicationWorkloadParameters, 'carrier' | 'loss'>,
    frameCount: number
): number {
    return computePublicationWorkloadLostSequenceNumbers(parameters, frameCount).length;
}

/** The sequence numbers of those frames, in order: a frame's number is its place among the publisher's sends. */
export function computePublicationWorkloadLostSequenceNumbers(
    parameters: Pick<PublicationWorkloadParameters, 'carrier' | 'loss'>,
    frameCount: number
): readonly number[] {
    const { carrier, loss } = parameters;
    return carrier === 'ws' && loss.kind === 'seeded'
        ? computePublicationWorkloadSeededDropSequenceNumbers(loss, frameCount)
        : [];
}

/**
 * The draws below the ratio among the seed's first `drawCount`, read from the platform's own draws: a fault on `ws`
 * draws once for each frame its socket writes, in order, so these are the frames it drops.
 */
export function computePublicationWorkloadSeededDropCount(loss: TransportFaultLoss, drawCount: number): number {
    return computePublicationWorkloadSeededDropSequenceNumbers(loss, drawCount).length;
}

/** The places, counted from 1, of those draws among the first `drawCount`. */
function computePublicationWorkloadSeededDropSequenceNumbers(
    loss: TransportFaultLoss,
    drawCount: number
): readonly number[] {
    const action = { loss };
    const draws = new SeededTransportFaultDraws();
    draws.rearm(DRAWS_FAULT_ID, action);
    return Array.from({ length: drawCount }, (_, index) => ({
        seq: index + 1,
        effect: draws.decideFrame(DRAWS_FAULT_ID, action)
    })).flatMap(({ seq, effect }) => effect.kind === 'drop' ? [seq] : []);
}
