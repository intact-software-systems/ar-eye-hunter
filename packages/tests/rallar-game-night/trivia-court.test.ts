// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

import { DestinationCourt } from '@shared-react/room-event/destination-court.tsx';
import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { resolveNightDestination } from '../../../apps/rallar-game-night/night-activities.ts';
import { replayedGames } from '../../../apps/rallar-table/fixtures/event-games.ts';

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
        destination: resolveNightDestination(view.courts[0].activity),
        event,
        disabled: false,
        act() {},
        index: 0
    }));
    return container;
}

it('opens Trivia from a claimed seat and offers collection once two seats are taken', () => {
    function button(view: RoomEvent.View, name: string) {
        return Array.from(renderCourt(view).querySelectorAll('button')).find(({ textContent }) => textContent === name);
    }
    const alone = { ...view, courts: [{ ...court, availableSeats: 5 }] };
    const pair = { ...view, courts: [{ ...court, availableSeats: 4 }] };
    expect(renderCourt(alone).textContent).toContain('Two to six players. Each player opens Trivia in Party from their own seat.');
    expect(button(alone, 'Open Trivia')?.disabled).toBe(false);
    expect(button(alone, 'Collect Trivia result')).toBeUndefined();
    expect(button(pair, 'Collect Trivia result')?.disabled).toBe(false);
    expect(button({ ...alone, offer: { ...offer, occurrence: 1 } }, 'Open Trivia')).toBeUndefined();
});

it('says who confirmed a collected result', () => {
    const accepted = (trust: 'server-validated' | 'player-agreed') => renderCourt({ ...view, courts: [{ ...court, accepted: trust }] }).textContent;
    expect(accepted('server-validated')).toContain('Trivia result accepted');
    expect(accepted('player-agreed')).toContain('Trivia result agreed by the players');
    expect(accepted('player-agreed')).not.toContain('accepted');
});

it.each([
    { activity: 'trivia', capacity: 6, name: 'Trivia', ready: 'the match in Party is finished' },
    { activity: 'hearts', capacity: 4, name: 'Hearts', ready: 'the match in Cards is finished and all four pages confirmed its result' },
    { activity: 'checkers', capacity: 2, name: 'Checkers', ready: 'the match in Table is finished and both pages confirmed its result' }
])('says what a $name result still needs and who can collect it when a collection is refused', async ({ activity, capacity, name, ready }) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.spyOn(event, 'collectCourtResult').mockRejectedValue(new Error('refused'));
    vi.spyOn(event, 'refresh').mockResolvedValue();
    const container = document.createElement('div');
    const root = createRoot(container);
    const courts = [{ ...court, activity, capacity }];
    await act(async () =>
        root.render(
            createElement(DestinationCourt, {
                destination: resolveNightDestination(activity),
                view: { ...view, courts },
                event,
                disabled: false,
                act() {},
                index: 0
            })
        )
    );
    const collect = Array.from(container.querySelectorAll('button')).find(({ textContent }) => textContent === `Collect ${name} result`);
    await act(async () => collect?.click());
    expect(container.querySelector('[role=status]')?.textContent).toBe(`Could not collect the result. Once ${ready}, the host can collect it.`);
    await act(async () => root.unmount());
});

it.each(replayedGames)('names the two-seat %s board for launch, collection and agreement', (activity, name) => {
    const table = { ...court, activity, capacity: 2 };
    const seated = renderCourt({ ...view, courts: [table] });
    expect(seated.textContent).toContain('Open ' + name);
    expect(seated.textContent).toContain('Collect ' + name + ' result');
    const result = renderCourt({ ...view, courts: [{ ...table, accepted: 'player-agreed' }] });
    expect(result.textContent).toContain(name + ' result agreed by the players');
    expect(result.querySelector('button')).toBeNull();
    expect(renderCourt({ ...view, courts: [{ ...table, capacity: 4 }] }).textContent).toContain('Unsupported game');
});
