import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import { isFleetFormationCandidate } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-fleet-formation-diagnostic.ts';
import { selectFleetCommandEvent } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-fleet-recipe.ts';
import {
    decodeReceipt,
    isJsonObject
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';
import { mixedRtcRoomScope } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';
import { isFleetBarrierEvent } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/timing/compute-receiver-histories.ts';
import { isRoomEntryEvent } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/room-entries/compute-room-entries.ts';

import { streamMixedRtcRows } from './read-mixed-rtc-rows.ts';

export async function readFleetEvents(
    response: Response,
    runId: string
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
            isFleetBarrierEvent(event) || isRoomEntryEvent(event)
        ) {
            events.push(row);
        }
    }
    return events;
}
