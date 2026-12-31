import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { readPageRecording } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/chromium-replay/page-recording.ts';
import { computeClosedLinkFigures } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/closed-link/compute-closed-link-figures.ts';
import { computeEdgeTrialFigures } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/run/compute-edge-trial-figures.ts';
import type { EdgeTrialRun } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/run/run-edge-trial.ts';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../../../../../..');
const COMMAND = 'tests/playwright/alm/edge-reliable-rtc/room-bench/main.ts';
const TODAY_RUN = 'good-4p-1000ms-0-today-fallback.json';
const ROOM = ['--pages', '4', '--seconds', '9', '--drain', '10', '--churn', '4000'];

/** A process makes one run, since the server is loaded once. Answers the name of the run's file. */
async function startBench(options: readonly string[]): Promise<string> {
    const input = ['--no-deprecation', '--import', 'tsx', COMMAND, ...ROOM, ...options];
    const { stdout } = await promisify(execFile)(process.execPath, input, { cwd: REPOSITORY_ROOT });
    return `${stdout.split(' ')[0]}.json`;
}

async function runBench(directory: string, name: string, options: readonly string[]): Promise<EdgeTrialRun> {
    const out = join(directory, name);
    return JSON.parse(await readFile(join(out, await startBench(['--out', out, ...options])), 'utf8')) as EdgeTrialRun;
}

describe('the room bench', () => {
    let directory: string;
    let today: EdgeTrialRun;
    let repeated: EdgeTrialRun;
    let edge: EdgeTrialRun;

    beforeAll(async () => {
        directory = await mkdtemp(join(tmpdir(), 'room-bench-'));
        [today, repeated, edge] = await Promise.all([
            runBench(directory, 'today', []),
            runBench(directory, 'repeated', []),
            runBench(directory, 'edge', ['--arm', 'ends-only'])
        ]);
    }, 120_000);

    afterAll(async () => await rm(directory, { recursive: true, force: true }));

    it('gives the same run for the same seed', () => {
        // The input names the directory of each run.
        expect({ ...repeated, input: today.input }).toEqual(today);
    });

    it('delivers every message of either way once, while a page leaves and another joins', () => {
        for (const run of [today, edge]) {
            const figures = computeEdgeTrialFigures(run);
            expect(figures.pairs).toBeGreaterThan(20);
            expect(figures).toMatchObject({ missed: 0, duplicates: 0, falselyAcknowledged: 0, errors: [] });
            expect(run.participants).toHaveLength(5);
        }
    });

    it('counts each page\'s own frames: a message reaches a mesh of four once a page at least', () => {
        const { dataFramesPerMessage, ackFramesPerMessage } = computeEdgeTrialFigures(today);
        expect(dataFramesPerMessage).toBeGreaterThanOrEqual(2);
        expect(dataFramesPerMessage).toBeLessThan(9);
        expect(ackFramesPerMessage).toBeGreaterThanOrEqual(2);
    });

    it('lets each statement of the server take the time that the browser runs measured', async () => {
        const lines = (await readFile(join(directory, 'today', TODAY_RUN.replace('.json', '.api.log')), 'utf8')).split('\n');
        const transactions = lines.filter((line) => line.includes('"component":"app-inbox-phase"'))
            .map((line) => JSON.parse(line) as { readonly durationMs: number; readonly details: { readonly statements: number; }; });

        expect(transactions.length).toBeGreaterThan(20);
        for (const { durationMs, details: { statements } } of transactions) {
            expect(durationMs / statements).toBeGreaterThanOrEqual(0.86);
        }
    });

    it('stores round trips of the pages on the good network, for the planner to weigh links by', async () => {
        const log = await readFile(join(directory, 'today', TODAY_RUN.replace('.json', '.api.log')), 'utf8');

        expect(log.split('\n').filter((line) => line.includes('"RTC_RTT_SUBMIT"') && line.includes('app-inbox-phase')).length)
            .toBeGreaterThan(0);
    });

    it('records the layouts and the ready links of each page when asked, without a fault and without changing the run', async () => {
        const observed = await runBench(directory, 'observed', ['--observe']);

        expect(today.participants.every(({ linkObservation }) => linkObservation === undefined)).toBe(true);
        for (const { sessionId, linkObservation } of observed.participants) {
            const { layoutVersion, nextHopsBySessionId, readyPeerIds } = linkObservation!.roomViews.at(-1)!;
            expect(layoutVersion).toBeGreaterThan(0);
            expect(readyPeerIds).toEqual(expect.arrayContaining([...nextHopsBySessionId[sessionId]!]));
        }
        expect(observed.closedLink).toBeUndefined();
        expect(observed.participants.map(({ receipts }) => receipts)).toEqual(today.participants.map(({ receipts }) => receipts));
    }, 60_000);

    it('writes all that a recorded page gets and sends, and runs as without it', async () => {
        const recorded = await runBench(directory, 'recorded', ['--record', 'p3']);

        expect(recorded.participants).toEqual(today.participants);
        expect((await readdir(join(directory, 'recorded'))).filter((file) => file.endsWith('.jsonl'))).toEqual(['p3.jsonl']);
        const { notes } = await readPageRecording(join(directory, 'recorded'), 'p3');
        const { sessionId, sentFrames } = recorded.participants.find(({ name }) => name === 'p3')!;
        expect(notes.filter(({ kind }) => kind === 'rtc-out')).toHaveLength(
            Object.values(sentFrames).reduce((sum, { frames }) => sum + frames, 0)
        );
        expect(notes.find((note) => note.kind === 'socket-made')).toMatchObject({ url: expect.stringContaining(sessionId) });
        expect([...new Set(notes.map(({ kind }) => kind))]).toEqual(expect.arrayContaining([
            ...['opened', 'call', 'id', 'key', 'request', 'answer', 'socket-open', 'socket-in', 'socket-out'],
            ...['rtc-open', 'rtc-in', 'rtc-out']
        ]));
    }, 60_000);

    it('keeps the run and ends with an error when a page to record was never opened', async () => {
        const out = join(directory, 'never-opened');

        await expect(startBench(['--out', out, '--seconds', '2', '--drain', '1', '--churn', '0', '--record', 'p3,p9']))
            .rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('Never opened, so not recorded: p9') });
        expect(await readdir(out)).toEqual(expect.arrayContaining([TODAY_RUN, 'p3.jsonl']));
    }, 60_000);

    it('names a run with one sender apart from the one in which every page sends', async () => {
        const out = join(directory, 'one-sender');
        const shorter = ['--seconds', '2', '--drain', '1', '--churn', '0'];
        const file = await startBench([...shorter, '--senders', 'first-page', '--out', out]);

        expect(await readdir(join(directory, 'today'))).not.toContain(file);
        const run = JSON.parse(await readFile(join(out, file), 'utf8')) as EdgeTrialRun;
        expect(run.participants.filter(({ sends }) => sends.length > 0).map(({ name }) => name)).toEqual(['p1']);
    }, 60_000);

    it('refuses a way that it does not know, and runs none under its name', async () => {
        await expect(startBench(['--seconds', '2', '--out', join(directory, 'refused-way'), '--arm', 'today-fallbak']))
            .rejects.toThrow(/--arm is one of today, today-fallback, .*, and not today-fallbak/);
    }, 60_000);

    it.each(['closed', 'silent'] as const)('keeps one link %s for a time, and the room delivers around it', async (fault) => {
        const run = await runBench(directory, fault, [
            ...['--fault', fault, '--close-choice', 'busiest', '--close-after', '6', '--close-for', '12', '--churn', '0'],
            ...['--seconds', '24', '--probe', '200']
        ]);

        const { probe, whileClosed, framesReceivedOverClosedLink, usableAgainAfterMs } = computeClosedLinkFigures(run)!;
        expect(run.closedLink!.releasedAtMs - run.closedLink!.closedAtMs).toBe(12_000);
        expect(framesReceivedOverClosedLink).toBe(0);
        expect(whileClosed).toMatchObject({ missed: 0 });
        expect(whileClosed.pairs).toBeGreaterThan(20);
        expect(probe.sent).toBeGreaterThan(50);
        expect(usableAgainAfterMs).toBeDefined();
    }, 60_000);

    it('refuses senders that it does not know', async () => {
        await expect(startBench(['--seconds', '2', '--out', join(directory, 'refused'), '--senders', 'every']))
            .rejects.toThrow('--senders is every-page or first-page, and not every');
    }, 60_000);
});
