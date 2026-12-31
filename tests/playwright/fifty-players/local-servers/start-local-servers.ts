import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';

/** The line the servers print once every page can be opened. */
export const LOCAL_SERVERS_READY = 'fifty-players servers are ready';

/**
 * Starts the API and the pages in a Bun process of their own, since the cluster code reads its ports from its
 * process's words. The replica links listen 100 ports above each API process.
 */
export async function startLocalServers(): Promise<AsyncDisposable> {
    const servers = spawn('bun', [
        'run',
        'tests/playwright/fifty-players/local-servers/run-local-servers.mts',
        '--backend=postgres',
        '--port=19480',
        '--secondary-port=19481',
        '--tertiary-port=19482',
        '--artifact-dir=tmp/fifty-players-servers'
    ], { stdio: ['pipe', 'pipe', 'inherit'] });
    const exited = once(servers, 'exit');
    await new Promise<void>((resolve, reject) => {
        createInterface(servers.stdout).on('line', (line) => {
            if (line === LOCAL_SERVERS_READY) {
                resolve();
            }
        });
        void exited.then(() => reject(new Error('The local servers ended before they were ready.')));
    });
    return {
        async [Symbol.asyncDispose]() {
            servers.stdin.end();
            await exited;
        }
    };
}
