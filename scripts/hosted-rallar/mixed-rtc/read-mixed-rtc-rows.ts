import type {
    JsonComparisonObject,
    JsonValue
} from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import { isJsonObject } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';

export class MissingRecordedRows extends Error {}

export async function readMixedRtcRows(
    response: Response,
    source: 'results' | 'events' | 'samples'
): Promise<JsonComparisonObject[]> {
    const rows: JsonComparisonObject[] = [];
    for await (const row of streamMixedRtcRows(response, source)) {
        rows.push(row);
    }
    return rows;
}

export async function* streamMixedRtcRows(
    response: Response,
    source: 'results' | 'events' | 'samples'
): AsyncGenerator<JsonComparisonObject> {
    if (!response.ok || !response.body) {
        await response.body?.cancel().catch(() => undefined);
        throw new MissingRecordedRows('Missing recorded ' + source);
    }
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
                    throw new Error('Invalid recorded ' + source);
                }
                yield row;
            }
            if (done) {
                return;
            }
        }
    }
    finally {
        await reader.cancel();
    }
}
