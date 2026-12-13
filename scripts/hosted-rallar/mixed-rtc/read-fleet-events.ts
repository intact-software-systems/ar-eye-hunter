import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import { isJsonObject } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';

export async function readFleetEvents(response: Response): Promise<JsonValue[]> {
    if (!response.ok || !response.body) {
        throw new Error('Missing recorded events');
    }
    const events: JsonValue[] = [];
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
                if (
                    event.kind === 'message' ||
                    (event.kind === 'result' && event.topic === 'rallar.bb.command.result' &&
                        (row.commandId === 'rtc-absence-connect' || row.commandId === 'rtc-absence-send-control'))
                ) {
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
