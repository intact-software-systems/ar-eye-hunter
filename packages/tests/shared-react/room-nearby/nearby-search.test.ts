// @vitest-environment happy-dom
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

describe('with a request that the host has not answered', () => {
    const visit = {
        roomRef,
        displayName: 'Ava',
        application: 'a'.repeat(64),
        requestId: 'request',
        kind: 'room'
    } as const;
    const cancel = vi.fn<NearbyAdmission['cancel']>();
    let forgotten: boolean;
    let closed: boolean;
    let decide: Parameters<NearbyAdmission['watch']>[0];
    let container: HTMLElement;
    let root: Root;

    beforeEach(async () => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        vi.stubGlobal('fetch', async () => Response.json({ observedAtEpochMs: 0, rooms: [] }));
        vi.spyOn(NearbyAdmission, 'resume').mockResolvedValue(visit);
        vi.spyOn(NearbyAdmission.prototype, 'watch').mockImplementation((notify) => {
            decide = notify;
            return () => {};
        });
        vi.spyOn(NearbyAdmission.prototype, 'cancel').mockImplementation(cancel);
        vi.spyOn(NearbyAdmission.prototype, 'clear').mockImplementation(async () => {
            forgotten = true;
        });
        cancel.mockReset().mockResolvedValue({ status: 'cancelled' });
        forgotten = closed = false;
        container = document.createElement('div');
        root = createRoot(container);
        await act(async () =>
            root.render(createElement(NearbySearch, {
                scope: roomRef,
                subject: 'table',
                subjects: 'tables',
                async onAdmitted() {},
                onClose: () => {
                    closed = true;
                }
            }))
        );
    });

    afterEach(async () => {
        vi.useRealTimers();
        await act(async () => root.unmount());
    });

    async function goBack() {
        await act(async () => container.querySelector<HTMLElement>('.nearby-back')!.click());
    }

    it('withdraws the request when the visitor goes back', async () => {
        await goBack();
        expect(cancel).toHaveBeenCalledOnce();
        expect(forgotten).toBe(true);
        expect(closed).toBe(true);
    });

    it('leaves within a second when the server does not answer, and keeps the request to check later', async () => {
        vi.useFakeTimers();
        cancel.mockReturnValue(new Promise(() => {}));
        await goBack();
        await act(() => vi.advanceTimersByTimeAsync(1000));
        expect(closed).toBe(true);
        expect(forgotten).toBe(false);
    });

    it('leaves when the withdrawal fails, and keeps the request to check later', async () => {
        cancel.mockRejectedValue(new Error('offline'));
        await goBack();
        expect(closed).toBe(true);
        expect(forgotten).toBe(false);
    });

    it('says that an ended request can be asked again while the room is listed', async () => {
        await act(async () => decide({ status: 'unavailable' }, undefined));
        await vi.waitFor(() => expect(container.textContent).toContain('Your request has ended.'));
        expect(container.textContent).toContain('If the table is in the list, you can ask again.');
        expect(container.textContent).toContain('host’s link');
    });
});
