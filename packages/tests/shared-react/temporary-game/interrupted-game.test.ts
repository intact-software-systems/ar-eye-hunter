// @vitest-environment happy-dom
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { GameSession, type TemporaryGamePlay } from '@shared-react/temporary-game/temporary-game.tsx';

const scope = { applicationId: 'cards', workspaceId: 'default' };
const roomRef = { ...scope, groupId: 'guest-room' };
const seat = { roomRef, sessionId: 'guest-session', invitationSecret: undefined };
const guest = {
    clientId: 'guest',
    username: 'guest',
    sessionId: seat.sessionId,
    accessToken: 'guest-proof',
    guestRoom: roomRef,
    issuedAtEpochMs: 0,
    expiresAtEpochMs: 1000
};

vi.mock('@shared-web/game/temporary-game-seat.ts', () => ({ enterTemporaryGame: async () => seat }));
vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: { session: () => guest, disconnect: async () => {}, auth: { onChange: () => () => {} } }
}));

function Hand({ send }: Pick<TemporaryGamePlay<object>, 'send'>) {
    const [chosen, setChosen] = useState(false);
    return createElement(
        'div',
        {},
        createElement('button', { 'aria-pressed': chosen, onClick: () => setChosen(true) }, 'Queen'),
        createElement('button', { onClick: () => send({ kind: 'play' }) }, 'Play card')
    );
}

it('keeps an unsent choice through an outage, offers a lost action again and hides the game when the seat ends', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const outage = () => Promise.reject(new TypeError('Failed to fetch'));
    const online = async () => Response.json({ revision: 1, view: {} });
    const click = (text: string) => act(async () => Array.from(container.querySelectorAll('button')).find((button) => button.textContent === text)!.click());
    const wait = () => act(() => vi.advanceTimersByTimeAsync(10000));
    try {
        vi.stubGlobal('fetch', online);
        await act(async () =>
            root.render(createElement(GameSession, {
                entry: { kind: 'return', roomRef },
                scope,
                capacity: 4,
                hostLabel: 'Host',
                decodeView: () => ({}),
                children: (play) => createElement(Hand, play)
            }))
        );
        await wait();
        await click('Queen');
        vi.stubGlobal('fetch', outage);
        await wait();
        expect(container.querySelector('[aria-pressed=true]')?.textContent).toBe('Queen');
        expect(container.querySelector('[role=status]')?.textContent).toContain('Connection lost');
        await click('Play card');
        await wait();
        expect(container.textContent).toContain('Retry action');
        vi.stubGlobal('fetch', online);
        await wait();
        expect(container.querySelector('[aria-pressed=true]')?.textContent).toBe('Queen');
        expect(container.textContent).not.toContain('Connection lost');
        expect(container.textContent).toContain('Retry action');
        vi.stubGlobal('fetch', async () => Response.json({ error: 'Game access has ended.' }, { status: 403 }));
        await wait();
        expect(container.textContent).not.toContain('Queen');
        expect(container.textContent).toContain('Checking your seat');
    }
    finally {
        await act(() => root.unmount());
        container.remove();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
