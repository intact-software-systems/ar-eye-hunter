// @vitest-environment happy-dom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { DestinationCourt } from '@shared-react/room-event/destination-court.tsx';
import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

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

function renderCourt(view: RoomEvent.View) {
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

it('waits for claims on the same Trivia round even when no seats remain available', () => {
    function launchButton(view: RoomEvent.View) {
        return Array.from(renderCourt(view).querySelectorAll('button')).find((button) => button.textContent === 'Open Trivia');
    }
    expect(launchButton(view)?.disabled).toBe(true);
    const ready: RoomEvent.View = { ...view, courts: [{ ...court, allClaimed: true }] };
    expect(launchButton(ready)?.disabled).toBe(false);
    expect(launchButton({ ...ready, offer: { ...offer, occurrence: 1 } })).toBeUndefined();
});

it('says who confirmed a collected result', () => {
    const accepted = (trust: 'server-validated' | 'player-agreed') => renderCourt({ ...view, courts: [{ ...court, accepted: trust }] }).textContent;
    expect(accepted('server-validated')).toContain('Trivia result accepted');
    expect(accepted('player-agreed')).toContain('Trivia result agreed by the players');
    expect(accepted('player-agreed')).not.toContain('accepted');
});
