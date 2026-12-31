import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const WAIT_FOR_MACHINES = path.resolve(__dirname, '../../../../tests/playwright/fifty-players/wait-for-machines.ts');

let workingDirectory: string;
let github: Server;
let answers: { status: number; body: object; }[];
let askedPaths: (string | undefined)[];

beforeEach(async () => {
    workingDirectory = mkdtempSync(path.join(tmpdir(), 'fifty-players-wait-'));
    askedPaths = [];
    github = createServer((request, response) => {
        askedPaths.push(request.url);
        const answer = answers.length > 1 ? answers.shift() : answers[0];
        response.writeHead(answer?.status ?? 500, { 'content-type': 'application/json' }).end(JSON.stringify(answer?.body));
    });
    await new Promise<void>((resolve) => github.listen(0, '127.0.0.1', resolve));
});

afterEach(() => {
    github.close();
    rmSync(workingDirectory, { recursive: true, force: true });
});

function jobs(secondStatus: string): object {
    return {
        jobs: [
            { name: 'Rehearse on machine 1', status: 'in_progress', started_at: '2026-12-31T07:01:00Z' },
            { name: 'Rehearse on machine 2', status: secondStatus, started_at: '2026-12-31T07:20:00Z' }
        ]
    };
}

async function waitForMachines(waitSeconds: string): Promise<Readonly<{ status: number | null; stdout: string; outputFile: string; }>> {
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
    let stdout = '';
    waiting.stdout.on('data', (text) => stdout += text);
    const status = await new Promise<number | null>((resolve) => waiting.on('close', resolve));
    return { status, stdout, outputFile };
}

describe('wait-for-machines', () => {
    it('waits through a queue and a failed answer, and then names the shared start', async () => {
        answers = [{ status: 200, body: jobs('queued') }, { status: 502, body: {} }, { status: 200, body: jobs('in_progress') }];
        const { status, outputFile } = await waitForMachines('20');
        expect(status).toBe(0);
        expect(readFileSync(outputFile, 'utf8')).toBe('start_at=2026-12-31T07:32:00.000Z\n');
        expect(askedPaths).toEqual(Array.from({ length: 3 }, () => '/repos/owner/repository/actions/runs/7/attempts/3/jobs?per_page=100'));
    });

    it('gives up when a machine gets no runner in time', async () => {
        answers = [{ status: 200, body: jobs('queued') }];
        const { status, stdout } = await waitForMachines('0.3');
        expect(status).toBe(1);
        expect(stdout).toContain('::error::');
    });
});
