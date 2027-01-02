// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

const roomRef = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'room' };

afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
});

it.each([
    { built: 'with', setting: 'true', shown: 'Let people nearby find this table' },
    { built: 'without', setting: 'false', shown: '' }
])('a page built $built Find nearby shows a host "$shown"', async ({ setting, shown }) => {
    vi.stubEnv('VITE_TABLE_NEARBY', setting);
    const { TableNearbyHost } = await import('../../src/game-night/gathering/table-nearby-host.tsx');
    const host = document.createElement('main');
    host.innerHTML = renderToStaticMarkup(<TableNearbyHost roomRef={roomRef} subject="table" />);
    expect(host.querySelector('button')?.textContent ?? '').toBe(shown);
});
