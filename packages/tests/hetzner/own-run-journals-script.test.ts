import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { computeLoginTiming } from '../../shared-test/rallar-bb-test/distributed-run-performance/compute-login-timing.ts';
import type { ApiJsonObject } from '../../shared/api/api-json-value.ts';
import { runOwnedTestProcess } from './owned-test-process.ts';

const exportScriptPath = path.resolve(__dirname, '../../../scripts/hosted-rallar/controller/22-export-own-run-journals.sh');
/** As the workflow names the room of a run that has one of its own. */
const room = `hetzner-run-${'a'.repeat(64)}`;
const environment = {
    RALLAR_DISTRIBUTED_RUN_ID: 'dist-gh-1-1',
    RALLAR_BLACK_BOX_RUN_ID: 'gh-1-1',
    RALLAR_BLACK_BOX_ROOM_ID: room
};
/** The user that the worker registers for this room. */
const ownUser = `controller-01-${createHash('sha256').update(room).digest('hex').slice(0, 12)}`;

const ownTrace = '11111111-1111-4111-8111-111111111111';
const strangerTrace = '22222222-2222-4222-8222-222222222222';

function toLine(message: string | object): string {
    return `2026-12-26T17:00:00+0000 host rallar-api-v1-2[42]: ${typeof message === 'string' ? message : JSON.stringify(message)}`;
}

function toRequestLine(traceId: string, fields: object = {}): string {
    return toLine({ component: 'http', operation: 'request', requestId: traceId, traceId, ...fields, type: 'rallar.timing' });
}

const kept = {
    ownRequest: toRequestLine(ownTrace, { path: '/api/x', details: { clientId: ownUser } }),
    ownPhase: toLine({ component: 'app-inbox-phase', operation: 'transaction', traceId: ownTrace, type: 'rallar.timing' }),
    ownText: toLine(`Authorised WebSocket connect of ${ownUser} failed`),
    sample: toLine({ component: 'runtime', operation: 'event-loop-lag', durationMs: 1000, details: { maxLagMs: 3, p50LagMs: 1, sampleCount: 99 } })
};
const dropped = [
    toRequestLine(strangerTrace, { details: { clientId: 'alice' } }),
    toLine({ component: 'app-inbox-phase', operation: 'transaction', traceId: strangerTrace }),
    // The same agent name in the room of another run, and a run and a room whose names only begin alike.
    toRequestLine(strangerTrace, { details: { clientId: 'controller-01-ba9876543210' } }),
    toLine(`Room ${room}.2 has no live holder`),
    toLine('Could not send WS NACK to alice for message-1'),
    toLine('Websocket client disconnected: alice'),
    toLine({ component: 'runtime', operation: 'other', owner: 'alice' }),
    toLine({ event: 'something', owner: 'alice' }),
    '    at connect (alice.ts:1:1)'
];

async function exportJournals(context: TestContext, apiJournal: readonly string[], overrides: Readonly<Record<string, string>> = {}) {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-own-journals-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    await writeFile(path.join(directory, 'api.log'), apiJournal.join('\n') + '\n');
    await writeFile(
        path.join(directory, 'journalctl'),
        `#!/usr/bin/env bash\nif [[ "$*" == *black-box-control* ]]; then echo '${controlLine}'; else cat '${directory}/api.log'; fi\n`,
        { mode: 0o755 }
    );
    const output = path.join(directory, 'operation');
    const { stdout } = await runOwnedTestProcess(context, {
        executable: 'bash',
        args: [exportScriptPath, '--since', '@1700000000', '--output-dir', output],
        options: {
            env: { PATH: `${directory}:${process.env.PATH}`, RALLAR_RUN_JOURNAL_DIR: path.join(directory, 'full'), ...environment, ...overrides }
        }
    });
    return { directory, output, stdout };
}

const controlLine = toLine('Could not append control artifact JSONL for gh-1-1');

describe('Hetzner own run journals script', () => {
    it('publishes the lines of the run and of the process, and none of another run or person', async (context) => {
        const { directory, output, stdout } = await exportJournals(context, [
            dropped[0]!,
            kept.ownRequest,
            ...dropped.slice(1),
            kept.ownPhase,
            kept.ownText,
            kept.sample
        ]);

        expect((await readdir(output)).sort()).toEqual(['api-journal.log', 'control-journal.log']);
        expect((await readFile(path.join(output, 'api-journal.log'), 'utf8')).trim().split('\n')).toEqual(Object.values(kept));
        expect(await readFile(path.join(output, 'control-journal.log'), 'utf8')).toBe(controlLine + '\n');
        expect(stdout).toContain('api-journal.log: 4 of 13 lines are the run\'s');
        const full = path.join(directory, 'full');
        expect((await stat(full)).mode & 0o777).toBe(0o700);
        expect(await readFile(path.join(full, 'dist-gh-1-1/api-journal.log'), 'utf8')).toContain('alice');
    });

    it('publishes of a service\'s failure that it failed, without the error', async (context) => {
        const { output } = await exportJournals(context, [toLine('Presence expiry reconciliation failed: Error: no lease for alice')]);

        expect(await readFile(path.join(output, 'api-journal.log'), 'utf8')).toBe(
            toLine('Presence expiry reconciliation failed [the rest is on the host]') + '\n'
        );
    });

    it('keeps of a line that only shares the trace of the run what names nobody', async (context) => {
        const stranger = toLine({
            component: 'client-state-service',
            operation: 'commit',
            principalId: 'alice',
            path: '/clients/alice',
            traceId: ownTrace,
            details: { clientId: 'alice', statements: 3 },
            durationMs: 2
        });

        const { output } = await exportJournals(context, [kept.ownRequest, stranger]);

        expect((await readFile(path.join(output, 'api-journal.log'), 'utf8')).trim().split('\n')).toEqual([
            kept.ownRequest,
            toLine({ component: 'client-state-service', operation: 'commit', traceId: ownTrace, details: { statements: 3 }, durationMs: 2 })
        ]);
    });

    it('publishes no id of a request or trace that can hold a name', async (context) => {
        const { output } = await exportJournals(context, [
            kept.ownRequest,
            toLine({
                component: 'app-inbox-handler',
                requestId: 'expire-client-sessions:1:principal=alice',
                traceId: ownTrace,
                operation: ['alice'],
                status: 'alice'
            })
        ]);

        expect(await readFile(path.join(output, 'api-journal.log'), 'utf8')).toBe(
            `${kept.ownRequest}\n${toLine({ component: 'app-inbox-handler', traceId: ownTrace })}\n`
        );
    });

    it('keeps of a line that names only the room of the run what names nobody', async (context) => {
        const { output } = await exportJournals(context, [
            toLine({ component: 'http', path: `/groups/${room}`, details: { clientId: 'alice' }, durationMs: 5 }),
            toLine(`Room ${room} member alice refused`)
        ]);

        expect(await readFile(path.join(output, 'api-journal.log'), 'utf8')).toBe(toLine({ component: 'http', details: {}, durationMs: 5 }) + '\n');
    });

    it('keeps the sign-ins of the run for the login figures', async (context) => {
        const phases = { ingressMs: 1, lookupMs: 1, admissionMs: 1, verificationMs: 1, sessionIssueMs: 1, responseMs: 1, otherMs: 0 };
        const { output } = await exportJournals(context, [
            toLine({ component: 'app-inbox-phase', traceId: ownTrace, details: { contextId: ownUser } }),
            toLine({ component: 'auth', operation: 'login', traceId: ownTrace, httpStatus: 200, status: 'ok', durationMs: 6, details: phases }),
            toLine({
                component: 'http',
                operation: 'request',
                method: 'POST',
                path: `/api/auth/login/requests/${strangerTrace}`,
                requestId: strangerTrace,
                traceId: ownTrace,
                httpStatus: 200,
                status: 'ok',
                durationMs: 6
            })
        ]);

        const records = (await readFile(path.join(output, 'api-journal.log'), 'utf8')).trim().split('\n')
            .map((line) => JSON.parse(line.slice(line.indexOf('{'))) as ApiJsonObject);
        expect(computeLoginTiming(records)).toMatchObject({ httpPosts: 1, paired: 1, incompleteTraces: 0 });
    });

    it('does not take a request without an id for one of the run', async (context) => {
        const { output } = await exportJournals(context, [
            toLine({ component: 'http', requestId: '', clientId: ownUser }),
            toLine({ component: 'http', requestId: '', durationMs: 7 })
        ]);

        expect((await readFile(path.join(output, 'api-journal.log'), 'utf8')).trim().split('\n')).toHaveLength(1);
    });

    it('finds its lines by neither a room that others use nor a run id that somebody typed', async (context) => {
        const { output } = await exportJournals(
            context,
            [
                toRequestLine(strangerTrace, { groupId: 'hetzner-headless-room', details: { clientId: 'alice' } }),
                toLine('Distributed run dist-request has no agents')
            ],
            { RALLAR_BLACK_BOX_ROOM_ID: 'hetzner-headless-room', RALLAR_BLACK_BOX_RUN_ID: 'request', RALLAR_DISTRIBUTED_RUN_ID: 'dist-request' }
        );

        expect(await readFile(path.join(output, 'api-journal.log'), 'utf8')).toBe(toLine('Distributed run dist-request has no agents') + '\n');
    });

    it('leaves no journal of an earlier export when it fails', async (context) => {
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-own-journals-failed-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        await writeFile(path.join(directory, 'api-journal.log'), 'alice\n');
        await writeFile(path.join(directory, 'journalctl'), '#!/usr/bin/env bash\nexit 1\n', { mode: 0o755 });

        const exporting = runOwnedTestProcess(context, {
            executable: 'bash',
            args: [exportScriptPath, '--since', '@1700000000', '--output-dir', directory],
            options: { env: { PATH: `${directory}:${process.env.PATH}`, RALLAR_RUN_JOURNAL_DIR: path.join(directory, 'full'), ...environment } }
        });

        await expect(exporting).rejects.toMatchObject({ code: 1 });
        expect(await readdir(directory)).not.toContain('api-journal.log');
    });

    it.for(['Alice Smith failed', 'Could not send WS NACK to alice failed'])(
        'publishes nothing of "%s", which is no failure it knows',
        async (text, context) => {
            const { output } = await exportJournals(context, [toLine(text)]);

            expect(await readFile(path.join(output, 'api-journal.log'), 'utf8')).toBe('');
        }
    );

    it('exports nothing when it does not know the run', async (context) => {
        await expect(exportJournals(context, [kept.sample], { RALLAR_BLACK_BOX_ROOM_ID: '' })).rejects.toMatchObject({
            code: 2,
            stderr: 'Missing required value: RALLAR_BLACK_BOX_ROOM_ID\n'
        });
    });
});
