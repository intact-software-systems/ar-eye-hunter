import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess, type OwnedTestProcessOutcome } from './owned-test-process.ts';

interface ControlServerAnswer {
    readonly status: number;
    readonly body: string;
}

interface ReceivedRequest {
    readonly target: string;
    readonly authorization: string | undefined;
    readonly body: string;
}

interface ControlServer {
    readonly url: string;
    readonly received: readonly ReceivedRequest[];
}

interface ManifestCheckScenario {
    readonly controlUrl: string;
    readonly manifest: Readonly<Record<string, string>>;
}

const controlServerScript = path.resolve(__dirname, '../../../scripts/hosted-rallar/controller/rallar-control-server.sh');

const refusal = {
    error: '$.recipes[0].recipe.commands[18].clockFrom: Unexpected property.\n$.recipes[1].recipe.commands[14].clockFrom: Unexpected property.'
};

async function startControlServer(context: TestContext, answer: ControlServerAnswer): Promise<ControlServer> {
    const received: ReceivedRequest[] = [];
    const server = createServer(async (request, response) => {
        const chunks: Buffer[] = [];
        for await (const chunk of request) {
            chunks.push(chunk);
        }
        received.push({
            target: `${request.method} ${request.url}`,
            authorization: request.headers.authorization,
            body: Buffer.concat(chunks).toString('utf8')
        });
        response.writeHead(answer.status, { 'Content-Type': 'application/json' }).end(answer.body);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    context.onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, received };
}

async function checkManifest(context: TestContext, scenario: ManifestCheckScenario): Promise<OwnedTestProcessOutcome> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-manifest-check-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const manifestPath = path.join(directory, 'manifest.json');
    const controlEnvFile = path.join(directory, 'control-server.env');
    await writeFile(manifestPath, JSON.stringify(scenario.manifest));
    await writeFile(controlEnvFile, 'RALLAR_BLACK_BOX_ADMIN_TOKEN=owned-admin-token\n');
    return await runOwnedTestProcess(context, {
        executable: 'bash',
        args: ['-c', 'set -euo pipefail; source "$1"; check_control_server_accepts_manifest "$2"', 'bash', controlServerScript, manifestPath],
        options: {
            env: {
                PATH: process.env.PATH,
                NO_PROXY: '127.0.0.1',
                RALLAR_CONTROL_HTTP_URL: scenario.controlUrl,
                RALLAR_CONTROL_ENV_FILE: controlEnvFile
            }
        }
    });
}

describe('control server manifest check', () => {
    // The runner's red annotation is the last line of the evidence, each line cut at 250 characters.
    it('ends with the control server\'s own words when it refuses the manifest', async (context) => {
        const server = await startControlServer(context, { status: 400, body: JSON.stringify(refusal) });

        await expect(checkManifest(context, { controlUrl: server.url, manifest: {} })).rejects.toMatchObject({
            stderr: expect.stringMatching(/\n.{0,200}commands\[18\]\.clockFrom: Unexpected property.*\n$/)
        });
    });

    it('passes when no agent is connected yet, and asks only for the targets, which creates no run', async (context) => {
        const manifest = { distributedRunId: 'owned-distributed', note: 'x'.repeat(200_000) };
        const server = await startControlServer(context, {
            status: 200,
            body: JSON.stringify({ ok: false, targetAgentIds: [], blockers: ['Expected 15 agents, resolved 0.'] })
        });

        await checkManifest(context, { controlUrl: server.url, manifest });

        expect(server.received).toEqual([
            { target: 'POST /distributed-runs/resolve-targets', authorization: 'Bearer owned-admin-token', body: JSON.stringify({ manifest }) }
        ]);
    });

    it('fails when the control server does not answer', async (context) => {
        await expect(checkManifest(context, { controlUrl: 'http://127.0.0.1:9', manifest: {} })).rejects.toMatchObject({
            stderr: expect.stringContaining('failed before receiving an HTTP response')
        });
    });
});
