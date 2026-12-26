import { describe, expect, it } from 'bun:test';

const servers = ['api-v1', 'relic-hunter-server-v1', 'ar-eye-hunter-server-v1'];

describe('the configuration check as the rollout runs it', () => {
    it.each(servers)('exits 1 with the reason when %s refuses its configuration', async (app) => {
        const check = Bun.spawn(['bun', 'run', 'src/check-configuration.ts'], {
            cwd: new URL(`../../../${app}/`, import.meta.url).pathname,
            env: { PATH: process.env.PATH, RALLAR_API_CONFIGURATION_PROFILE: 'prod', PORT: 'no-port' },
            stdout: 'pipe',
            stderr: 'pipe'
        });
        const stderr = await new Response(check.stderr).text();
        expect(await check.exited).toBe(1);
        expect(stderr).toContain('(PORT)');
    });
});
