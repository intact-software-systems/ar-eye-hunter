// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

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

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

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

it.each([
    ['checkers', 2, 'No agreed result yet. A result counts once the match in Table is over and both pages confirmed it.'],
    ['trivia', 6, 'No verified result available yet. Finish the match in Party and try again.']
])('says what a %s result still needs when none can be collected', async (activity, capacity, text) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.spyOn(event, 'collectCourtResult').mockRejectedValue(new Error('The players have not agreed on a result.'));
    vi.spyOn(event, 'refresh').mockResolvedValue();
    const container = document.createElement('div');
    const root = createRoot(container);
    const courts = [{ ...court, activity, capacity, allClaimed: true as const }];
    await act(async () => root.render(createElement(DestinationCourt, { view: { ...view, courts }, event, disabled: false, act() {}, index: 0 })));
    const collect = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.startsWith('Collect'));
    await act(async () => collect?.click());
    expect(container.querySelector('[role=status]')?.textContent).toBe(text);
    await act(async () => root.unmount());
});
