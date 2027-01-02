import { computeReceivedPerMessage } from './compute-received-per-message.ts';
import type { WireDirectionFigures, WireFigures } from './compute-wire-figures.ts';
import { isCountWhole, type WireBudgetReading } from './wire-budget-reading.ts';
import type { MessageBudgetUnit } from './wire-budgets.ts';

/**
 * An edge of the window took up to 1.9% off in the recorded windows. The smallest steady traffic beside a Town match's
 * frames, the director's heartbeats, is over 4%, so a proxy that misses it is caught.
 */
const MINIMUM_COUNTED_SHARE = 0.97;

/** What one member received over its WebSocket for each message of a topic. Undefined for a window without the member. */
export function computeMessageBudgetReading(
    { role, topicId }: MessageBudgetUnit,
    window: WireFigures
): WireBudgetReading | undefined {
    const member = window.members.find((candidate) => candidate.role === role);
    if (member === undefined) {
        return undefined;
    }
    const { captured, connectionByteLength } = member.directions.received;
    const seconds = window.windowMs / 1000;
    const { messageCount, bytesPerMessage } = computeReceivedPerMessage([member], topicId);
    const unitsPerSecond = messageCount / seconds;
    return {
        figures: {
            compression: window.compression,
            unitsPerSecond,
            wireBytesPerUnit: bytesPerMessage?.connection,
            plainBytesPerUnit: bytesPerMessage?.captured,
            wireBytesPerSecond: connectionByteLength / seconds,
            deflatedBytesPerUnit: bytesPerMessage?.alone,
            otherDeflatedBytesPerSecond: (captured.deflated - messageCount * (bytesPerMessage?.alone ?? 0)) / seconds
        },
        unitsPerSecondByMember: [unitsPerSecond],
        refusal: computeRefusal(captured, connectionByteLength),
        refusalToPass: undefined
    };
}

function computeRefusal(captured: WireDirectionFigures['captured'], connectionByteLength: number): string | undefined {
    if (!(captured.plain > 0)) {
        return `the browser recorded ${captured.plain} B of frames before compression`;
    }
    return isCountWhole(connectionByteLength, captured.deflated, MINIMUM_COUNTED_SHARE)
        ? undefined
        : `the connection counted ${connectionByteLength} B and its frames compress to ${captured.deflated} B`;
}
