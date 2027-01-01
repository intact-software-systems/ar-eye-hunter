// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

import { DestinationCourt } from '@shared-react/room-event/destination-court.tsx';
import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

const lobby = { applicationId: 'rallar-game-night', workspaceId: 'default', groupId: 'lobby' };

it('opens Trivia from a claimed seat and offers collection once two seats are taken', () => {
    const court = { groupId: 'party', activity: 'trivia', capacity: 6, availableSeats: 5, occurrence: 2 };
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
    const pair = { ...view, courts: [{ ...court, availableSeats: 4 }] };
    expect(render(view).textContent).toContain('Two to six players. Each player opens Trivia in Party from their own seat.');
    expect(button(view, 'Open Trivia')?.disabled).toBe(false);
    expect(button(view, 'Collect Trivia result')).toBeUndefined();
    expect(button(pair, 'Collect Trivia result')?.disabled).toBe(false);
    expect(button({ ...view, offer: { ...offer, occurrence: 1 } }, 'Open Trivia')).toBeUndefined();
});

it.each([
    { activity: 'trivia', capacity: 6, name: 'Trivia', app: 'Party' },
    { activity: 'hearts', capacity: 4, name: 'Hearts', app: 'Cards' },
    { activity: 'checkers', capacity: 2, name: 'Checkers', app: 'Table' }
])('says who can collect $name when a collection is refused', async ({ activity, capacity, name, app }) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const event = new RallarRoomEvent(rallar, lobby);
    vi.spyOn(event, 'collectCourtResult').mockRejectedValue(new Error('refused'));
    vi.spyOn(event, 'refresh').mockResolvedValue(undefined);
    const view: RoomEvent.View = {
        lobby,
        principalId: 'guest',
        isOrganizer: false,
        handover: null,
        revision: 10,
        closesAt: 60000,
        closed: false,
        courts: [{ groupId: 'court', activity, capacity, availableSeats: 0, occurrence: 1 }],
        queue: null,
        proposals: [],
        offer: { groupId: 'court', occurrence: 1, partyId: 'guest', offerRevision: 8, deadline: null },
        lastExpiredOffer: null
    };
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => root.render(createElement(DestinationCourt, { view, event, disabled: false, act() {}, index: 0 })));
    const collect = Array.from(container.querySelectorAll('button')).find(({ textContent }) => textContent === `Collect ${name} result`);
    await act(async () => collect?.click());
    expect(container.querySelector('[role=status]')?.textContent).toBe(
        `Could not collect the result. Once the match in ${app} is finished, the host can collect it.`
    );
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
});
