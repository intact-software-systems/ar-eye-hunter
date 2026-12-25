import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    readRunEventRows,
    RunEventTail,
    startRunEventReadings,
    toRunEventsPath
} from '../../../../../tests/playwright/rallar-black-box/alm-severe-environment/run-journal.ts';

import { AGENT_IDS } from './alm-severe-page-watch-fixture.ts';

let journal: Readonly<{ recorderDirectory: string; runId: string; }>;

beforeEach(async () => {
    journal = { recorderDirectory: await mkdtemp(path.join(tmpdir(), 'alm-severe-journal-')), runId: 'run-1' };
    await mkdir(path.dirname(toRunEventsPath(journal)), { recursive: true });
});

afterEach(async () => {
    await rm(journal.recorderDirectory, { recursive: true, force: true });
});

function toLine(name: string, pad = ''): string {
    return `${JSON.stringify({ name, pad })}\n`;
}

async function append(text: string): Promise<void> {
    await appendFile(toRunEventsPath(journal), text);
}

describe('the tail of a run\'s journal', () => {
    it('has nothing to read before the recorder made the file', async () => {
        expect(await new RunEventTail(journal).readNewRows(['a'])).toEqual([]);
    });

    it('answers each whole line once, as the file grows, and a line under way when its end is written', async () => {
        const tail = new RunEventTail(journal);
        const [start, end] = [toLine('two é').slice(0, 9), toLine('two é').slice(9)];

        await append(toLine('one') + start);
        expect(await tail.readNewRows(['name'])).toEqual([{ name: 'one', pad: '' }]);
        expect(await tail.readNewRows(['name'])).toEqual([]);
        await append(end + toLine('three'));
        expect(await tail.readNewRows(['name'])).toEqual([{ name: 'two é', pad: '' }, { name: 'three', pad: '' }]);
        expect(await tail.readNewRows(['name'])).toEqual([]);
    });

    it('joins a character that a read cut in two', async () => {
        const tail = new RunEventTail(journal);
        const bytes = Buffer.from(toLine('é'));
        const cut = bytes.indexOf(0xc3) + 1;

        await writeFile(toRunEventsPath(journal), bytes.subarray(0, cut));
        expect(await tail.readNewRows(['name'])).toEqual([]);
        await appendFile(toRunEventsPath(journal), bytes.subarray(cut));
        expect(await tail.readNewRows(['name'])).toEqual([{ name: 'é', pad: '' }]);
    });

    it('takes a long journal in small pieces, and a line longer than one of them whole', async () => {
        const tail = new RunEventTail(journal);
        const long = 'x'.repeat(700_000);
        await append(toLine('first') + toLine('long', long) + toLine('last'));

        const reads: string[][] = [];
        for (let read = 0; read < 4; read += 1) {
            reads.push((await tail.readNewRows(['name'])).map((row) => (row as { readonly name: string; }).name));
        }

        expect(reads[0]).toEqual(['first']);
        expect(reads.flat()).toEqual(['first', 'long', 'last']);
    });

    it('leaves out the lines that hold none of the texts, unread: one of them is no JSON', async () => {
        await append(`${toLine('wanted')}not json\n`);

        expect(await new RunEventTail(journal).readNewRows(['wanted', 'other'])).toEqual([{ name: 'wanted', pad: '' }]);
    });
});

it('reads the whole journal, its empty lines left out', async () => {
    await append(`${toLine('one')}\n${toLine('two')}`);

    expect(await readRunEventRows(journal)).toEqual([{ name: 'one', pad: '' }, { name: 'two', pad: '' }]);
});

describe('the readings of a run\'s journal', () => {
    const toGaveUp = (atEpochMs: number): string =>
        `${JSON.stringify({ agentId: 'agent-c', atEpochMs, value: { topic: 'rallar.browser.rejoin.gave_up', payload: {} } })}\n`;

    it('go on until they are stopped, with nothing asked of them', async () => {
        const readings = startRunEventReadings(new RunEventTail(journal), AGENT_IDS);
        await append(toGaveUp(5));
        await vi.waitFor(() => expect(readings.readWatch().getGaveUpAtEpochMs('subscriber')).toBe(5));
        await append(toGaveUp(6));
        await vi.waitFor(() => expect(readings.readWatch().getGaveUpAtEpochMs('subscriber')).toBe(6));

        await readings.stop();
        await append(toGaveUp(7));
        await new Promise((resolve) => setTimeout(resolve, 250));
        expect(readings.readWatch().getGaveUpAtEpochMs('subscriber')).toBe(6);
    });

    it('fail whoever asks for them once a read has failed', async () => {
        const readings = startRunEventReadings({
            readNewRows: async () => {
                throw new Error('no such disk');
            }
        }, AGENT_IDS);

        await vi.waitFor(() => expect(() => readings.readWatch()).toThrow('no such disk'));
        await readings.stop();
    });
});
