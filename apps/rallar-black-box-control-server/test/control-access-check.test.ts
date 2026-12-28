import { expect, test } from 'bun:test';

import { ADMIN_TOKEN, adminHeaders, canBindLoopback, startControlServer } from './support/control-api-test-server.ts';

const ACCESS_CHECK = new URL('../../../scripts/hosted-rallar/controller/rallar-control-server.sh', import.meta.url).pathname;

async function checkAccess(baseUrl: string, token: string): Promise<string> {
    const check = Bun.spawn(['bash', '-c', 'source "$1"; if check_rallar_operator_token; then echo accepted; else echo failed; fi', 'bash', ACCESS_CHECK], {
        env: {
            PATH: process.env.PATH,
            NO_PROXY: '127.0.0.1',
            RALLAR_CONTROL_ENV_FILE: '/dev/null',
            RALLAR_CONTROL_HTTP_URL: baseUrl,
            RALLAR_BLACK_BOX_ADMIN_TOKEN: token
        },
        stdout: 'pipe'
    });
    return await new Response(check.stdout).text();
}

test('the access check answers for the key whatever the server stores, and changes none of it', async () => {
    if (!(await canBindLoopback())) {
        return;
    }
    const server = await startControlServer({ RALLAR_BLACK_BOX_ADMIN_TOKEN: ADMIN_TOKEN, RALLAR_BLACK_BOX_RETENTION_MAX_RUNS: '1' });
    try {
        const post = (path: string, body: object) => fetch(server.baseUrl + path, { method: 'POST', headers: adminHeaders(), body: JSON.stringify(body) });
        const command = { kind: 'http.request', request: { path: '/', body: Array.from({ length: 150_000 }, () => 0) } };
        await post('/runs/older/agents/agent/commands', { command });
        await Bun.sleep(5);
        await post('/runs/newer/agents/agent/commands', { command: { kind: 'health' } });
        const readRuns = async () => await (await fetch(`${server.baseUrl}/runs`, { headers: adminHeaders() })).text();
        const runs = await readRuns();
        // An operator's preview of a cleanup is refused for a store of this size.
        expect((await post('/retention/cleanup?dryRun=true', {})).status).toBe(413);

        expect(await checkAccess(server.baseUrl, ADMIN_TOKEN)).toBe(
            'The control server accepts the key (HTTP 401 without a key, HTTP 400 with it). It does not expire.\naccepted\n'
        );
        expect(await checkAccess(server.baseUrl, 'wrong')).toBe(
            'The control server refuses the key (HTTP 401 without a key, HTTP 401 with it).\nfailed\n'
        );

        expect(await readRuns()).toBe(runs);
    }
    finally {
        await server.stop();
    }
});
