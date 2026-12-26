import { defineConfig } from '@playwright/test';
import path from 'node:path';

import captureConfig from '../playwright.config.ts';
import { API_PORTS, PROXY_URL, STATS_PORTS } from './compression-ports.ts';
import { SOCKET_COMPRESSION_MODES, type SocketCompressionMode } from './socket-compression-modes.ts';

const root = path.resolve(import.meta.dirname, '../../../../..');
const [, grumpyTown, roomPage] = captureConfig.webServer as { env?: Record<string, string>; }[];

/** One worker, so that no mode shares the machine with another. Runs by hand, never in CI. */
export default defineConfig({
    ...captureConfig,
    testDir: import.meta.dirname,
    testMatch: 'trial-*.ts',
    outputDir: path.join(root, 'tmp/perf/wire/playwright-compression'),
    workers: 1,
    fullyParallel: false,
    webServer: [
        ...(Object.keys(SOCKET_COMPRESSION_MODES) as SocketCompressionMode[]).map((mode) => ({
            command: 'npm --workspace grumpy-town run start:rallar',
            cwd: root,
            url: `http://localhost:${API_PORTS[mode]}/api/config`,
            env: {
                GRUMPY_TOWN_RALLAR_PORT: String(API_PORTS[mode]),
                GRUMPY_TOWN_RALLAR_PUBLIC_URL: PROXY_URL,
                RALLAR_LOGIN_USER_RATE_LIMIT: '1000',
                BUN_OPTIONS: `--preload=${path.join(import.meta.dirname, 'preload-socket-compression.ts')}`,
                WIRE_TRIAL_MODE: mode,
                WIRE_TRIAL_STATS_PORT: String(STATS_PORTS[mode])
            },
            timeout: 60_000
        })),
        { ...grumpyTown, env: { VITE_RALLAR_API_BASE_URL: PROXY_URL } },
        roomPage
    ] as never
});
