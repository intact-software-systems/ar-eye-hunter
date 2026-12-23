import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

/**
 * The client-state frames whose text carries one of the markers. A connection generation marks the snapshots stored
 * since its connect, which list it as the session's active connection, and the event of that connect; an event of a
 * later write does not carry it, and is found only by a marker of what was written.
 */
export function resolveClientStateFramesNaming(
    frames: readonly ALMessage[],
    markers: readonly string[]
): readonly ALMessage[] {
    return frames.filter((frame) => {
        if (!frame.route.topicId.startsWith('client-state.')) {
            return false;
        }
        const text = JSON.stringify(frame);
        return markers.some((marker) => text.includes(marker));
    });
}
