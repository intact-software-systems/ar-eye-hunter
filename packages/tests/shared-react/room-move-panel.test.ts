// @vitest-environment happy-dom
import { RoomMovePanel, type RoomMovePanelProps } from '@shared-react/room-move-panel.tsx';
import { toRallarRoomSummary } from '@shared-web/browser/rooms/room-group-state-translation.ts';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

/** The group fixture's session leases end at this server time, long before this device's clock. */
const LEASES_END_AT_EPOCH_MS = 60_000;

it('judges a room\'s present members by server time, and says so while the page holds none', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    const renderAt = (serverEpochMs: number | undefined) => act(async () => root.render(createElement(RoomMovePanel, createProps(serverEpochMs))));
    const roster = () => container.querySelector('[aria-label="Members of room"]')?.textContent;
    try {
        await renderAt(LEASES_END_AT_EPOCH_MS - 1);
        expect(roster()).toBe('room2 present · 0 awayhost · Presentguest · Present');
        await renderAt(undefined);
        expect(roster()).toBe('roomPresence unknownhost · Presence unknownguest · Presence unknown');
        await renderAt(LEASES_END_AT_EPOCH_MS);
        expect(roster()).toBe('room0 present · 2 awayhost · Awayguest · Away');
    }
    finally {
        await act(async () => root.unmount());
        vi.unstubAllGlobals();
    }
});

/** The part of the move and party owners an idle panel reads. */
function createProps(serverEpochMs: number | undefined): RoomMovePanelProps {
    const snapshot = createGroupSnapshotFixture({
        applicationId: 'game',
        workspaceId: 'default',
        groupId: 'room',
        sessionIds: ['host', 'guest']
    });
    return {
        serverClock: { deadlineAfter: (durationMs: number) => serverEpochMs === undefined ? undefined : serverEpochMs + durationMs },
        owner: {
            getState: () => ({ moves: [], busy: false, enteringMoveId: null, error: null }),
            onChange: () => () => undefined,
            start: unusedByAnIdlePanel,
            stop: () => undefined,
            refresh: unusedByAnIdlePanel,
            propose: unusedByAnIdlePanel,
            act: unusedByAnIdlePanel,
            enter: unusedByAnIdlePanel
        },
        party: { getState: () => ({ view: null, busy: false, retryPending: false, error: null }), onChange: () => () => undefined },
        people: { onChange: () => () => undefined },
        scope: { applicationId: 'game', workspaceId: 'default' },
        session: { clientId: 'host', sessionId: 'host', username: 'host', accessToken: 'token', expiresAtEpochMs: 1 },
        roomId: 'room',
        rooms: [toRallarRoomSummary({ snapshot, sessionId: 'host', currentRoomRef: snapshot.group })],
        destinations: [],
        connected: false,
        blockedReason: null
    };
}

function unusedByAnIdlePanel(): never {
    throw new Error('An idle panel only reads its owner.');
}
