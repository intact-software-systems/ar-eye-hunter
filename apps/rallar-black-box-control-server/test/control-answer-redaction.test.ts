import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { registerAgent } from './support/control-api-test-agent.ts';
import { distributedManifest } from './support/control-api-test-fixtures.ts';
import {
    ADMIN_TOKEN,
    adminHeaders,
    canBindLoopback,
    startControlServer,
    type StartedControlServer
} from './support/control-api-test-server.ts';

const IN_COMMAND = 'invented-command-value';
const IN_RESULT = 'invented-result-value';
const IN_MANIFEST = 'invented-manifest-value';
const LOGIN = { username: 'alice', password: IN_COMMAND };

const loopback = await canBindLoopback();

interface ReceivedCommand {
    readonly commandId: string;
    readonly command: object;
}

describe.skipIf(!loopback)('an answer of the control server', () => {
    let server: StartedControlServer;
    let agent: WebSocket | undefined;
    const received: ReceivedCommand[] = [];
    const replies = new Map<string, string>();

    beforeAll(async () => {
        server = await startControlServer({ RALLAR_BLACK_BOX_ADMIN_TOKEN: ADMIN_TOKEN });
        const socket = await registerAgent(server.baseUrl, 'api-control-run', 'agent-a');
        agent = socket;
        socket.addEventListener('message', ({ data }) => {
            const message = JSON.parse(String(data));
            if (message.kind === 'command') {
                received.push(message);
                socket.send(JSON.stringify(toResult(message)));
            }
        });
        const manifest = distributedManifest();
        const [{ recipe, ...selection }] = manifest.recipes;
        const login = { kind: 'configure', commandId: 'login', config: { rallar: { username: 'bob', password: IN_MANIFEST } } };
        const body = { manifest: { ...manifest, recipes: [{ ...selection, recipe: { ...recipe, commands: [login] } }] } };
        const command = { kind: 'configure', config: { rallar: LOGIN } };

        await post('/runs/api-control-run/commands', { agentIds: ['agent-a'], command, commandId: 'bulk' });
        await post('/runs/api-control-run/agents/agent-a/commands', { command, commandId: 'single' });
        await post('/distributed-runs/resolve-targets', body);
        await post('/distributed-runs', body);
        await post('/distributed-runs/api-dist-1/stage', {});
        await waitForAnswer('/runs/api-control-run', '"kept-result"');
        await post('/distributed-runs/api-dist-1/cancel', {});
    });

    afterAll(async () => {
        agent?.close();
        await server?.stop();
    });

    async function post(path: string, body: object): Promise<void> {
        const response = await fetch(`${server.baseUrl}${path}`, { method: 'POST', headers: adminHeaders(), body: JSON.stringify(body) });
        replies.set(path, await response.text());
        expect({ path, ok: response.ok, failure: response.ok ? '' : replies.get(path) }).toEqual({ path, ok: true, failure: '' });
    }

    async function read(path: string): Promise<string> {
        return await (await fetch(`${server.baseUrl}${path}`)).text();
    }

    async function waitForAnswer(path: string, text: string): Promise<void> {
        for (let attempt = 0; attempt < 100; attempt += 1) {
            if ((await read(path)).includes(text)) {
                return;
            }
            await Bun.sleep(50);
        }
        throw new Error(`${path} did not answer with ${text}.`);
    }

    test.each(['/runs', '/runs/api-control-run', '/distributed-runs', '/distributed-runs/api-dist-1'])(
        'to GET %s names the login and hides its password',
        async (path) => {
            const answer = await read(path);

            expect(answer).toContain(path.startsWith('/runs/') ? 'alice' : 'bob');
            expect(answer).toContain('"password":"<redacted>"');
            expect(toFound(answer)).toEqual([]);
        }
    );

    test('to GET /runs/{id} hides what an agent reported under such a name, and nothing beside it', async () => {
        const answer = JSON.parse(await read('/runs/api-control-run'));

        expect(answer.results.length).toBeGreaterThan(1);
        for (const { result } of answer.results) {
            expect(result.value).toEqual({ accessToken: '<redacted>', note: 'kept-result', count: 3 });
        }
    });

    test('to an operator\'s request hides the same values', () => {
        expect(replies.size).toBe(6);
        expect([...replies].filter(([, answer]) => toFound(answer).length > 0).map(([path]) => path)).toEqual([]);
    });

    test('is given for a run with a deeply nested command', async () => {
        const nested = `${'{"next":'.repeat(20_000)}{"password":"${IN_COMMAND}"}${'}'.repeat(20_000)}`;
        const body = `{"commandId":"nested","command":{"kind":"http.request","request":{"path":"/x","body":${nested}}}}`;

        const reply = await fetch(`${server.baseUrl}/runs/nested-run/agents/agent-b/commands`, { method: 'POST', headers: adminHeaders(), body });
        const listing = await fetch(`${server.baseUrl}/runs`);

        expect([reply.status, listing.status]).toEqual([202, 200]);
        expect(toFound(await reply.text() + await listing.text())).toEqual([]);
    });

    test('hides the same values after a restart', async () => {
        const storageDir = server.storageDir;
        await server.stop();
        const stored = await readStoredText(storageDir);
        server = await startControlServer({ RALLAR_BLACK_BOX_ADMIN_TOKEN: ADMIN_TOKEN, RALLAR_BLACK_BOX_STORAGE_DIR: storageDir });

        const answer = await read('/runs/api-control-run') + await read('/distributed-runs');

        expect(toFound(stored)).toEqual([IN_COMMAND, IN_RESULT, IN_MANIFEST]);
        expect(answer).toContain('alice');
        expect(toFound(answer)).toEqual([]);
    });

    test('changes nothing in the command an agent receives', () => {
        const sent = JSON.stringify(received);

        expect(sent).toContain(IN_COMMAND);
        expect(sent).toContain(IN_MANIFEST);
        expect(sent).not.toContain('<redacted>');
    });
});

/** The runs as the server stores them: its snapshot, and the file of each completed run. */
async function readStoredText(storageDir: string): Promise<string> {
    const files = await readdir(storageDir, { recursive: true });
    return (await Promise.all(
        files.filter((file) => file.endsWith('.json')).map((file) => readFile(join(storageDir, file), 'utf8'))
    )).join('\n');
}

function toFound(answer: string): readonly string[] {
    return [IN_COMMAND, IN_RESULT, IN_MANIFEST].filter((value) => answer.includes(value));
}

function toResult({ commandId }: ReceivedCommand): object {
    const now = Date.now();
    return {
        kind: 'result',
        protocolVersion: 1,
        runId: 'api-control-run',
        agentId: 'agent-a',
        commandId,
        ok: true,
        result: {
            commandId,
            kind: 'configure',
            status: 'ok',
            ok: true,
            startedAtEpochMs: now,
            endedAtEpochMs: now,
            durationMs: 0,
            value: { accessToken: IN_RESULT, note: 'kept-result', count: 3 }
        }
    };
}
