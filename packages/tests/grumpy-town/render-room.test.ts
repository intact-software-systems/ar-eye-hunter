// @vitest-environment happy-dom
import { expect, it } from 'vitest';

import type { RallarRoomState } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import { toRallarRoomState } from '@shared-web/browser/rooms/room-group-state-translation.ts';

import type { OnlineSession } from '../../../apps/grumpy-town/src/online/online-session.ts';
import { renderRoom } from '../../../apps/grumpy-town/src/online/render-room.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import { toExpiredRoomState } from '../shared-web/rooms/to-expired-room-state.ts';

it('keeps the town and its roster on the page while its cached room is expired, and ends them with the room', () => {
    const currentRoom = createGroupSnapshotFixture({ applicationId: 'grumpy-town', workspaceId: 'test', groupId: 'market', sessionIds: ['owner', 'friend'] });
    const entered = toRallarRoomState({
        groupSnapshots: [currentRoom],
        clientViews: [],
        sessionId: 'friend',
        currentRoomRef: currentRoom.group,
        currentRoom
    });
    const root = document.createElement('div');
    renderRoom(root, toLobbyState(entered));
    expect(root.querySelectorAll('#roster li')).toHaveLength(2);
    const shown = root.innerHTML;
    const controls = root.querySelector('#match-controls');

    renderRoom(root, toLobbyState(toExpiredRoomState(entered)));
    expect(root.innerHTML).toBe(shown);
    expect(root.querySelector('#match-controls')).toBe(controls);

    renderRoom(root, toLobbyState({ rooms: [], shownRoom: undefined, members: [] }));
    expect(root.textContent).toContain('Bring your friends');
});

function toLobbyState(rooms: RallarRoomState): OnlineSession.State {
    const resource = { view: null, busy: false, error: null, retryPending: false };
    return {
        ownsTown: false,
        invitation: null,
        asksInvitationCode: false,
        username: 'friend',
        connected: true,
        connection: { kind: 'steady' },
        busy: false,
        error: '',
        rooms,
        entry: { destination: null, status: 'idle', failure: null, principalId: null },
        matchmaking: resource,
        friends: resource
    };
}
