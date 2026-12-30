// @vitest-environment happy-dom
import { SessionSeriesPanel } from '@shared-react/session-series-panel.tsx';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); history.replaceState(null, '', '/'); });

it('opens the public season invitation without signing in and offers a distinct booking link for each active date', async () => {
    const scope = { applicationId: 'game', workspaceId: 'club' };
    history.replaceState(null, '', '/?series=spring');
    const dates = ['2027-05-01', '2027-05-08', '2027-05-15'];
    vi.stubGlobal('fetch', async () => Response.json({
        seriesId: 'spring', revision: 1, displayName: 'Club Saturdays', capacity: 2, liveStandby: true,
        schedule: { firstDate: dates[0], endDate: dates[2], localTime: '18:00', timeZone: 'Europe/Oslo' },
        occurrences: dates.map((localDate, index) => ({ ordinal: index + 1, roomRef: { ...scope, groupId: 'week-' + index },
            localDate, startsAtEpochMs: Date.parse(localDate + 'T16:00Z'), cancelled: index === 1, exception: false }))
    }));
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(SessionSeriesPanel, { scope, session: undefined, maxPlayers: 16 })));
        await expect.poll(() => container.textContent).toContain('Club Saturdays');
        const links = [...container.querySelectorAll('a')];
        expect(links.map(link => new URLSearchParams(new URL(link.href).hash.split('?')[1]).get('groupId'))).toEqual(['week-0', 'week-2']);
        expect(links.map(link => new URL(link.href).searchParams.get('series'))).toEqual(['spring', 'spring']);
        expect(links.map(link => new URL(link.href).searchParams.get('date'))).toEqual(['1', '3']);
        expect(container.textContent).toContain('Live standby is available when the lobby opens.');
        expect(container.textContent).toContain('Cancelled');
        expect(container.textContent).not.toContain('Publish weekly series');
    } finally { await act(async () => root.unmount()); }
});

it('leaves the rest of the app available when an invitation contains an invalid series identifier', async () => {
    history.replaceState(null, '', '/?series=../misdirected');
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(SessionSeriesPanel, { scope: { applicationId: 'game', workspaceId: 'club' }, session: undefined, maxPlayers: 16 })));
        await expect.poll(() => container.querySelector('[role="alert"]')?.textContent).toBe('Invalid weekly series invitation.');
    } finally { await act(async () => root.unmount()); }
});

it.each([16, 64])('lets a host choose up to the %i seats per date that the app allows', async (maxPlayers) => {
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
        const session = { clientId: 'host', sessionId: 'host-session', username: 'Host', accessToken: 'token', expiresAtEpochMs: 4_000_000_000_000 };
        await act(async () => root.render(createElement(SessionSeriesPanel, { scope: { applicationId: 'game', workspaceId: 'club' }, session, maxPlayers })));
        await act(async () => container.querySelector('button')?.click());
        expect(container.querySelector<HTMLInputElement>('input[name="capacity"]')?.max).toBe(String(maxPlayers));
    } finally { await act(async () => root.unmount()); }
});
