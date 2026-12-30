import { computeSum } from './compute-sum.ts';
import type { WireDirectionFigures, WireMemberFigures } from './compute-wire-figures.ts';

export interface ReceivedBytesPerMessage {
    /** Before compression, as sent. */
    readonly captured: number;
    /** On the wire. */
    readonly connection: number;
    /** Before compression, with the platform's levels as values. */
    readonly platformUnnested: number;
    /** Compressed, the messages of the topic alone (Derived). */
    readonly alone: number;
}

export interface ReceivedPerMessage {
    readonly messageCount: number;
    /** Undefined when no message of the topic was received. */
    readonly bytesPerMessage: ReceivedBytesPerMessage | undefined;
}

/** Everything the members received over their WebSockets, divided by the messages of one topic they received. */
export function computeReceivedPerMessage(
    members: readonly WireMemberFigures[],
    topicId: string
): ReceivedPerMessage {
    const received = members.map(({ directions }) => directions.received);
    const messages = received.flatMap((figures) => figures.messages).filter((message) => message.topicId === topicId);
    const messageCount = computeSum(messages.map(({ count }) => count));
    const toBytesPerMessage = (toBytes: (figures: WireDirectionFigures) => number) =>
        computeSum(received.map(toBytes)) / messageCount;
    return {
        messageCount,
        bytesPerMessage: messageCount === 0 ? undefined : {
            captured: toBytesPerMessage(({ captured }) => captured.plain),
            connection: toBytesPerMessage(({ connectionByteLength }) => connectionByteLength),
            platformUnnested: toBytesPerMessage(({ platformUnnested }) => platformUnnested.plain),
            alone: computeSum(messages.map(({ deflatedByteLength }) => deflatedByteLength)) / messageCount
        }
    };
}
