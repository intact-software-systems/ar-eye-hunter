// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { EventMatchmakingPanel, type EventMatchmakingPanelProps } from '@shared-react/matchmaking-panel.tsx';
import type { EventMatchSnapshot } from '@shared/api/matchmaking/event-match.ts';

const proposal: EventMatchSnapshot = {
    source: { applicationId: 'pickup', workspaceId: 'home', groupId: 'party' },
    status: 'proposed',
    rosterRevision: 'a'.repeat(64),
    searchId: 'search-1',
    activity: 'doubles',
    size: 3,
    opponentSize: 2,
    host: true,
    observedAtEpochMs: 1000,
    expiresAtEpochMs: 60_000
};

it('only offers hosting to the chosen manager and requires explicit consent for the proposed activity', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    const onHost = vi.fn<EventMatchmakingPanelProps['onHost']>();
    const render = (view: EventMatchSnapshot) =>
        act(async () =>
            root.render(createElement(EventMatchmakingPanel, {
                owner: {
                    getState: () => ({ view, busy: false, retryPending: false, error: null }),
                    onChange: () => () => undefined,
                    start: async () => undefined,
                    stop: () => undefined,
                    cancel: vi.fn(),
                    find: vi.fn(),
                    retry: vi.fn(),
                    refresh: vi.fn()
                },
                activity: 'doubles',
                hostLabel: 'Host doubles',
                onHost
            }))
        );
    const host = () => Array.from(container.querySelectorAll('button')).find((item) => item.textContent === 'Host doubles');
    try {
        await render({ ...proposal, host: false });
        expect(host()).toBeUndefined();
        expect(container.textContent).toContain('Waiting for the other host');
        await render({ ...proposal, activity: 'different' });
        expect(host()).toBeUndefined();
        await render(proposal);
        expect(container.textContent).toContain('Party of 2');
        expect(onHost).not.toHaveBeenCalled();
        host()!.click();
        expect(onHost).toHaveBeenCalledWith(proposal);
    }
    finally {
        await act(async () => root.unmount());
        vi.unstubAllGlobals();
    }
});
