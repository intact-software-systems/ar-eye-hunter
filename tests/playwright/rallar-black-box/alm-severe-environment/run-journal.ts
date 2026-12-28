import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startDrainableRepeating } from '@shared/resilience/timing/start-drainable-repeating.ts';

import { toArtifactRunDirectory } from '../../../../apps/rallar-black-box-control-server/src/control-artifact-storage.ts';
import { decodeAlmSeverePageEvents } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/record/decode-alm-severe-page-events.ts';
import {
    ALM_SEVERE_WATCHED_TEXTS,
    AlmSeverePageWatch
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-page-watch.ts';
import type { AlmSevereRunEvidence } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-run-evidence.ts';

export interface RunJournalInput {
    /** The control server's storage directory. */
    readonly recorderDirectory: string;
    readonly runId: string;
}

export interface RunEventReadings {
    /** Everything read so far; throws what ended the reading, if anything did. */
    readWatch(): AlmSeverePageWatch;
    /** Resolves once the read under way is done. */
    stop(): Promise<void>;
}

/** The most one read takes: the harness's process holds the relays, which a longer parse would keep from their traffic. */
const PIECE_BYTES = 256 * 1024;
/** At one piece a read, some five times as fast as the pages of a run fill the journal. */
const READING_INTERVAL_MS = 100;

/**
 * The control server's `events.jsonl` of one run, read while it grows, one piece at a time. The run's snapshot over HTTP
 * holds every event of every page, which is too much to ask for during a measurement; a read here loads neither the
 * control server nor a page.
 */
export class RunEventTail {
    readonly #filePath: string;
    #readBytes = 0;
    /** The start of a line whose end no read has reached, which can be longer than a piece. */
    #partialLine: readonly Buffer[] = [];

    constructor(input: RunJournalInput) {
        this.#filePath = toRunEventsPath(input);
    }

    /** The rows of the next piece whose line holds one of the texts, so that no other row is parsed. */
    async readNewRows(texts: readonly string[]): Promise<readonly ApiJsonValue[]> {
        const lines = this.#takeWholeLines(await this.#readPiece());
        return lines
            .filter((line) => texts.some((text) => line.includes(text)))
            .map((line): ApiJsonValue => JSON.parse(line));
    }

    async #readPiece(): Promise<Buffer> {
        const file = await openIfPresent(this.#filePath);
        if (file === undefined) {
            return Buffer.alloc(0);
        }
        try {
            const { buffer, bytesRead } = await file.read(Buffer.alloc(PIECE_BYTES), 0, PIECE_BYTES, this.#readBytes);
            this.#readBytes += bytesRead;
            return buffer.subarray(0, bytesRead);
        }
        finally {
            await file.close();
        }
    }

    #takeWholeLines(piece: Buffer): readonly string[] {
        const wholeBytes = piece.lastIndexOf(0x0a) + 1;
        if (wholeBytes === 0) {
            this.#partialLine = [...this.#partialLine, piece];
            return [];
        }
        const whole = Buffer.concat([...this.#partialLine, piece.subarray(0, wholeBytes)]);
        this.#partialLine = [piece.subarray(wholeBytes)];
        return whole.toString('utf8').split('\n');
    }
}

/** Reads the run's events into one watch from the start of the run until it is stopped. */
export function startRunEventReadings(
    tail: Pick<RunEventTail, 'readNewRows'>,
    agentIds: AlmSevereRunEvidence['agentIds']
): RunEventReadings {
    const watch = new AlmSeverePageWatch(agentIds);
    let failure: Error | undefined;
    const stop = startDrainableRepeating({
        timers: createDefaultTimers(),
        intervalMs: READING_INTERVAL_MS,
        firstRun: 'now',
        retryBackoff: { baseMs: READING_INTERVAL_MS, maxMs: READING_INTERVAL_MS },
        run: async () => {
            watch.recordEvents(decodeAlmSeverePageEvents(await tail.readNewRows(ALM_SEVERE_WATCHED_TEXTS)));
        },
        onFailure: (error) => {
            // A row lost to a failed read would be missed for good, so the first failure stands.
            failure ??= error;
        }
    });
    return {
        readWatch: () => {
            if (failure !== undefined) {
                throw failure;
            }
            return watch;
        },
        stop
    };
}

/** Every row of the journal, read a line at a time: a whole journal is larger than one string should be. */
export async function readRunEventRows(input: RunJournalInput): Promise<readonly ApiJsonValue[]> {
    const rows: ApiJsonValue[] = [];
    const lines = createInterface({
        input: createReadStream(toRunEventsPath(input), 'utf8'),
        crlfDelay: Infinity
    });
    for await (const line of lines) {
        if (line.length > 0) {
            rows.push(JSON.parse(line));
        }
    }
    return rows;
}

export function toRunEventsPath({ recorderDirectory, runId }: RunJournalInput): string {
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
