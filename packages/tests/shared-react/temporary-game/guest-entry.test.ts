// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
    expect,
    it,
    vi
} from 'vitest';

import { toTemporaryGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';
import { TemporaryGame } from '@shared-react/temporary-game/temporary-game.tsx';

it('recovers from an invalid submission when an invitation opens in the same tab', async () => {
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

        const link = location.href + '#applicationId=cards&workspaceId=default&groupId=demo&watch=' + 'a'.repeat(64);
        await act(() => {
            history.pushState(null, '', link);
            window.dispatchEvent(new HashChangeEvent('hashchange'));
        });
        expect(location.hash).toBe('');
        expect(container.querySelector('input')?.value).toBe(link);
        expect(container.textContent).toContain('Watch');
        expect(container.textContent).not.toContain('Host Hearts');
        expect(container.querySelector('[role=alert]')).toBeNull();
    }
    finally {
        await act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    }
});

it('explains an invitation that is cut off or for another game, and says nothing on a normal visit', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const scope = { applicationId: 'cards', workspaceId: 'default' };
    const invitation = { kind: 'join', secret: 'a'.repeat(64) } as const;
    const link = toTemporaryGameLink(location.href, { ...scope, groupId: 'demo' }, invitation);
    const otherGame = toTemporaryGameLink(location.href, { ...scope, applicationId: 'trivia', groupId: 'demo' }, invitation);
    const visits = [
        { url: location.pathname, explained: false },
        { url: link, explained: false },
        { url: link.slice(0, -10), explained: true },
        { url: otherGame, explained: true }
    ];
    try {
        for (const { url, explained } of visits) {
            const container = document.createElement('div');
            document.body.append(container);
            history.replaceState(null, '', url);
            const root = createRoot(container);
            await act(() =>
                root.render(
                    createElement(TemporaryGame, { scope, hostLabel: 'Host Hearts', capacity: 4, decodeView: () => undefined, children: () => 'Playing' })
                )
            );
            const alert = container.querySelector('[role=alert]');
            expect(alert?.textContent ?? '').toMatch(explained ? /cut off or is for another game/ : /^$/);
            expect(location.hash).toBe('');
            await act(() => root.unmount());
            container.remove();
        }
    }
    finally {
        vi.unstubAllGlobals();
    }
});
