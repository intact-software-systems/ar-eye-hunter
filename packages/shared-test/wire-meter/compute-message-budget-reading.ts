import { computeReceivedPerMessage } from './compute-received-per-message.ts';
import type { WireFigures } from './compute-wire-figures.ts';
import { isCountWhole, type WireBudgetReading } from './wire-budget-reading.ts';
import type { MessageBudgetUnit } from './wire-budgets.ts';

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
    return {
        figures: {
            compression: window.compression,
            unitsPerSecond: messageCount / seconds,
            wireBytesPerUnit: bytesPerMessage?.connection,
            plainBytesPerUnit: bytesPerMessage?.captured,
            wireBytesPerSecond: connectionByteLength / seconds,
            deflatedBytesPerUnit: bytesPerMessage?.alone,
            otherDeflatedBytesPerSecond: (captured.deflated - messageCount * (bytesPerMessage?.alone ?? 0)) / seconds
        },
        refusal: isCountWhole(connectionByteLength, captured.deflated)
            ? undefined
            : `the connection counted ${connectionByteLength} B and its frames compress to ${captured.deflated} B`,
        refusalToPass: undefined
    };
}
