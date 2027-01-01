// @vitest-environment happy-dom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { DestinationCourt } from '@shared-react/room-event/destination-court.tsx';
import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

it('opens Trivia for a claimed player once enough players have claimed the same round', () => {
    const lobby = { applicationId: 'rallar-game-night', workspaceId: 'default', groupId: 'lobby' };
    const court = { groupId: 'party', activity: 'trivia', capacity: 6, availableSeats: 4, occurrence: 2 };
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
    function render(view: RoomEvent.View) {
        const container = document.createElement('div');
        container.innerHTML = renderToStaticMarkup(createElement(DestinationCourt, {
            view,
            event,
            disabled: false,
            act() {},
            index: 0
        }));
        return container;
    }
    function button(view: RoomEvent.View, name: string) {
        return Array.from(render(view).querySelectorAll('button')).find(({ textContent }) => textContent === name);
    }
    const needing = (playersNeeded: number): RoomEvent.View => ({ ...view, courts: [{ ...court, playersNeeded }] });
    expect(render(needing(2)).textContent).toContain('2 more players must take a seat before Trivia can open.');
    expect(render(needing(1)).textContent).toContain('1 more player must take a seat before Trivia can open.');
    expect(render(needing(0)).textContent).toMatch(/Two to six players\. (?!.*more player)/);
    for (const waiting of [view, needing(1)]) {
        expect(button(waiting, 'Open Trivia')?.disabled).toBe(true);
        expect(button(waiting, 'Collect Trivia result')).toBeUndefined();
    }
    expect(button(needing(0), 'Open Trivia')?.disabled).toBe(false);
    expect(button(needing(0), 'Collect Trivia result')?.disabled).toBe(false);
    expect(button({ ...needing(0), offer: { ...offer, occurrence: 1 } }, 'Open Trivia')).toBeUndefined();
});
