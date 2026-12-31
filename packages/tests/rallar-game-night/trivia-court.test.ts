// @vitest-environment happy-dom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { DestinationCourt } from '@shared-react/room-event/destination-court.tsx';
import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { EveningSeating } from '../../../apps/rallar-game-night/src/evening-seating.tsx';

it('waits for claims on the same Trivia round even when no seats remain available', () => {
    const lobby = { applicationId: 'rallar-game-night', workspaceId: 'default', groupId: 'lobby' };
    const court = { groupId: 'party', activity: 'trivia', capacity: 6, availableSeats: 0, occurrence: 2 };
    const offer = { groupId: 'party', occurrence: 2, partyId: 'guest', offerRevision: 8, deadline: null };
    const view: RoomEvent.View = {
        lobby,
        principalId: 'guest',
        isOrganizer: false,
        handover: null,
        revision: 10,
        closesAt: 60000,
        closed: false,
        courts: [court],
        queue: null,
        proposals: [],
        offer,
        lastExpiredOffer: null
    };
    const event = new RallarRoomEvent(rallar, lobby);
    function launchButton(view: RoomEvent.View) {
        const container = document.createElement('div');
        container.innerHTML = renderToStaticMarkup(createElement(DestinationCourt, {
            view,
            event,
            disabled: false,
            act() {},
            index: 0
        }));
        return Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Open Trivia');
    }
    expect(launchButton(view)?.disabled).toBe(true);
    const ready: RoomEvent.View = { ...view, courts: [{ ...court, allClaimed: true }] };
    expect(launchButton(ready)?.disabled).toBe(false);
    expect(launchButton({ ...ready, offer: { ...offer, occurrence: 1 } })).toBeUndefined();
});

afterEach(() => {
    vi.unstubAllEnvs();
});

it('offers standalone Trivia in a Checkers-only evening and hides it when Trivia is seated', () => {
    const lobby = { applicationId: 'rallar-game-night', workspaceId: 'default', groupId: 'lobby' };
    const event = new RallarRoomEvent(rallar, lobby);
    const checkers = { groupId: 'board', activity: 'checkers', capacity: 2, availableSeats: 2, occurrence: 1 };
    const trivia = { groupId: 'party', activity: 'trivia', capacity: 6, availableSeats: 6, occurrence: 1 };
    function renderSeating(courts: RoomEvent.View['courts']) {
        const container = document.createElement('div');
        container.innerHTML = renderToStaticMarkup(createElement(EveningSeating, {
            view: {
                lobby,
                principalId: 'guest',
                isOrganizer: false,
                handover: null,
                revision: 1,
                closesAt: 60000,
                closed: false,
                courts,
                queue: null,
                proposals: [],
                offer: null,
                lastExpiredOffer: null
            },
            event,
            disabled: false,
            act() {},
            takeSeat() {}
        }));
        return container;
    }

    vi.stubEnv('VITE_GAME_NIGHT_PARTY_URL', 'https://party.example/path?ticket=private#seat');
    const link = renderSeating([checkers]).querySelector('a');
    expect(link?.href).toBe('https://party.example/');
    expect(link?.rel).toBe('noreferrer');
    expect(renderSeating([checkers, trivia]).querySelector('a')).toBeNull();

    vi.stubEnv('VITE_GAME_NIGHT_PARTY_URL', undefined);
    const notice = renderSeating([checkers]);
    expect(notice.querySelector('a')).toBeNull();
    expect(notice.textContent).toContain('Open Party separately');
});
