import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** Whether the full-stack configuration takes a server it finds running, for each server it starts. */
async function readServerReuse(): Promise<readonly (boolean | undefined)[]> {
    const { default: config } = await import('../../../apps/rallar-black-box/playwright.full-stack.config.ts');
    return [config.webServer ?? []].flat().map(({ reuseExistingServer }) => reuseExistingServer);
}

beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('CI', undefined);
    vi.stubEnv('RALLAR_BLACK_BOX_FULL_STACK', '1');
    vi.stubEnv('RALLAR_BLACK_BOX_API_MODE', 'memory');
});

afterEach(() => {
    vi.unstubAllEnvs();
});

it('takes the pages and the control server it finds running on a developer\'s machine, and never an in-memory API', async () => {
    vi.stubEnv('RALLAR_BLACK_BOX_ALM_SEVERE_CONDITION', undefined);

    expect(await readServerReuse()).toEqual([false, true, true]);
});

it('starts its own API, pages and control server for a severe-environment run, whose record names their commit', async () => {
    vi.stubEnv('RALLAR_BLACK_BOX_ALM_SEVERE_CONDITION', 'good');
    vi.stubEnv('RALLAR_BLACK_BOX_API_MODE', 'postgres');

    expect(await readServerReuse()).toEqual([false, false, false]);
});
