import { load } from 'js-yaml';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { request, type IncomingMessage } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { requireRecord } from '@shared/api/exact-object-decoding.ts';

import { startHostedApiCaddy, type HostedApiCaddy } from './start-hosted-api-caddy.ts';

const repoRoot = path.resolve(__dirname, '../../..');
const openApiDocument = path.join(repoRoot, 'apps/api-v1/resources/api-v1-openapi.yaml');
const methods = new Set(['get', 'put', 'post', 'delete', 'patch', 'head', 'options']);
const workspace = '/api/state/apps/{applicationId}/workspaces/{workspaceId}';
const heartbeats = [
    `POST ${workspace}/clients/{principalId}/instances/{clientInstanceId}/sessions/{sessionId}/heartbeat/requests/{requestId}`,
    `POST ${workspace}/groups/{groupId}/sessions/{sessionId}/heartbeat/requests/{requestId}`
];
const heartbeatOfGroup = '/api/state/apps/a/workspaces/w/groups/g/sessions/s/heartbeat/requests/r';

// The replicas answer every request alike.
describe('hosted api host compression', () => {
    let api: HostedApiCaddy | undefined;

    beforeAll(async () => {
        api = await startHostedApiCaddy(['header Content-Type application/json', `respond ${'x'.repeat(4000)}`]);
        await vi.waitFor(async () => expect((await readAnswer('GET', '/', undefined)).statusCode).toBe(200), { timeout: 20_000 });
    }, 60_000);

    afterAll(async () => {
        await api?.stop();
    });

    it.for(['zstd', 'gzip'])('answers the two heartbeats in %s and every other operation of the API plain', async (encoding) => {
        const answers = await Promise.all((await readApiOperations()).map(async (operation) => {
            const [method, template] = operation.split(' ');
            return { operation, encoding: await readEncoding(method, template.replace(/\{\w+\}/g, 'v'), encoding) };
        }));

        expect(answers.filter((answer) => answer.encoding !== undefined)).toEqual(heartbeats.map((operation) => ({ operation, encoding })));
    });

    it.for([
        { method: 'GET', target: heartbeatOfGroup },
        { method: 'POST', target: `/api/auth/login/requests/r?${heartbeatOfGroup}` },
        { method: 'POST', target: '/api/state/apps/a/workspaces/w/groups/g/join-code/rotate/requests/heartbeat%2Frequests%2Fr' },
        { method: 'POST', target: '/api/state/apps/a/workspaces/w/groups/g/join-code/rotate/requests/..%2F..%2F..%2Fsessions%2Fs%2Fheartbeat%2Frequests%2Fr' }
    ])('answers $method $target plain, because the API does not route it to a heartbeat', async ({ method, target }) => {
        expect(await readEncoding(method, target, 'zstd')).toBeUndefined();
    });

    async function readEncoding(method: string, target: string, acceptEncoding: string): Promise<string | undefined> {
        const answer = await readAnswer(method, target, acceptEncoding);
        expect(answer.statusCode).toBe(200);
        return answer.headers['content-encoding'];
    }

    async function readAnswer(method: string, target: string, acceptEncoding: string | undefined): Promise<IncomingMessage> {
        const headers = acceptEncoding === undefined ? {} : { 'accept-encoding': acceptEncoding };
        const [answer] = await once(request({ host: '127.0.0.1', port: api?.port, method, path: target, headers }).end(), 'response') as [IncomingMessage];
        answer.resume();
        return answer;
    }
});

async function readApiOperations(): Promise<readonly string[]> {
    const document = requireRecord(load(await readFile(openApiDocument, 'utf8')), 'OpenAPI');
    return Object.entries(requireRecord(document.paths, 'paths')).flatMap(([template, item]) =>
        Object.keys(requireRecord(item, template)).filter((key) => methods.has(key)).map((method) => `${method.toUpperCase()} ${template}`)
    );
}
