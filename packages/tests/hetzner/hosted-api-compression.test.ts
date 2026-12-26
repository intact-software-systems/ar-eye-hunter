import { load } from 'js-yaml';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { requireRecord } from '@shared/api/exact-object-decoding.ts';

const repoRoot = path.resolve(__dirname, '../../..');
const roleHelper = path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-controller-role.sh');
const openApiDocument = path.join(repoRoot, 'apps/api-v1/resources/api-v1-openapi.yaml');
const caddyImage = 'caddy:2.11.9-alpine';
const methods = new Set(['get', 'put', 'post', 'delete', 'patch', 'head', 'options']);
const workspace = '/api/state/apps/{applicationId}/workspaces/{workspaceId}';
const heartbeats = [
    `POST ${workspace}/clients/{principalId}/instances/{clientInstanceId}/sessions/{sessionId}/heartbeat/requests/{requestId}`,
    `POST ${workspace}/groups/{groupId}/sessions/{sessionId}/heartbeat/requests/{requestId}`
];
const execFileAsync = promisify(execFile);

// The api role's own Caddyfile in the real Caddy: its replicas' ports are a second site, which answers every request alike.
describe('hosted api host compression', () => {
    const container = `rallar-api-compression-${randomUUID()}`;
    let directory: string;
    let port: number;

    beforeAll(async () => {
        directory = await mkdtemp(path.join(tmpdir(), 'rallar-api-compression-'));
        const caddyfile = path.join(directory, 'Caddyfile');
        await writeApiRoleCaddyfile(caddyfile);
        await appendFile(caddyfile, `\n:8080, :8081, :8082 {\n\theader Content-Type application/json\n\trespond ${'x'.repeat(4000)}\n}\n`);
        const mount = `type=bind,src=${caddyfile},dst=/etc/caddy/Caddyfile,readonly`;
        await execFileAsync('docker', ['run', '--detach', '--name', container, '--publish', '127.0.0.1::80', '--mount', mount, caddyImage]);
        const { stdout } = await execFileAsync('docker', ['port', container, '80/tcp']);
        port = Number(stdout.trim().split(':').at(-1));
        await vi.waitFor(async () => expect((await readAnswer('GET', '/', undefined)).statusCode).toBe(200), { timeout: 20_000 });
    }, 60_000);

    afterAll(async () => {
        await rm(directory, { recursive: true, force: true });
        await execFileAsync('docker', ['rm', '--force', container]);
    });

    it.for(['zstd', 'gzip'])('answers the two heartbeats in %s and every other operation of the API plain', async (encoding) => {
        const answers = await Promise.all((await readApiOperations()).map(async (operation) => {
            const [method, template] = operation.split(' ');
            return { operation, encoding: await readEncoding(method, template.replace(/\{\w+\}/g, 'v'), encoding) };
        }));

        expect(answers.filter((answer) => answer.encoding !== undefined)).toEqual(heartbeats.map((operation) => ({ operation, encoding })));
    });

    it('answers a heartbeat plain when the client asks for no encoding', async () => {
        expect(await readEncoding('POST', '/api/state/apps/a/workspaces/w/groups/g/sessions/s/heartbeat/requests/r', undefined)).toBeUndefined();
    });

    it.for([
        { method: 'GET', route: 'groups/g/sessions/s/heartbeat/requests/r' },
        { method: 'POST', route: 'groups/g/other/requests/heartbeat%2Frequests%2Fr' },
        { method: 'POST', route: 'groups/g/other/requests/..%2F..%2Fsessions%2Fs%2Fheartbeat%2Frequests%2Fr' }
    ])('answers $method $route plain, because the API does not route it to a heartbeat', async ({ method, route }) => {
        expect(await readEncoding(method, `/api/state/apps/a/workspaces/w/${route}`, 'zstd')).toBeUndefined();
    });

    async function readEncoding(method: string, target: string, acceptEncoding: string | undefined): Promise<string | undefined> {
        const answer = await readAnswer(method, target, acceptEncoding);
        expect(answer.statusCode).toBe(200);
        return answer.headers['content-encoding'];
    }

    async function readAnswer(method: string, target: string, acceptEncoding: string | undefined): Promise<IncomingMessage> {
        const headers = acceptEncoding === undefined ? {} : { 'accept-encoding': acceptEncoding };
        const [answer] = await once(request({ host: '127.0.0.1', port, method, path: target, headers }).end(), 'response') as [IncomingMessage];
        answer.resume();
        return answer;
    }
});

/** Writes the Caddyfile with the rollout's own function; only the two hosts differ, so that Caddy serves them without TLS. */
async function writeApiRoleCaddyfile(destination: string): Promise<void> {
    await execFileAsync('bash', ['-c', 'source "$1"\ncaddy() { :; }\napply_rallar_controller_role\nwrite_rallar_role_caddyfile', 'bash', roleHelper], {
        env: {
            PATH: process.env.PATH,
            RALLAR_CADDYFILE: destination,
            RALLAR_CONTROLLER_ROLE: 'api',
            RALLAR_API_HOST: ':80',
            RALLAR_BLACKBOX_HOST: 'http://spa.example.test'
        }
    });
}

async function readApiOperations(): Promise<readonly string[]> {
    const document = requireRecord(load(await readFile(openApiDocument, 'utf8')), 'OpenAPI');
    return Object.entries(requireRecord(document.paths, 'paths')).flatMap(([template, item]) =>
        Object.keys(requireRecord(item, template)).filter((key) => methods.has(key)).map((method) => `${method.toUpperCase()} ${template}`)
    );
}
