import { expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The local API of Cards with a database that survives a restart. */
export class LocalApi {
    private process: ChildProcess | undefined;
    private readonly key = randomBytes(32).toString('hex');
    private readonly directory = mkdtempDisposableSync(join(tmpdir(), 'rallar-hearts-'));

    async dispose() {
        await this.stop();
        this.directory.remove();
    }

    async start() {
        const child = spawn('bun', ['run', '--no-env-file', '../rallar-game-night/mixed/serve-night.ts'], {
            env: {
                ...process.env,
                RALLAR_SQL_BACKEND: 'pglite-file',
                RALLAR_AUTH_CREDENTIAL_SECRET: this.key,
                RALLAR_PGLITE_DATA_DIR: this.directory.path
            },
            stdio: 'ignore'
        });
        this.process = child;
        await expect.poll(async () => {
            if (child.exitCode !== null) {
                throw new Error('The local API exited');
            }
            return fetch('http://127.0.0.1:18381/api/config').then((response) => response.ok, () => false);
        }, { timeout: 60000 }).toBe(true);
    }

    async restart() {
        await this.stop();
        await this.start();
    }

    private async stop() {
        const child = this.process;
        if (child && child.exitCode === null && child.signalCode === null) {
            const stopped = once(child, 'exit');
            child.kill('SIGTERM');
            await stopped;
        }
    }
}
