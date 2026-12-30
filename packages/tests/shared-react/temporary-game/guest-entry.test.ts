// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { TemporaryGame } from '@shared-react/temporary-game/temporary-game.tsx';

it('focuses the invitation from the catalogue and keeps invalid submissions on the entry page', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(() =>
            root.render(createElement(TemporaryGame, {
                scope: { applicationId: 'cards', workspaceId: 'default' },
                hostLabel: 'Host Hearts',
                capacity: 4,
                decodeView: () => undefined,
                children: () => 'Playing',
                catalogue: {
                    title: 'Card library',
                    rules: 'Match the suit',
                    host: { image: '/hearts.webp', title: 'Hearts', category: '4 players', description: 'Avoid hearts.' }
                }
            }))
        );
        expect(container.textContent).toMatch(/No sign-up needed.*Only people with your invitation can join.*Host Hearts/);
        expect(container.textContent?.match(/No sign-up needed/g)).toHaveLength(1);
        const buttons = Array.from(container.querySelectorAll('button'));
        const join = buttons.find((button) => button.textContent === 'Join with link');
        expect(join).toBeDefined();
        await act(() => join?.click());
        expect(document.activeElement).toBe(container.querySelector('input[type=url]'));
        await act(() => buttons.find((button) => button.textContent === 'Join game')?.click());
        expect(container.querySelector('[role=alert]')?.textContent).toMatch(/invitation/);
        expect(container.textContent).toContain('Host Hearts');
    }
    finally {
        await act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    }
});
