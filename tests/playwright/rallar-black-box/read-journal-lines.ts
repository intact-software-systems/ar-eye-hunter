import { open } from 'node:fs/promises';
import { StringDecoder } from 'node:string_decoder';
import { setTimeout as wait } from 'node:timers/promises';

export async function* readJournalLines(path: string, signal: AbortSignal): AsyncGenerator<string> {
    const file = await open(path, 'r');
    const decoder = new StringDecoder('utf8');
    const chunk = Buffer.alloc(256 * 1024);
    let partial = '';
    try {
        while (!signal.aborted) {
            const { bytesRead } = await file.read(chunk);
            if (bytesRead === 0) {
                await wait(40);
                continue;
            }
            const rows = (partial + decoder.write(chunk.subarray(0, bytesRead))).split('\n');
            partial = rows.pop() ?? '';
            for (const row of rows) {
                yield row;
            }
        }
    }
    finally {
        await file.close();
    }
}
