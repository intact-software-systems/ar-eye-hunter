import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import { isFleetFormationCandidate } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-fleet-formation-diagnostic.ts';
import { selectFleetCommandEvent } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-fleet-recipe.ts';
import {
    decodeReceipt,
    isJsonObject
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';
import { mixedRtcRoomScope } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';

export async function readFleetEvents(response: Response, runId: string): Promise<JsonValue[]> {
    if (!response.ok || !response.body) {
        throw new Error('Missing recorded events');
    }
    const events: JsonValue[] = [];
    const roomRef = { ...mixedRtcRoomScope, groupId: runId };
    const reader = response.body.pipeThrough(new TextDecoderStream('utf-8', { fatal: true })).getReader();
    let partial = '';
    try {
        while (true) {
            const { done, value } = await reader.read();
            const lines = (partial + (value ?? '')).split('\n');
            partial = done ? '' : lines.pop() ?? '';
            for (const line of lines) {
                if (!line.trim()) {
                    continue;
                }
                const row: JsonValue = JSON.parse(line);
                if (!isJsonObject(row)) {
                    throw new Error('Invalid recorded event');
                }
                const event = row.value;
                if (!isJsonObject(event)) {
                    continue;
                }
                const command = selectFleetCommandEvent(row, event, runId);
                if (command) {
                    events.push(command);
                }
                else if (isFleetFormationCandidate(event, roomRef) || decodeReceipt(runId, event) !== undefined) {
                    events.push(row);
                }
            }
            if (done) {
                return events;
            }
        }
    }
    finally {
        await reader.cancel();
    }
}
