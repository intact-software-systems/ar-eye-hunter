import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

/** The client-state frames that name a connection generation: the snapshot and event its connect committed, and later ones. */
export function toClientStateFramesOfGeneration(
    frames: readonly ALMessage[],
    generationId: string
): readonly ALMessage[] {
    return frames.filter((frame) =>
        frame.route.topicId.startsWith('client-state.') && JSON.stringify(frame).includes(generationId)
    );
}
