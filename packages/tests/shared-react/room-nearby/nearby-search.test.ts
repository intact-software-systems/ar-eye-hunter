// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { NearbySearch } from '@shared-react/room-nearby/nearby-search.tsx';
import { NearbyAdmission } from '@shared-web/browser/rooms/nearby/nearby-admission.ts';

const roomRef = { applicationId: 'cards', workspaceId: 'default', groupId: 'room' };

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('keeps a resumed approval recoverable until the game opens the saved visit', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const visit = {
        roomRef,
        displayName: 'Ava',
        application: 'a'.repeat(64),
        requestId: 'request',
        kind: 'event'
    } as const;
    let saved: NearbyAdmission.Visit | null = visit;
    vi.spyOn(NearbyAdmission, 'resume').mockImplementation(async () => saved);
    vi.spyOn(NearbyAdmission.prototype, 'clear').mockImplementation(async () => {
        saved = null;
    });
    vi.spyOn(NearbyAdmission.prototype, 'watch').mockImplementation((notify) => {
        notify({
            status: 'admitted',
            access: {
                clientId: 'guest',
                sessionId: 'session',
                accessToken: 'fixture',
                issuedAtEpochMs: 0,
                expiresAtEpochMs: 60000
            }
        }, undefined);
        return () => {};
    });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const joined: string[] = [];
    let offline = true;
    async function enter(target: NearbyAdmission.Visit, name: string) {
        if (offline) {
            throw new Error('offline');
        }
        joined.push(target.roomRef.groupId + ' ' + name);
    }
    try {
        await act(async () =>
            root.render(createElement(NearbySearch, { scope: roomRef, subject: 'party', subjects: 'parties', onAdmitted: enter, onClose() {} }))
        );
        expect(saved).toEqual(visit);
        const check = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Check request');
        offline = false;
        await act(async () => check!.click());
        expect(joined).toEqual(['room Ava']);
        expect(saved).toBeNull();
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it('looks in the scope of its game and calls the rooms what the game calls them', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const paths: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
        paths.push(new URL(url, 'http://localhost').pathname);
        return Response.json({ observedAtEpochMs: 0, rooms: [] });
    });
    vi.spyOn(NearbyAdmission, 'resume').mockResolvedValue(null);
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
        await act(async () =>
            root.render(createElement(NearbySearch, {
                scope: { applicationId: 'cards', workspaceId: 'friends' },
                subject: 'party',
                subjects: 'parties',
                async onAdmitted() {},
                onClose() {}
            }))
        );
        await vi.waitFor(() => expect(paths[0]).toMatch(/cards.*friends.*nearby$/));
        expect(container.textContent).toContain('Parties on your internet connection');
        expect(container.textContent).toContain('No parties nearby yet.');
        expect(container.textContent).toContain('the same Wi-Fi, without a VPN');
        expect(container.textContent).not.toMatch(/table/i);
    }
    finally {
        await act(async () => root.unmount());
    }
});

describe('a visitor who has asked to join', () => {
    const handle = 'b'.repeat(64);
    const application = 'a'.repeat(64);
    /** What the host is asked. A server keeps the outcome of each request ID. */
    let asked: Map<string, 'pending' | 'cancelled' | 'unavailable'>;
    let network: 'up' | 'down' | 'answers lost' | 'silent';
    let scope: { applicationId: string; workspaceId: string; };
    let closed: boolean;
    let container: HTMLElement;
    let root: Root | undefined;

    async function answer(url: string, options: RequestInit) {
        const { pathname } = new URL(url, 'http://localhost');
        if (pathname.endsWith('/nearby')) {
            const room = { handle, label: 'Green sofa', available: true, expiresAtEpochMs: 60_000 };
            return Response.json({ observedAtEpochMs: 0, rooms: [room] });
        }
        if (pathname.endsWith('/resolve')) {
            return Response.json({ roomRef: { ...scope, groupId: 'room' }, kind: 'room' });
        }
        if (network === 'down') {
            throw new TypeError('offline');
        }
        const { action } = JSON.parse(String(options.body));
        const requestId = pathname.split('/').at(-1)!;
        if (action === 'request' && !asked.has(requestId)) {
            asked.set(requestId, 'pending');
        }
        if (network === 'answers lost') {
            network = 'up';
            throw new TypeError('offline');
        }
        if (network === 'silent') {
            network = 'up';
            return await new Promise<Response>((_resolve, reject) => options.signal!.addEventListener('abort', () => reject(options.signal!.reason)));
        }
        if (action === 'request') {
            return Response.json({ status: 'pending', application });
        }
        const [latest, status] = [...asked].at(-1)!;
        if (action === 'cancel') {
            asked.set(latest, 'cancelled');
            return Response.json({ status: 'cancelled' });
        }
        return Response.json({ status });
    }

    beforeEach(async () => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
        vi.stubGlobal('fetch', answer);
        scope = { applicationId: 'cards', workspaceId: crypto.randomUUID() };
        asked = new Map();
        network = 'up';
        await openSearch();
    });

    afterEach(closeSearch);

    async function openSearch() {
        closed = false;
        container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
        root.render(createElement(NearbySearch, {
            scope,
            subject: 'table',
            subjects: 'tables',
            async onAdmitted() {},
            onClose: () => {
                closed = true;
            }
        }));
        await see('Find nearby');
    }

    function closeSearch() {
        root?.unmount();
        root = undefined;
        container.remove();
    }

    async function see(text: string) {
        await vi.waitFor(() => expect(container.textContent).toContain(text));
    }

    async function ask() {
        await see('Green sofa');
        container.querySelector<HTMLElement>('.nearby-row')!.click();
        await see('Request to join');
        container.querySelector<HTMLInputElement>('input[name=name]')!.value = 'Ava';
        container.querySelector<HTMLElement>('form .primary')!.click();
    }

    async function goBack() {
        container.querySelector<HTMLElement>('.nearby-back')!.click();
        await vi.waitFor(() => expect(closed).toBe(true), { timeout: 1500 });
        closeSearch();
    }

    /** The next search shows the rooms, and the host is asked nothing that the visitor did not choose. */
    async function expectFreshSearch() {
        await openSearch();
        await see('Green sofa');
        expect([...asked.values()]).not.toContain('pending');
    }

    it('withdraws the request by going back while waiting for the host', async () => {
        await ask();
        await see('Waiting for the host…');
        await goBack();
        expect([...asked.values()]).toEqual(['cancelled']);
        await expectFreshSearch();
    });

    it('withdraws the request by going back before the server has answered it', async () => {
        network = 'silent';
        await ask();
        await vi.waitFor(() => expect([...asked.values()]).toEqual(['pending']));
        await see('Sending your request…');
        await goBack();
        expect([...asked.values()]).toEqual(['cancelled']);
        await expectFreshSearch();
    });

    it('withdraws the request by going back after its answer was lost', async () => {
        network = 'answers lost';
        await ask();
        await see('Couldn’t confirm your request.');
        await goBack();
        expect([...asked.values()]).toEqual(['cancelled']);
        await expectFreshSearch();
    });

    it('does not ask again in the next search when the visitor went back without a connection', async () => {
        network = 'down';
        await ask();
        await see('Couldn’t confirm your request.');
        await goBack();
        network = 'up';
        await expectFreshSearch();
    });

    it('leaves within a second when the server does not answer, and withdraws in the next search', async () => {
        await ask();
        await see('Waiting for the host…');
        network = 'silent';
        await goBack();
        expect([...asked.values()]).toEqual(['pending']);
        await expectFreshSearch();
        expect([...asked.values()]).toEqual(['cancelled']);
    });

    it('says that an ended request can be asked again while the room is listed', async () => {
        await ask();
        await see('Waiting for the host…');
        asked.set([...asked.keys()][0], 'unavailable');
        await vi.waitFor(() => expect(container.textContent).toContain('Your request has ended.'), { timeout: 4000 });
        expect(container.textContent).toContain('If the table is in the list, you can ask again.');
        expect(container.textContent).toContain('host’s link');
    });
});
