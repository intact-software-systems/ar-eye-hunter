import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import {
    applyHeartbeatObservation,
    bindHeartbeatQuery,
    installHeartbeatObservation,
    observeHeartbeatTiming
} from '../../../apps/rallar-black-box/scripts/postgres-observation/heartbeat/observe-heartbeats.ts';

const prefix = 'http://localhost/api/state/apps/private/workspaces/private/';
const session = prefix + 'clients/private/instances/private/sessions/private/heartbeat/requests/private';
const group = prefix + 'groups/private/sessions/private/heartbeat/requests/private';

it('attributes phases to overlapping heartbeat requests and drops private and late observations', async ({ onTestFinished }) => {
    const directory = mkdtempSync(join(tmpdir(), 'heartbeat-'));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    const first = Promise.withResolvers<Response>();
    const queries: ReturnType<typeof bindHeartbeatQuery>[] = [];
    const host = {
        fetch(request: Request, _server: object): Response | Promise<Response> {
            if (request.method === 'GET') {
                return new Response();
            }
            if (request.url === session) {
                queries.push(bindHeartbeatQuery());
                return first.promise;
            }
            queries[0]?.('query-pre-send', 39);
            observeHeartbeatTiming(
                JSON.stringify({
                    type: 'rallar.timing',
                    component: 'app-inbox-phase',
                    operation: 'enqueue',
                    durationMs: 17,
                    status: 'ok',
                    atEpochMs: 123,
                    requestId: 'private'
                })
            );
            observeHeartbeatTiming('private');
            throw new Error('private');
        }
    };
    applyHeartbeatObservation(host, directory);
    expect(host.fetch(new Request(session), {})).toBeInstanceOf(Response);
    const controller = new AbortController();
    const pending = host.fetch(new Request(session, { method: 'POST', signal: controller.signal }), {});
    controller.abort();
    await expect(host.fetch(new Request(group, { method: 'POST' }), {})).rejects.toThrow('private');
    first.resolve(new Response(null, { status: 401 }));
    expect((await pending).status).toBe(401);
    queries[0]?.('transaction-held', 999);
    const output = readFileSync(join(directory, 'heartbeat.jsonl'), 'utf8');
    expect(output).not.toContain('private');
    expect(output.trim().split('\n').map((line) => JSON.parse(line))).toMatchObject([
        { kind: 'started', scope: 'session', ordinal: 1 },
        { kind: 'started', scope: 'group', ordinal: 2 },
        { kind: 'phase', operation: 'query-pre-send', durationMs: 39, ordinal: 1 },
        { kind: 'phase', operation: 'enqueue', durationMs: 17, ordinal: 2 },
        { kind: 'finished', status: 0, aborted: false, ordinal: 2 },
        { kind: 'finished', status: 401, aborted: true, ordinal: 1 }
    ]);
});

it('journals a held request before its timer resolves', async ({ onTestFinished }) => {
    const directory = mkdtempSync(join(tmpdir(), 'heartbeat-'));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    const hold = Promise.withResolvers<void>();
    const host = {
        fetch(_request: Request, _server: object): Response | Promise<Response> {
            return new Response();
        }
    };
    applyHeartbeatObservation(host, directory, () => hold.promise);
    const pending = host.fetch(new Request(group, { method: 'POST' }), {});
    const rows = () => readFileSync(join(directory, 'heartbeat.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    expect(rows()).toMatchObject([{ kind: 'started', ordinal: 1 }, { kind: 'selected', ordinal: 1 }]);
    hold.resolve();
    await pending;
    expect(rows().slice(2)).toMatchObject([{ kind: 'phase', operation: 'before-handler', ordinal: 1 }, { kind: 'finished', ordinal: 1, status: 200 }]);
});

it('observes the API server alone in a process that opens the replica links\' server first', async ({ onTestFinished }) => {
    const directory = mkdtempSync(join(tmpdir(), 'heartbeat-'));
    const log = console.info;
    vi.stubGlobal('Bun', { serve: (options: object) => options });
    onTestFinished(() => {
        vi.unstubAllGlobals();
        console.info = log;
        rmSync(directory, { recursive: true, force: true });
    });
    const toHost = (port: number) => ({ port, fetch: () => new Response() });
    const links = toHost(18881);
    const api = toHost(18781);
    const { fetch: linksFetch } = links;
    installHeartbeatObservation(directory, api.port);
    const { serve }: { serve(options: object): object; } = Reflect.get(globalThis, 'Bun');

    serve(links);
    serve(api);

    expect(links.fetch).toBe(linksFetch);
    await Reflect.apply(api.fetch, api, [new Request(session, { method: 'POST' }), {}]);
    expect(readFileSync(join(directory, 'heartbeat.jsonl'), 'utf8')).toContain('"scope":"session"');
});
