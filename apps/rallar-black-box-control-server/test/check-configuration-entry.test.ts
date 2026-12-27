import { describe, expect, it } from 'bun:test';

async function checkConfiguration(environment: Readonly<Record<string, string>>) {
    const check = Bun.spawn(['bun', 'run', 'src/check-configuration.ts'], {
        cwd: new URL('../', import.meta.url).pathname,
        env: { PATH: process.env.PATH, ...environment },
        stdout: 'pipe',
        stderr: 'pipe'
    });
    const stderr = await new Response(check.stderr).text();
    return { exitCode: await check.exited, stderr };
}

describe('the configuration check as the rollout runs it', () => {
    it('accepts a configuration the server starts with', async () => {
        expect(await checkConfiguration({})).toEqual({ exitCode: 0, stderr: '' });
    });

    it.each([
        { variable: 'RALLAR_BLACK_BOX_SNAPSHOT_FLUSH_INTERVAL_MS', value: '0', named: 'RALLAR_BLACK_BOX_SNAPSHOT_FLUSH_INTERVAL_MS' },
        { variable: 'RALLAR_PRODUCTION_HARDENING', value: 'true', named: 'RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET' }
    ])('exits 1 and names $named for $variable=$value', async ({ variable, value, named }) => {
        const check = await checkConfiguration({ [variable]: value });

        expect(check.exitCode).toBe(1);
        expect(check.stderr).toContain(named);
    });
});
