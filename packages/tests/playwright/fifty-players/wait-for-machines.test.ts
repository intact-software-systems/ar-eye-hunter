import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const WAIT_FOR_MACHINES = path.resolve(__dirname, '../../../../tests/playwright/fifty-players/wait-for-machines.ts');

interface GithubAnswer {
    readonly status: number;
    readonly body: object;
}

let workingDirectory: string;

beforeEach(() => {
    workingDirectory = mkdtempSync(path.join(tmpdir(), 'fifty-players-wait-'));
});

afterEach(() => {
    rmSync(workingDirectory, { recursive: true, force: true });
});

function jobs(secondStatus: string, firstStartedAt: Date, secondStartedAt: Date): object {
    return {
        jobs: [
            { name: 'Rehearse on machine 1', status: 'in_progress', started_at: firstStartedAt.toISOString() },
            { name: 'Rehearse on machine 2', status: secondStatus, started_at: secondStartedAt.toISOString() }
        ]
    };
}

function minutesAgo(minutes: number): Date {
    return new Date(Date.now() - minutes * 60_000);
}

/** Runs the command against a GitHub that gives these answers in turn, and the last one again and again. */
async function waitForMachines(answers: readonly GithubAnswer[]) {
    const questions: (string | undefined)[][] = [];
    const github = createServer((request, response) => {
        const { status, body } = answers[Math.min(questions.length, answers.length - 1)];
        questions.push([request.url, request.headers.authorization]);
        response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => github.listen(0, '127.0.0.1', resolve));
    const outputFile = path.join(workingDirectory, 'output');
    const waiting = spawn(process.execPath, [WAIT_FOR_MACHINES, '2'], {
        env: {
            PATH: process.env.PATH,
            GITHUB_API_URL: `http://127.0.0.1:${(github.address() as AddressInfo).port}`,
            GITHUB_REPOSITORY: 'owner/repository',
            GITHUB_RUN_ID: '7',
            GITHUB_RUN_ATTEMPT: '3',
            GITHUB_TOKEN: 'token',
            GITHUB_OUTPUT: outputFile,
            WAIT_POLL_SECONDS: '0.05'
        }
    });
    const [stdout, status] = await Promise.all([
        text(waiting.stdout),
        new Promise<number | null>((resolve) => waiting.on('close', resolve))
    ]);
    github.close();
    return { status, stdout, questions, startAt: existsSync(outputFile) ? readFileSync(outputFile, 'utf8') : undefined };
}

describe('wait-for-machines', () => {
    it('waits through a queue and a failed answer, and then names the shared start', async () => {
        const [first, second] = [minutesAgo(20), minutesAgo(1)];
        const { status, questions, startAt } = await waitForMachines([
            { status: 200, body: jobs('queued', first, minutesAgo(21)) },
            { status: 502, body: {} },
            { status: 200, body: jobs('in_progress', first, second) }
        ]);
        expect(status).toBe(0);
        expect(startAt).toBe(`start_at=${new Date(second.getTime() + 12 * 60_000).toISOString()}\n`);
        const question = ['/repos/owner/repository/actions/runs/7/attempts/3/jobs?per_page=100', 'Bearer token'];
        expect(questions).toEqual([question, question, question]);
    });

    it('gives no start when a machine got no runner within an hour of the first', async () => {
        const { status, stdout, startAt } = await waitForMachines([{ status: 200, body: jobs('queued', minutesAgo(66), minutesAgo(67)) }]);
        expect(status).toBe(1);
        expect(stdout).toContain('::error::');
        expect(startAt).toBeUndefined();
    });
});
