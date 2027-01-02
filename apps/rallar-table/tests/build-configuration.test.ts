import { resolveConfig } from 'vite';
import { afterEach, expect, it, vi } from 'vitest';

const app = new URL('..', import.meta.url).pathname;

afterEach(() => vi.unstubAllEnvs());

function resolve(command: 'build' | 'serve') {
    return resolveConfig({ root: app, configFile: app + 'vite.config.ts', logLevel: 'silent' }, command);
}

it('stops a build with Find nearby that has no address for the API', async () => {
    vi.stubEnv('VITE_TABLE_NEARBY', 'true');
    vi.stubEnv('TABLE_API_TARGET', undefined);
    await expect(resolve('build')).rejects.toThrow('Set TABLE_API_TARGET');
    await expect(resolve('serve')).resolves.toBeDefined();

    vi.stubEnv('TABLE_API_TARGET', 'https://api.synthetic.invalid');
    const config = await resolve('build');
    expect(config.define?.['import.meta.env.TABLE_NEARBY_API']).toBe('"https://api.synthetic.invalid"');
});

it('builds without an address when Find nearby is off', async () => {
    vi.stubEnv('VITE_TABLE_NEARBY', 'false');
    vi.stubEnv('TABLE_API_TARGET', undefined);
    await expect(resolve('build')).resolves.toBeDefined();
});
