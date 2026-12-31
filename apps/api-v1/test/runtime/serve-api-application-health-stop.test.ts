import { expect, test } from 'bun:test';

const API_ROOT = new URL('../..', import.meta.url).pathname;
const TEST_TIMEOUT_MS = 60_000;

interface HealthStop {
    readonly exitCode: number;
    readonly waitingRequest: 'answered' | 'closed';
    readonly errors: string;
}

/** The real process of `health-stop-child.ts`, from the failure of its delivery to its exit. */
async function readHealthStop(
    reason: 'lease-lost' | 'database-unreachable',
    databaseClose: 'succeeds' | 'fails' | 'hangs',
    deadlineMs: number
): Promise<HealthStop> {
    const child = Bun.spawn({
        cmd: [process.execPath, '--no-env-file', 'run', 'test/runtime/health-stop-child.ts', reason, databaseClose, String(deadlineMs)],
        cwd: API_ROOT,
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
        env: { PATH: process.env['PATH'] ?? '' }
    });
    try {
        const errors = new Response(child.stderr).text();
        const port = await readListenedPort(child.stdout);
        const waitingRequest = await fetch(`http://127.0.0.1:${port}/waits`).then(
            () => 'answered' as const,
            () => 'closed' as const
        );
        return { exitCode: await child.exited, waitingRequest, errors: await errors };
    }
    finally {
        child.kill('SIGKILL');
    }
}

async function readListenedPort(stream: ReadableStream<Uint8Array>): Promise<number> {
    const decoder = new TextDecoder();
    let text = '';
    // The child writes nothing that matters after its port, and little enough to stay in the pipe.
    for await (const chunk of stream) {
        text += decoder.decode(chunk, { stream: true });
        const listening = /Listening on (\d+)\./u.exec(text);
        if (listening !== null) {
            return Number(listening[1]);
        }
    }
    throw new Error(`The API exited before reporting its port:\n${text}`);
}

test('an API that lost its delivery lease closes a request that still waits and exits 0', async () => {
    const stop = await readHealthStop('lease-lost', 'succeeds', 60_000);

    expect(stop.errors).toContain('RTC topology delivery health failed; stopping API process:');
    expect(stop).toMatchObject({ exitCode: 0, waitingRequest: 'closed' });
}, TEST_TIMEOUT_MS);

test('a health stop with a failed step names the step and exits 1', async () => {
    const stop = await readHealthStop('lease-lost', 'fails', 60_000);

    expect(stop.errors).toContain('RTC topology delivery shutdown step background-tasks failed:');
    expect(stop).toMatchObject({ exitCode: 1, waitingRequest: 'closed' });
}, TEST_TIMEOUT_MS);

test('a health stop that does not finish exits 1 at the deadline and says so', async () => {
    const stop = await readHealthStop('lease-lost', 'hangs', 1_000);

    expect(stop.errors).toContain('The server did not stop within 1000 ms; exiting.');
    expect(stop.exitCode).toBe(1);
}, TEST_TIMEOUT_MS);

test('an API that stops because its database cannot be reached waits 5 s at most for it', async () => {
    const stop = await readHealthStop('database-unreachable', 'hangs', 60_000);

    expect(stop.errors).toContain('The server did not stop within 5000 ms; exiting.');
    expect(stop.exitCode).toBe(1);
}, 30_000);
