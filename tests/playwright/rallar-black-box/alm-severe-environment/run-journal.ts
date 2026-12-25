import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';

import { toArtifactRunDirectory } from '../../../../apps/rallar-black-box-control-server/src/control-artifact-storage.ts';

export interface RunJournalInput {
    /** The control server's storage directory. */
    readonly recorderDirectory: string;
    readonly runId: string;
}

/**
 * The control server's `events.jsonl` of one run, read while it grows: each read answers the rows appended since the
 * one before. The run's snapshot over HTTP holds every event of every page, which is too much to ask for during a
 * measurement; a read here loads neither the control server nor a page.
 */
export class RunEventTail {
    readonly #filePath: string;
    #readBytes = 0;

    constructor(input: RunJournalInput) {
        this.#filePath = toEventsPath(input);
    }

    /** The new rows whose line holds the text, so that no other row is parsed. */
    async readNewRows(text: string): Promise<readonly ApiJsonValue[]> {
        const appended = await this.#readAppendedText();
        return appended
            .split('\n')
            .filter((line) => line.includes(text))
            .map((line): ApiJsonValue => JSON.parse(line));
    }

    /** Whole lines only: a line under way is left for the next read. */
    async #readAppendedText(): Promise<string> {
        const file = await openIfPresent(this.#filePath);
        if (file === undefined) {
            return '';
        }
        try {
            const { size } = await file.stat();
            const appended = Buffer.alloc(size - this.#readBytes);
            const { bytesRead } = await file.read(appended, 0, appended.length, this.#readBytes);
            const wholeBytes = appended.lastIndexOf(0x0a, bytesRead - 1) + 1;
            this.#readBytes += wholeBytes;
            return appended.toString('utf8', 0, wholeBytes);
        }
        finally {
            await file.close();
        }
    }
}

/** Every row of the journal, read a line at a time: a whole journal is larger than one string should be. */
export async function readRunEventRows(input: RunJournalInput): Promise<readonly ApiJsonValue[]> {
    const rows: ApiJsonValue[] = [];
    const lines = createInterface({
        input: createReadStream(toEventsPath(input), 'utf8'),
        crlfDelay: Infinity
    });
    for await (const line of lines) {
        if (line.length > 0) {
            rows.push(JSON.parse(line));
        }
    }
    return rows;
}

function toEventsPath({ recorderDirectory, runId }: RunJournalInput): string {
    return path.join(toArtifactRunDirectory(recorderDirectory, runId), 'events.jsonl');
}

/** The recorder creates the file with its first row. */
async function openIfPresent(filePath: string): Promise<Awaited<ReturnType<typeof open>> | undefined> {
    try {
        return await open(filePath, 'r');
    }
    catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
            return undefined;
        }
        throw error;
    }
}
