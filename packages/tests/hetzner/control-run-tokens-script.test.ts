import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess } from './owned-test-process.ts';

interface RunTokenRequest {
    readonly path: string;
    readonly authorization: string | undefined;
    readonly body: string;
}

interface FakeControlServer {
    readonly url: string;
    readonly requests: readonly RunTokenRequest[];
}

const controllerDirectory = path.resolve(__dirname, '../../../scripts/hosted-rallar/controller');
const worker = {
    RALLAR_BLACK_BOX_RUN_ID: 'run /1',
    RALLAR_BLACK_BOX_AGENT_PREFIX: 'agent',
    RALLAR_BLACK_BOX_AGENT_COUNT: '2',
    RALLAR_BLACK_BOX_AGENT_START_INDEX: '4'
};

/** Answers a run token request as the control server does, and refuses any other operator token than `operator`. */
async function startFakeControlServer(context: TestContext): Promise<FakeControlServer> {
    const requests: RunTokenRequest[] = [];
    const server = createServer((request, response) => {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => {
            const authorization = request.headers.authorization;
            requests.push({ path: request.url!, authorization, body: Buffer.concat(chunks).toString() });
            const accepted = request.url === '/distributed-runs/resolve-targets' ? 400 : 201;
            response.statusCode = authorization === 'Bearer operator' ? accepted : 401;
            response.end(JSON.stringify(
                response.statusCode !== 401
                    ? { token: `token-${requests.length}` }
                    : { error: 'Admin token is required or invalid.' }
            ));
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    context.onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests };
}

function runControllerScript(context: TestContext, script: string, environment: Readonly<Record<string, string>>) {
    return runOwnedTestProcess(context, {
        executable: 'bash',
        args: [
            '-c',
            `set -Eeuo pipefail; source "$1/rallar-control-server.sh"; source "$1/rallar-headless-worker-env.sh"; ${script}`,
            'bash',
            controllerDirectory
        ],
        options: { env: { PATH: process.env.PATH, RALLAR_CONTROL_ENV_FILE: '/dev/null', ...environment } }
    });
}

async function createWorkerEnvironmentFile(context: TestContext, text: string): Promise<string> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-run-tokens-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const file = path.join(directory, 'worker.env');
    await writeFile(file, text, { mode: 0o600 });
    return file;
}

describe('run tokens of the hosted agents', () => {
    it('gives every agent of a worker a new run token of its own that outlasts the distributed run', async (context) => {
        const control = await startFakeControlServer(context);
        const file = await createWorkerEnvironmentFile(
            context,
            'KEPT="value"\nRALLAR_BLACK_BOX_CONTROL_TOKEN=shared\nRALLAR_BLACK_BOX_AGENT_1_CONTROL_TOKEN=ended\n'
        );

        await runControllerScript(context, 'replace_rallar_headless_worker_run_tokens "${WORKER_ENV_FILE}"', {
            ...worker,
            WORKER_ENV_FILE: file,
            RALLAR_CONTROL_HTTP_URL: control.url,
            RALLAR_BLACK_BOX_ADMIN_TOKEN: 'operator',
            RALLAR_HEADLESS_READY_TIMEOUT_SECONDS: '100',
            RALLAR_DISTRIBUTED_READY_TIMEOUT_SECONDS: '200',
            RALLAR_DISTRIBUTED_TERMINAL_TIMEOUT_SECONDS: '5000'
        });

        expect(await readFile(file, 'utf8')).toBe(
            'KEPT="value"\nRALLAR_BLACK_BOX_AGENT_1_CONTROL_TOKEN=token-1\nRALLAR_BLACK_BOX_AGENT_2_CONTROL_TOKEN=token-2\n'
        );
        expect((await stat(file)).mode & 0o777).toBe(0o600);
        expect(control.requests).toEqual([
            { path: '/runs/run%20%2F1/agents/agent-04/tokens', authorization: 'Bearer operator', body: '{"ttlMs":8900000}' },
            { path: '/runs/run%20%2F1/agents/agent-05/tokens', authorization: 'Bearer operator', body: '{"ttlMs":8900000}' }
        ]);
    });

    it('gives a worker that no run ends run tokens for a day', async (context) => {
        const { stdout } = await runControllerScript(context, 'to_rallar_run_token_ttl_seconds', {});

        expect(stdout).toBe('86400');
    });

    it.for<{ name: string; environment: Record<string, string>; workerFile: string; }>([
        {
            name: 'the token it is given before the token of the machine it runs on',
            environment: { RALLAR_BLACK_BOX_CONTROL_READ_TOKEN: 'operator' },
            workerFile: ''
        },
        {
            name: 'the token in the env file of the worker that it starts again',
            environment: {},
            workerFile: 'RALLAR_BLACK_BOX_CONTROL_READ_TOKEN=operator\n'
        }
    ])('asks the control server with $name', async ({ environment, workerFile }, context) => {
        const control = await startFakeControlServer(context);
        const file = await createWorkerEnvironmentFile(context, workerFile);
        const machineFile = await createWorkerEnvironmentFile(
            context,
            workerFile === '' ? 'RALLAR_BLACK_BOX_ADMIN_TOKEN=machine\n' : ''
        );

        await runControllerScript(
            context,
            'set -a; source "${WORKER_ENV_FILE}"; set +a; read_rallar_control_token; check_rallar_operator_token',
            {
                ...environment,
                WORKER_ENV_FILE: file,
                RALLAR_CONTROL_ENV_FILE: machineFile,
                RALLAR_CONTROL_HTTP_URL: control.url
            }
        );

        expect(control.requests.map((request) => request.authorization)).toEqual([undefined, 'Bearer operator']);
    });

    it('lets the worker read its run with the machine\'s own token when it is given none', async (context) => {
        const file = await createWorkerEnvironmentFile(context, '');
        const machineFile = await createWorkerEnvironmentFile(context, 'RALLAR_BLACK_BOX_ADMIN_TOKEN=machine\n');

        await runControllerScript(context, 'write_rallar_headless_worker_env_file "${WORKER_ENV_FILE}"', {
            ...worker,
            WORKER_ENV_FILE: file,
            RALLAR_CONTROL_ENV_FILE: machineFile
        });

        expect(await readFile(file, 'utf8')).toContain('RALLAR_BLACK_BOX_CONTROL_READ_TOKEN="machine"\n');
    });

    it.for([
        {
            status: 400,
            output: 'The control server gives the same answer without a key, so this one cannot be checked (HTTP 400 without a key, HTTP 400 with it).'
        },
        { status: 413, output: 'The control server gave no answer about the key (HTTP 413 without a key, HTTP 413 with it).' },
        { status: 502, output: 'The control server gave no answer about the key (HTTP 502 without a key, HTTP 502 with it).' }
    ])('does not take HTTP $status for an accepted key', async ({ status, output }, context) => {
        const server = createServer((_request, response) => {
            response.statusCode = status;
            response.end('{}');
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        context.onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())));

        const { stdout } = await runControllerScript(context, 'check_rallar_operator_token || echo failed', {
            RALLAR_CONTROL_HTTP_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
            RALLAR_BLACK_BOX_ADMIN_TOKEN: 'any'
        });

        expect(stdout).toBe(`${output}\nfailed\n`);
    });

    it('stops when the control server takes a request and does not answer', async (context) => {
        const silent = createServer(() => undefined);
        await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
        context.onTestFinished(() =>
            new Promise<void>((resolve) => {
                silent.closeAllConnections();
                silent.close(() => resolve());
            })
        );

        const { stdout } = await runControllerScript(
            context,
            'if read_control_run run; then echo read; else echo stopped; fi; if control_post /runs; then echo posted; else echo stopped; fi',
            {
                RALLAR_CONTROL_HTTP_URL: `http://127.0.0.1:${(silent.address() as AddressInfo).port}`,
                RALLAR_CONTROL_READ_MAX_SECONDS: '1',
                RALLAR_CONTROL_POST_MAX_SECONDS: '1'
            }
        );

        expect(stdout).toBe('stopped\nstopped\n');
    }, 10_000);

    it('says why it cannot read the run of the agents it waits for', async (context) => {
        const control = await startFakeControlServer(context);

        const waiting = runOwnedTestProcess(context, {
            executable: 'bash',
            args: [path.join(controllerDirectory, '16-wait-for-control-agents.sh')],
            options: {
                env: {
                    PATH: process.env.PATH,
                    ...worker,
                    RALLAR_CONTROL_ENV_FILE: '/dev/null',
                    RALLAR_BLACK_BOX_CONTROL_URL: control.url.replace('http', 'ws'),
                    RALLAR_HEADLESS_READY_TIMEOUT_SECONDS: '1'
                }
            }
        });

        await expect(waiting).rejects.toMatchObject({ stderr: expect.stringMatching(/Last state: .*401/) });
    });

    it('stops with the control server\'s reason and keeps the file when a run token is refused', async (context) => {
        const control = await startFakeControlServer(context);
        const file = await createWorkerEnvironmentFile(context, 'KEPT="value"\n');

        const issuing = runControllerScript(context, 'replace_rallar_headless_worker_run_tokens "${WORKER_ENV_FILE}"', {
            ...worker,
            WORKER_ENV_FILE: file,
            RALLAR_CONTROL_HTTP_URL: control.url,
            RALLAR_BLACK_BOX_ADMIN_TOKEN: 'wrong'
        });

        await expect(issuing).rejects.toMatchObject({
            stderr: expect.stringMatching(/::error::.* issued no run token for agent-04: .*Admin token is required or invalid/)
        });
        expect(await readFile(file, 'utf8')).toBe('KEPT="value"\n');
        expect(control.requests).toHaveLength(1);
    });

    it.for([
        {
            name: 'an accepted key',
            token: 'operator',
            status: 0,
            output: 'The control server accepts the key (HTTP 401 without a key, HTTP 400 with it). It does not expire.\n'
        },
        { name: 'a refused key', token: 'wrong', status: 1, output: 'The control server refuses the key (HTTP 401 without a key, HTTP 401 with it).\n' },
        { name: 'no key', token: '', status: 1, output: 'No key is set.\n' },
        { name: 'a key with a line break', token: 'operator\n', status: 1, output: 'The key holds a line break or a control character: set it again.\n' }
    ])('says of $name only whether the control server accepts it', async ({ token, status, output }, context) => {
        const control = await startFakeControlServer(context);

        const { stdout } = await runControllerScript(context, 'if check_rallar_operator_token; then echo "status 0"; else echo "status 1"; fi', {
            RALLAR_CONTROL_HTTP_URL: control.url,
            RALLAR_BLACK_BOX_ADMIN_TOKEN: token
        });

        expect(stdout).toBe(`${output}status ${status}\n`);
        // The targets of an empty manifest: the server reads the key, refuses the manifest and changes nothing.
        expect(control.requests.map((request) => request.path)).toEqual(
            /^\w+$/.test(token)
                ? ['/distributed-runs/resolve-targets', '/distributed-runs/resolve-targets']
                : []
        );
    });

    it('says until when an operator token that expires is accepted', async (context) => {
        const claims = Buffer.from(JSON.stringify({ exp: Date.UTC(2027, 0, 2, 3, 4, 5) })).toString('base64url');

        const { stdout } = await runControllerScript(context, 'print_rallar_operator_token_expiry "${TOKEN}"', { TOKEN: `h.${claims}.s` });

        expect(stdout).toBe('It expires at 2027-01-02 03:04:05 UTC.');
    });

    it('prints no part of a key whose end time it cannot read', async (context) => {
        const { stdout, stderr } = await runControllerScript(context, 'print_rallar_operator_token_expiry admin.token.value', {});

        expect(stdout + stderr).toBe('Its end time cannot be read.');
    });

    it.for([
        { controlUrl: 'wss://control.example.test/control', httpUrl: 'https://control.example.test' },
        { controlUrl: 'ws://127.0.0.1:5180/control', httpUrl: 'http://127.0.0.1:5180' }
    ])('reads the control server over HTTP at the host of $controlUrl', async ({ controlUrl, httpUrl }, context) => {
        const { stdout } = await runControllerScript(context, 'to_rallar_control_http_url "${CONTROL_URL}"', { CONTROL_URL: controlUrl });

        expect(stdout).toBe(httpUrl);
    });
});
