import { expect, test } from 'bun:test';
import { rm, writeFile } from 'node:fs/promises';

import { waitForSocketClose, waitForSocketOpen } from './support/control-api-test-agent.ts';
import {
    ADMIN_TOKEN,
    adminHeaders,
    canBindLoopback,
    OPERATOR_TOKEN_SECRET,
    startControlServer
} from './support/control-api-test-server.ts';

const environment = {
    RALLAR_BLACK_BOX_ADMIN_TOKEN: ADMIN_TOKEN,
    RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: OPERATOR_TOKEN_SECRET,
    RALLAR_BLACK_BOX_REQUIRE_RUN_TOKEN: '1',
    // Longer than the test: a key must not depend on a later snapshot.
    RALLAR_BLACK_BOX_SNAPSHOT_FLUSH_INTERVAL_MS: '60000'
};
const REFUSED = { code: 1008, reason: 'Run token is required or invalid.' };

test('an agent joins again with its run token after the control server was killed', async () => {
    expect(await canBindLoopback()).toBe(true);
    const server = await startControlServer(environment);
    await issueRunToken(server.baseUrl, 'earlier-run', 'agent');
    const token = await issueRunToken(server.baseUrl, 'run', 'agent');
    await server.kill();

    const restarted = await startControlServer({ ...environment, RALLAR_BLACK_BOX_STORAGE_DIR: server.storageDir });
    try {
        expect(await joinRun(restarted.baseUrl, 'agent', token)).toBe('accepted');
        expect(await joinRun(restarted.baseUrl, 'other-agent', token)).toEqual(REFUSED);
    }
    finally {
        await restarted.stop();
    }
});

test('every agent of a new run joins again after a kill, also when their run tokens were issued at once', async () => {
    expect(await canBindLoopback()).toBe(true);
    const server = await startControlServer(environment);
    await issueRunToken(server.baseUrl, 'earlier-run', 'agent');
    const agentIds = ['agent-1', 'agent-2', 'agent-3', 'agent-4'];
    const issued = agentIds.map((agentId) => issueRunToken(server.baseUrl, 'run', agentId).catch(() => undefined));
    await Promise.any(issued);
    await server.kill();
    const tokens = await Promise.all(issued);
    expect(tokens.some((token) => token !== undefined)).toBe(true);

    const restarted = await startControlServer({ ...environment, RALLAR_BLACK_BOX_STORAGE_DIR: server.storageDir });
    try {
        for (const [index, token] of tokens.entries()) {
            if (token !== undefined) {
                expect(await joinRun(restarted.baseUrl, agentIds[index]!, token)).toBe('accepted');
            }
        }
    }
    finally {
        await restarted.stop();
    }
});

test('a run token outlives a kill when a command had created its run', async () => {
    expect(await canBindLoopback()).toBe(true);
    const server = await startControlServer(environment);
    await issueRunToken(server.baseUrl, 'earlier-run', 'agent');
    const commands = await fetch(`${server.baseUrl}/runs/run/commands`, {
        method: 'POST',
        headers: adminHeaders(),
        body: JSON.stringify({ agentIds: ['agent'], command: { kind: 'health' } })
    });
    expect(commands.status).toBe(202);
    const token = await issueRunToken(server.baseUrl, 'run', 'agent');
    await server.kill();

    const restarted = await startControlServer({ ...environment, RALLAR_BLACK_BOX_STORAGE_DIR: server.storageDir });
    try {
        expect(await joinRun(restarted.baseUrl, 'agent', token)).toBe('accepted');
    }
    finally {
        await restarted.stop();
    }
});

test('a deleted run stays deleted after a kill, and its run token does nothing', async () => {
    expect(await canBindLoopback()).toBe(true);
    const server = await startControlServer(environment);
    const token = await issueRunToken(server.baseUrl, 'run', 'agent');
    const deleted = await fetch(`${server.baseUrl}/runs/run`, { method: 'DELETE', headers: adminHeaders() });
    expect(deleted.status).toBe(200);
    await server.kill();

    const restarted = await startControlServer({ ...environment, RALLAR_BLACK_BOX_STORAGE_DIR: server.storageDir });
    try {
        expect((await fetch(`${restarted.baseUrl}/runs/run`)).status).toBe(404);
        expect(await joinRun(restarted.baseUrl, 'agent', token)).toEqual(REFUSED);
    }
    finally {
        await restarted.stop();
    }
});

test('no run token is issued when its run cannot be saved', async () => {
    expect(await canBindLoopback()).toBe(true);
    const server = await startControlServer(environment);
    try {
        await rm(server.storageDir, { recursive: true });
        await writeFile(server.storageDir, 'no directory');

        const answer = await postRunTokenRequest(server.baseUrl, 'run', 'agent', 60_000);

        expect(answer.status).toBe(503);
    }
    finally {
        await server.stop();
    }
});

test('a run id that cannot be decoded names no run', async () => {
    expect(await canBindLoopback()).toBe(true);
    const server = await startControlServer(environment);
    try {
        const answer = await fetch(`${server.baseUrl}/runs/%ff/reset`, { method: 'POST' });

        expect([answer.status, await answer.json()]).toEqual([404, { error: 'Not found.' }]);
        const cancelled = await fetch(`${server.baseUrl}/distributed-runs/%ff/cancel`, { method: 'POST', headers: adminHeaders() });
        expect(cancelled.status).toBe(404);
    }
    finally {
        await server.stop();
    }
});

test('a deletion that cannot be saved is not answered as done', async () => {
    expect(await canBindLoopback()).toBe(true);
    const server = await startControlServer(environment);
    try {
        await issueRunToken(server.baseUrl, 'run', 'agent');
        await issueRunToken(server.baseUrl, 'later-run', 'agent');
        await rm(server.storageDir, { recursive: true });
        await writeFile(server.storageDir, 'no directory');

        const deleted = await fetch(`${server.baseUrl}/runs/run`, { method: 'DELETE', headers: adminHeaders() });
        const cleaned = await fetch(`${server.baseUrl}/retention/cleanup`, { method: 'POST', headers: adminHeaders() });

        expect([deleted.status, cleaned.status]).toEqual([503, 503]);
    }
    finally {
        await server.stop();
    }
});

test('a run token lasts a day at most', async () => {
    expect(await canBindLoopback()).toBe(true);
    const server = await startControlServer(environment);
    try {
        const answer = await postRunTokenRequest(server.baseUrl, 'run', 'agent', Number.MAX_SAFE_INTEGER);
        const token = await answer.json() as { readonly issuedAtEpochMs: number; readonly expiresAtEpochMs: number; };

        expect(token.expiresAtEpochMs - token.issuedAtEpochMs).toBe(86_400_000);
    }
    finally {
        await server.stop();
    }
});

test('a run token does nothing to a later run of the same name', async () => {
    expect(await canBindLoopback()).toBe(true);
    const server = await startControlServer(environment);
    try {
        const token = await issueRunToken(server.baseUrl, 'run', 'agent');
        await fetch(`${server.baseUrl}/runs/run`, { method: 'DELETE', headers: adminHeaders() });
        expect(await joinRun(server.baseUrl, 'agent', token)).toEqual(REFUSED);

        const laterToken = await issueRunToken(server.baseUrl, 'run', 'agent');
        expect(await joinRun(server.baseUrl, 'agent', token)).toEqual(REFUSED);
        expect(await joinRun(server.baseUrl, 'agent', laterToken)).toBe('accepted');
    }
    finally {
        await server.stop();
    }
});

async function issueRunToken(baseUrl: string, runId: string, agentId: string): Promise<string> {
    const response = await postRunTokenRequest(baseUrl, runId, agentId, 60_000);
    expect(response.status).toBe(201);
    return (await response.json() as { readonly token: string; }).token;
}

function postRunTokenRequest(baseUrl: string, runId: string, agentId: string, ttlMs: number): Promise<Response> {
    return fetch(`${baseUrl}/runs/${runId}/agents/${agentId}/tokens`, {
        method: 'POST',
        headers: adminHeaders(),
        body: JSON.stringify({ ttlMs })
    });
}

/** Registers as an agent of the run `run`; the server answers a refused registration by closing the socket. */
async function joinRun(
    baseUrl: string,
    agentId: string,
    token: string
): Promise<'accepted' | Readonly<{ code: number; reason: string; }>> {
    const socket = new WebSocket(`${baseUrl.replace(/^http/, 'ws')}/control`);
    await waitForSocketOpen(socket);
    const closed = waitForSocketClose(socket).then(({ code, reason }) => ({ code, reason }));
    const atEpochMs = Date.now();
    socket.send(JSON.stringify({
        kind: 'register',
        protocolVersion: 1,
        runId: 'run',
        agentId,
        token,
        atEpochMs,
        identity: { sessionLabel: agentId, updatedAtEpochMs: atEpochMs },
        resume: { completedCommandIds: [] }
    }));
    const answer = await Promise.race([closed, waitForAgentConnection(baseUrl, agentId)]);
    socket.close();
    await closed;
    return answer;
}

async function waitForAgentConnection(baseUrl: string, agentId: string): Promise<'accepted'> {
    while (true) {
        const response = await fetch(`${baseUrl}/runs/run`);
        const run = response.ok
            ? await response.json() as { readonly agents: readonly { readonly agentId: string; readonly connected: boolean; }[]; }
            : undefined;
        if (run?.agents.some((agent) => agent.agentId === agentId && agent.connected)) {
            return 'accepted';
        }
        await Bun.sleep(20);
    }
}
