import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import { isFleetFormationCandidate } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-fleet-formation-diagnostic.ts';
import { selectFleetCommandEvent } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-fleet-recipe.ts';
import {
    decodeReceipt,
    isJsonObject
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';
import { mixedRtcRoomScope } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';

import { streamMixedRtcRows } from './read-mixed-rtc-rows.ts';

export async function readFleetEvents(
    response: Response,
    runId: string,
    additionalEventTopics: readonly string[] = []
): Promise<JsonValue[]> {
    const events: JsonValue[] = [];
    const roomRef = { ...mixedRtcRoomScope, groupId: runId };
    for await (const row of streamMixedRtcRows(response, 'events')) {
        const event = row.value;
        if (!isJsonObject(event)) {
            continue;
        }
        const command = selectFleetCommandEvent(row, event, runId);
        if (command) {
            events.push(command);
        }
        else if (
            isFleetFormationCandidate(event, roomRef) || decodeReceipt(runId, event) !== undefined ||
            (event.kind === 'event' && typeof event.topic === 'string' && additionalEventTopics.includes(event.topic))
        ) {
            events.push(row);
        }
    }
    return events;
}
