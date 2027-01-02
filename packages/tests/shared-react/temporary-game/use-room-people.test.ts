// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import { useRoomPeople } from '@shared-react/temporary-game/use-room-people.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { createWatchedRoom } from '../../shared-web/rooms/move-list/match/simulated-match-list.ts';

const page = vi.hoisted(() => ({ rallar: {} }));
vi.mock('@shared-web/browser/rallar.ts', () => page);

afterEach(() => vi.unstubAllGlobals());

const roomRef = { applicationId: 'games', workspaceId: 'default', groupId: 'court' };

function People() {
    return createElement('p', null, JSON.stringify(useRoomPeople(roomRef) ?? null));
}

it('names the present players and who watches, and follows the room', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const room = createWatchedRoom(['ada', 'ben'], 6);
    let snapshot: GroupSnapshot | undefined;
    let clientId = 'ada';
    const listeners = new Set<() => void>();
    Object.assign(page.rallar, {
        session: () => ({ clientId }),
        deadlineAfter: () => 1_000,
        rooms: {
            session: () => ({ snapshot: () => snapshot }),
            onChange: (listener: () => void) => {
                listeners.add(listener);
                return () => listeners.delete(listener);
            }
        }
    });
    const container = document.createElement('div');
    const root = createRoot(container);
    const show = (next: GroupSnapshot | undefined) =>
        act(() => {
            snapshot = next;
            listeners.forEach((listener) => listener());
        });
    const people = () => JSON.parse(container.textContent);

    await act(async () => root.render(createElement(People)));
    expect(people()).toBeNull();
    show(room);
    expect(people()).toEqual({ playerIds: ['ada', 'ben'], isWatching: false });
    clientId = 'eve';
    show({ ...room, activeSessions: room.activeSessions.filter(({ principalId }) => principalId !== 'ada') });
    expect(people()).toEqual({ playerIds: ['ben'], isWatching: true });
    await act(async () => root.unmount());
    expect(listeners.size).toBe(0);
});
