// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';
import { GuestLobbyConnection } from '@shared-web/browser/rooms/connection/guest-lobby-connection.ts';
import { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';

import { ActiveLobby } from '../../src/game-night/active-lobby.tsx';
import { Court } from '../../src/game-night/court.tsx';
import { scope } from '../../src/table-participants.ts';

const lobby = { ...scope, groupId: 'night' };
const visit = { lobby, displayName: 'Bea', invitationSecret: null };
const view: RoomEvent.View = {
    principalId: 'bea',
    isOrganizer: false,
    lobby,
    revision: 10,
    closesAt: 60000,
    closed: false,
    courts: [{ groupId: 'court', occurrence: 2, capacity: 2, availableSeats: 0 }],
    handover: null,
    lastExpiredOffer: null,
    queue: null,
    proposals: [],
    offer: null
};

const steadyLink: GuestLobbyConnection.State = { connection: { kind: 'steady' }, isReturning: false, returns: 0, hasMissedLobby: false };

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function guestSession(groupId: string) {
    return {
        clientId: 'bea',
        username: 'Bea',
        sessionId: groupId + '-session',
        guestRoom: { ...scope, groupId },
        accessToken: 'fixture',
        expiresAtEpochMs: 60000
    };
}

it.each(['joined', 'failed'])('allows watching after release only with lobby presence (%s)', async (outcome) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const event = new RallarRoomEvent(rallar, lobby);
    const lifetime = new AbortController();
    const connection = new GuestLobbyConnection({ browser: rallar, lobby, event, signal: lifetime.signal });
    const session = vi.spyOn(rallar, 'session').mockReturnValue(guestSession('court'));
    const idle = { view, busy: false, retryPending: false, error: null };
    vi.spyOn(event, 'getState').mockReturnValue(idle);
    const activate = Promise.withResolvers<void>();
    const presence = Promise.withResolvers<void>();
    const changes = new SynchronousNotifications<typeof idle>((error) => {
        throw error;
    });
    vi.spyOn(event, 'onChange').mockImplementation((listener) => changes.subscribe(listener).unsubscribe);
    vi.spyOn(event, 'returnToLobby').mockImplementation(async () => {
        await activate.promise;
        session.mockReturnValue(guestSession('night'));
        changes.publishLatest({ ...idle, busy: true });
        try {
            await presence.promise;
        }
        finally {
            changes.publishLatest(idle);
        }
    });

    const container = document.createElement('div');
    const root = createRoot(container);
    const watch = () => Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Watch');
    try {
        await act(async () => root.render(<ActiveLobby kind="active" game="checkers" event={event} connection={connection} visit={visit} />));
        expect(watch()?.disabled).toBe(true);
        await act(async () => activate.resolve());
        expect(watch()?.disabled).toBe(true);
        if (outcome === 'failed') {
            await act(async () => presence.reject(new Error('Lobby presence unavailable')));
            expect(container.querySelector('[role="alert"]')?.textContent).toContain('Reload to recover');
            expect(watch()?.disabled).toBe(true);
        }
        else {
            await act(async () => presence.resolve());
            expect(watch()?.disabled).toBe(false);
        }
    }
    finally {
        lifetime.abort();
        await act(async () => root.unmount());
    }
});

it.each([
    { availableSeats: 0, open: 'Release table', confirm: 'Confirm release' },
    { availableSeats: 2, open: 'Change game', confirm: 'Confirm change' }
])('discards a cancelled game choice before the host reopens $open', async ({ availableSeats, open, confirm }) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    const event = new RallarRoomEvent(rallar, lobby);
    const court = { ...view.courts[0], activity: 'hex', availableSeats };
    const commands: RallarRoomEvent.Action[] = [];
    const button = (label: string) => Array.from(container.querySelectorAll('button')).find((item) => item.textContent === label);
    try {
        await act(async () =>
            root.render(
                <Court
                    view={{ ...view, courts: [court], isOrganizer: true }}
                    event={event}
                    link={steadyLink}
                    game="hex"
                    rotation={['checkers', 'hex']}
                    index={0}
                    disabled={false}
                    select={() => {}}
                    reopen={() => {}}
                    act={(_, command) => commands.push(command)}
                />
            )
        );
        expect(!!button('Watch')).toBe(availableSeats === 0);
        expect(button(open)).toBeDefined();
        await act(async () => button(open)?.click());
        const game = container.querySelector('select')!;
        expect(Array.from(game.options, (option) => option.text)).toEqual(['Checkers', 'Hex']);
        await act(async () => {
            game.value = 'checkers';
            game.dispatchEvent(new Event('change', { bubbles: true }));
        });
        expect(game.value).toBe('checkers');
        await act(async () => button('Cancel')?.click());
        expect(commands).toEqual([]);
        await act(async () => button(open)?.click());
        expect(container.querySelector('select')?.value).toBe('hex');
        expect(button(confirm)?.disabled).toBe(availableSeats === 2);
    }
    finally {
        await act(async () => root.unmount());
    }
});

it('offers exactly the agreed pair and releases the table with the selected game', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    const commands: RallarRoomEvent.Action[] = [];
    const court = { ...view.courts[0], activity: 'festival-faces' };
    const button = (label: string) => Array.from(container.querySelectorAll('button')).find((item) => item.textContent === label);
    try {
        await act(async () =>
            root.render(
                <Court
                    view={{ ...view, courts: [court], isOrganizer: true }}
                    event={new RallarRoomEvent(rallar, lobby)}
                    game="festival-faces"
                    rotation={['ridge-lines', 'festival-faces']}
                    link={steadyLink}
                    index={0}
                    disabled={false}
                    select={() => {}}
                    reopen={() => {}}
                    act={(_, command) => commands.push(command)}
                />
            )
        );
        await act(async () => button('Release table')!.click());
        const game = container.querySelector('select')!;
        expect(Array.from(game.options, (option) => option.text)).toEqual(['Ridge Lines', 'Festival Faces']);
        expect(game.value).toBe('festival-faces');
        await act(async () => {
            game.value = 'ridge-lines';
            game.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await act(async () => button('Confirm release')!.click());
        expect(commands).toMatchObject([{ action: 'release', activity: 'ridge-lines' }]);
    }
    finally {
        await act(async () => root.unmount());
    }
});
