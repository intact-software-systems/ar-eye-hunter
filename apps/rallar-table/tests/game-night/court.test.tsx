// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { ActiveLobby } from '../../src/game-night/active-lobby.tsx';
import { scope } from '../../src/table-participants.ts';

afterEach(() => vi.restoreAllMocks());

it('waits for lobby presence before letting a released guest watch the next occurrence', () => {
    const lobby = { ...scope, groupId: 'night' };
    const event = new RallarRoomEvent(rallar, lobby);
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
    const session = vi.spyOn(rallar, 'session');
    const state = vi.spyOn(event, 'getState');

    function watchButton(groupId: string, busy: boolean) {
        session.mockReturnValue({
            clientId: 'bea',
            username: 'Bea',
            sessionId: groupId + '-session',
            guestRoom: { ...scope, groupId },
            accessToken: 'fixture',
            expiresAtEpochMs: 60000
        });
        state.mockReturnValue({ view, busy, retryPending: false, error: null });
        const container = document.createElement('div');
        container.innerHTML = renderToStaticMarkup(
            <ActiveLobby kind="active" game="checkers" event={event} visit={visit} />
        );
        return Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Watch');
    }

    expect(watchButton('court', false)?.disabled).toBe(true);
    expect(watchButton('night', true)?.disabled).toBe(true);
    expect(watchButton('night', false)?.disabled).toBe(false);
});
