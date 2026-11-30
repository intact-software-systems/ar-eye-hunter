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
        seriesId: 'spring', revision: 1, displayName: 'Club Saturdays', capacity: 2,
        schedule: { firstDate: dates[0], endDate: dates[2], localTime: '18:00', timeZone: 'Europe/Oslo' },
        occurrences: dates.map((localDate, index) => ({ ordinal: index + 1, roomRef: { ...scope, groupId: 'week-' + index },
            localDate, startsAtEpochMs: Date.parse(localDate + 'T16:00Z'), cancelled: index === 1, exception: false }))
    }));
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(SessionSeriesPanel, { scope, session: undefined })));
        const links = [...container.querySelectorAll('a')];
        expect(links.map(link => new URLSearchParams(new URL(link.href).hash.split('?')[1]).get('groupId'))).toEqual(['week-0', 'week-2']);
        expect(container.textContent).toContain('Cancelled');
        expect(container.textContent).not.toContain('Publish weekly series');
    } finally { await act(async () => root.unmount()); }
});
