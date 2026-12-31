import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { validateALMessageResourceLimits } from '@shared/al-contracts/al-message-resource-limits.ts';
import type { RallarCrdtCatchUpResponseEnvelope } from '@shared/crdt/mod.ts';

import { toRallarCrdtUpdatePage } from '../persistence/to-rallar-crdt-update-page.ts';

export interface ComputeRallarCrdtCatchUpMessageInput {
    /** Everything the log holds for the request, whatever its size. */
    readonly response: RallarCrdtCatchUpResponseEnvelope;
    readonly toMessage: (response: RallarCrdtCatchUpResponseEnvelope) => ALMessage;
}

/**
 * The catch-up answer as one message for the page that asked: with the most updates that fit the message limits, and
 * `hasMore` for the rest, which the page asks for next. A snapshot goes along only where the first update fits beside
 * it, since a page asks on only while updates move its position. The log keeps every update, so a page that gets no
 * snapshot misses only what a supplied one holds beyond them. At least one update is always
 * sent, even over the limits; the caller logs that.
 */
export function computeRallarCrdtCatchUpMessage(
    { response, toMessage }: ComputeRallarCrdtCatchUpMessageInput
): ALMessage {
    const isSnapshotFitting = isWithinMessageLimits(toMessage(toShortenedResponse(response, 1)));
    const answered = isSnapshotFitting ? response : { ...response, snapshot: undefined };
    let largest = toMessage(toShortenedResponse(answered, 1));
    for (let count = 2; count <= response.page.records.length; count += 1) {
        const longer = toMessage(toShortenedResponse(answered, count));
        if (!isWithinMessageLimits(longer)) {
            break;
        }
        largest = longer;
    }
    return largest;
}

function isWithinMessageLimits(message: ALMessage): boolean {
    return validateALMessageResourceLimits(message).length === 0;
}

function toShortenedResponse(
    response: RallarCrdtCatchUpResponseEnvelope,
    count: number
): RallarCrdtCatchUpResponseEnvelope {
    const { document, records, hasMore } = response.page;
    return {
        ...response,
        page: toRallarCrdtUpdatePage({
            document,
            records: records.slice(0, count),
            hasMore: hasMore || count < records.length
        })
    };
}
