// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GameAudience } from '@shared-react/temporary-game/game-audience.tsx';
import { GameSession, TemporaryGame } from '@shared-react/temporary-game/temporary-game.tsx';
import type { GamePublicationSettings } from '@shared/api/discovery/game-publication.ts';

import { createClientSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';

const scope = { applicationId: 'cards', workspaceId: 'default' };
const roomRef = { ...scope, groupId: 'guest-room' };
const seat = { roomRef, sessionId: 'guest-session', invitationSecret: undefined };
const account = { clientId: 'account', username: 'player', sessionId: 'account-session', accessToken: 'test', expiresAtEpochMs: 1000 };
const guest = { ...account, clientId: 'guest', accessToken: 'guest-proof', sessionId: seat.sessionId, guestRoom: roomRef };
const id = '10000000-0000-4000-8000-000000000000';
const container = document.createElement('div');
const requests: string[] = [];

vi.mock('@shared-web/game/temporary-game-seat.ts', () => ({ enterTemporaryGame: async () => seat }));
vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: { session: () => guest, disconnect: async () => {}, auth: { onChange: () => () => {} } }
}));

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    document.body.append(container);
    requests.length = 0;
});
afterEach(() => {
    history.replaceState(null, '', '/');
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

async function click(text: string) {
    const button = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === text);
    if (!button) {
        throw new Error('Missing ' + text);
    }
    await act(async () => button.click());
}

async function signIn() {
    const [username, password] = Array.from(container.querySelectorAll('input'));
    username.value = 'player';
    password.value = 'demo';
    await click('Sign in');
}

function serve(response: (path: string, init: RequestInit) => Response) {
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        const path = new URL(url).pathname;
        requests.push(path);
        if (path.startsWith('/api/auth/login/')) {
            return Response.json(account);
        }
        if (path.startsWith('/api/auth/logout/')) {
            return Response.json({ loggedOut: true });
        }
        if (path.startsWith('/api/state/apps/cards/workspaces/default/clients/account/principal/')) {
            return Response.json(createClientSnapshotFixture({ ...scope, principalId: account.clientId }));
        }
        return response(path, init);
    });
}

it.each([['watch', 'Watch'], ['exhibition', 'View exhibition']])('keeps %s read-only and hides the viewer name on a shared screen', async (action, label) => {
    const root = createRoot(container);
    const reads: string[] = [];
    serve((path, init) => {
        reads.push(path + ' ' + new Headers(init.headers).get('x-client-id'));
        return Response.json({ view: { trick: 'Clubs' } });
    });
    const view = () =>
        createElement(TemporaryGame, {
            scope,
            hostLabel: 'Host Hearts',
            gameTitle: 'Hearts',
            capacity: 4,
            decodeView: () => undefined,
            renderPublic: () => 'Public trick',
            children: () => 'Guest'
        });
    try {
        history.replaceState(null, '', '/?' + action + '=' + id + '&game=guest-room');
        await act(async () => root.render(view()));
        expect(container.textContent).toMatch(/unavailable/i);
        expect(requests).toEqual([]);
        history.replaceState(null, '', '/?' + action + '=' + id);
        await act(async () => root.render(view()));
        await signIn();
        expect(reads).toEqual([]);
        await click(label);
        expect(container.textContent).toContain('Public trick');
        expect(container.textContent).not.toContain(account.username);
        expect(reads).toEqual(['/api/games/cards/default/publications/' + id + '/' + action + ' account']);
        await click('Sign out');
        expect(container.textContent).not.toContain('Public trick');
    }
    finally {
        await act(() => root.unmount());
    }
});

it('requires distinct player and host decisions, withdraws without an account and resets on rotation', async () => {
    const root = createRoot(container);
    let settings: GamePublicationSettings = {
        version: 'a'.repeat(64),
        occurrence: 'b'.repeat(64),
        host: true,
        consented: false,
        alias: null,
        consents: 3,
        players: 4,
        published: false,
        watch: false,
        exhibition: false
    };
    const writes: object[] = [];
    serve((path, init) => {
        if (init.method === 'GET') {
            return Response.json({ settings });
        }
        const headers = new Headers(init.headers);
        writes.push({
            path: path.split('/requests')[0],
            guest: headers.get('x-client-id'),
            account: headers.get('x-account-client-id'),
            intent: JSON.parse(String(init.body))
        });
        return Response.json({ error: null });
    });
    try {
        await act(async () => root.render(createElement(GameAudience, { seat, gameTitle: 'Hearts', connected: true })));
        expect(container.textContent).toMatch(/signed-in.*Hearts.*default/i);
        await signIn();
        expect(writes).toEqual([]);
        const alias = container.querySelector('input[type=checkbox]');
        expect(alias).toHaveProperty('checked', false);
        await click('Allow publication');
        expect(writes).toEqual([{
            path: '/api/games/cards/default/guest-room/publication',
            guest: 'guest',
            account: 'account',
            intent: { version: settings.version, action: 'consent', alias: null }
        }]);
        settings = { ...settings, consents: 4, consented: true, version: 'c'.repeat(64) };
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        await click('Publish');
        expect(writes[1]).toMatchObject({ account: 'account', intent: { action: 'publish', version: settings.version, watch: false, exhibition: false } });
        settings = { ...settings, version: 'd'.repeat(64), published: true };
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        await click('Sign out');
        await click('Withdraw consent');
        expect(writes[2]).toMatchObject({ account: null, guest: 'guest', intent: { action: 'withdraw', version: settings.version } });
        settings = { ...settings, occurrence: 'f'.repeat(64), published: false, consents: 0, consented: false };
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(container.textContent).not.toContain('Withdraw consent');
    }
    finally {
        await act(() => root.unmount());
    }
});

it('keeps a private player anonymous until explicit alias consent and clears the choice after removal', async () => {
    const root = createRoot(container);
    let settings: GamePublicationSettings = {
        version: 'a'.repeat(64),
        occurrence: 'c'.repeat(64),
        host: false,
        consented: true,
        alias: null,
        players: 4,
        consents: 4,
        published: true,
        watch: true,
        exhibition: false
    };
    const writes: object[] = [];
    serve((path, init) => {
        if (init.method === 'GET') {
            return Response.json({ settings });
        }
        writes.push(JSON.parse(String(init.body)));
        return Response.json({ error: null });
    });
    try {
        await act(async () => root.render(createElement(GameAudience, { seat, gameTitle: 'Hearts', connected: true })));
        await signIn();
        await act(async () => container.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click());
        expect(writes).toEqual([]);
        await click('Show alias');
        expect(writes).toEqual([{ version: settings.version, action: 'consent', alias: 'Badger' }]);
        settings = { ...settings, alias: 'Badger', version: 'd'.repeat(64) };
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(container.textContent).not.toContain('Host approval');
        await click('Remove alias');
        expect(writes[1]).toEqual({ version: settings.version, action: 'remove-alias' });
        settings = { ...settings, alias: null, version: 'e'.repeat(64) };
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(container.textContent).not.toContain('Badger');
        expect(container.querySelector('input[type="checkbox"]')).toHaveProperty('checked', false);
    }
    finally {
        await act(() => root.unmount());
    }
});

it('suspends stale controls during a missed read and keeps sign-in only for the same match', async () => {
    const root = createRoot(container);
    let settings: GamePublicationSettings = {
        version: 'a'.repeat(64),
        occurrence: 'b'.repeat(64),
        host: true,
        consented: true,
        alias: 'Otter',
        consents: 4,
        players: 4,
        published: true,
        watch: true,
        exhibition: false
    };
    let missing = '';
    serve((path) => {
        if (path.endsWith('/publication')) {
            return missing === 'offline' ? Response.error() : Response.json({ settings: missing === 'settings' ? null : settings });
        }
        return missing === 'feed' ? Response.error() : Response.json({ revision: 1, view: {} });
    });
    try {
        await act(async () =>
            root.render(createElement(GameSession, {
                scope,
                entry: { kind: 'return', roomRef },
                hostLabel: 'Host Hearts',
                gameTitle: 'Hearts',
                capacity: 4,
                decodeView: () => undefined,
                renderPublic: () => 'Public trick',
                children: () => 'Guest'
            }))
        );
        await signIn();
        expect(container.textContent).toContain('Update publication');
        for (const interrupted of ['settings', 'offline', 'feed']) {
            missing = interrupted;
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1500);
            });
            expect(container.textContent).not.toMatch(/Update publication|Otter|Signed in as/);
            missing = '';
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1500);
            });
            expect(container.textContent).toContain('Update publication');
        }
        settings = { ...settings, occurrence: 'e'.repeat(64), watch: false, consented: false, consents: 0, alias: null, published: false };
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(container.textContent).toContain('Username');
        expect(container.textContent).not.toContain('Signed in as');
        expect(requests.some((path) => path.startsWith('/api/auth/logout/'))).toBe(true);
    }
    finally {
        await act(() => root.unmount());
    }
});
