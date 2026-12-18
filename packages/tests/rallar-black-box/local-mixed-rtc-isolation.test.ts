import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';

const playwrightCli = createRequire(import.meta.url).resolve('@playwright/test/cli');

it.each(['postgres', 'pglite-file', 'pglite-memory'])('checks inherited %s before local mixed RTC server startup', (backend) => {
    const discovery = spawnSync(process.execPath, [
        playwrightCli,
        'test',
        '--list',
        '--config',
        'apps/rallar-black-box/playwright.full-stack.config.ts',
        'full-stack-local-mixed-rtc.spec.ts'
    ], {
        encoding: 'utf8',
        env: {
            PATH: process.env.PATH,
            RALLAR_BLACK_BOX_FULL_STACK: '1',
            RALLAR_BLACK_BOX_LOCAL_MIXED_RTC: '1',
            RALLAR_BLACK_BOX_API_MODE: 'memory',
            RALLAR_ICE_MODE: 'local',
            RALLAR_SQL_BACKEND: backend
        }
    });
    if (backend === 'pglite-memory') {
        expect(discovery.status).toBe(0);
    }
    else {
        expect(discovery.status).toBe(1);
        expect(discovery.stderr.includes('Local mixed RTC requires the memory stack')).toBe(true);
    }
});
