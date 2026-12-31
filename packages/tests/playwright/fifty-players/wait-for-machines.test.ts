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

function jobs(secondStatus: string, secondStartedAt = '2026-12-31T07:20:00Z'): object {
    return {
        jobs: [
            { name: 'Rehearse on machine 1', status: 'in_progress', started_at: '2026-12-31T07:01:00Z' },
            { name: 'Rehearse on machine 2', status: secondStatus, started_at: secondStartedAt }
        ]
    };
}

/** Runs the command against a GitHub that gives these answers in turn, and the last one again and again. */
async function waitForMachines(answers: readonly GithubAnswer[], waitSeconds: string) {
    const askedPaths: (string | undefined)[] = [];
    const github = createServer((request, response) => {
        const { status, body } = answers[Math.min(askedPaths.length, answers.length - 1)];
        askedPaths.push(request.url);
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
            WAIT_SECONDS: waitSeconds,
            WAIT_POLL_SECONDS: '0.05'
        }
    });
    const [stdout, status] = await Promise.all([
        text(waiting.stdout),
        new Promise<number | null>((resolve) => waiting.on('close', resolve))
    ]);
    github.close();
    return { status, stdout, askedPaths, startAt: existsSync(outputFile) ? readFileSync(outputFile, 'utf8') : undefined };
}

describe('wait-for-machines', () => {
    it('waits through a queue and a failed answer, and then names the shared start', async () => {
        const answers = [{ status: 200, body: jobs('queued') }, { status: 502, body: {} }, { status: 200, body: jobs('in_progress') }];
        const { status, askedPaths, startAt } = await waitForMachines(answers, '20');
        expect(status).toBe(0);
        expect(startAt).toBe('start_at=2026-12-31T07:32:00.000Z\n');
        expect(askedPaths).toEqual(Array.from({ length: 3 }, () => '/repos/owner/repository/actions/runs/7/attempts/3/jobs?per_page=100'));
    });

    it('gives up when a machine gets no runner in time', async () => {
        const answers = [{ status: 200, body: jobs('queued') }];
        const { status, stdout } = await waitForMachines(answers, '0.3');
        expect(status).toBe(1);
        expect(stdout).toContain('::error::');
    });

    it('does not let the last machine play when it came after the shared limit', async () => {
        const answers = [{ status: 200, body: jobs('in_progress', '2026-12-31T08:30:00Z') }];
        const { status, stdout, startAt } = await waitForMachines(answers, '20');
        expect(status).toBe(1);
        expect(stdout).toContain('::error::');
        expect(startAt).toBeUndefined();
    });
});
