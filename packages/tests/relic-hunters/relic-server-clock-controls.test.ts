// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    createRelicGame,
    toPublicRelicSnapshot,
    type RelicPublicSnapshot
} from '@relic-hunters/mod.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { RelicLobby } from '../../../apps/relic-hunters-v1/src/game/hud/relic-lobby.tsx';
import { RelicRematchControls } from '../../../apps/relic-hunters-v1/src/game/hud/relic-rematch-controls.tsx';
import type { RelicHuntersRuntime } from '../../../apps/relic-hunters-v1/src/game/relic-hunters-runtime.ts';
import { createRelicRematchDraft } from '../../../apps/relic-hunters-v1/src/game/runtime/relic-command-draft.ts';
import type { RelicPreferences } from '../../../apps/relic-hunters-v1/src/game/use-relic-preferences.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import { compareTestDeadline } from '../shared-web/compare-test-deadline.ts';

vi.mock('@shared-react/room-moderation-panel.tsx', () => ({ RoomModerationPanel: () => null }));
vi.mock('../../../apps/relic-hunters-v1/src/game/hud/relic-room-hosting.tsx', () => ({ RelicRoomHosting: () => null }));

const LEASE_ENDS_AT_EPOCH_MS = 60_000;
const NO_SERVER_TIME: RelicHuntersRuntime.Connection['serverClock'] = {
    deadlineAfter: () => undefined,
    compareDeadline: () => 'unavailable'
};

let root: Root;
let container: HTMLElement;

describe('Relic controls judged by server time', () => {
    beforeEach(() => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        vi.useFakeTimers();
        // Every lease here ended long ago on this device's clock.
        vi.setSystemTime(1_800_000_000_000);
        container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('offers the Keeper\'s place only once the Keeper is known to be away', async () => {
        const renderLobby = (serverClock: RelicHuntersRuntime.Connection['serverClock']) =>
            render(createElement(RelicLobby, { game: createConnection('planning', serverClock), preferences: createPreferences() }));

        await renderLobby(serverTime(0));
        expect(findButton('Take over as Keeper').disabled).toBe(true);
        await renderLobby(NO_SERVER_TIME);
        expect(findButton('Take over as Keeper').disabled).toBe(true);
        await renderLobby(serverTime(LEASE_ENDS_AT_EPOCH_MS));
        expect(findButton('Take over as Keeper').disabled).toBe(false);
    });

    it('keeps the present hunters it shows while the page holds no server time', async () => {
        const renderControls = (serverClock: RelicHuntersRuntime.Connection['serverClock']) =>
            render(createElement(RelicRematchControls, { game: createConnection('finished', serverClock) }));

        await renderControls(serverTime(0));
        expect(container.textContent).toContain('Bob: waiting');
        await renderControls(NO_SERVER_TIME);
        await act(async () => vi.advanceTimersByTime(1_000));
        expect(container.textContent).toContain('Bob: waiting');
        await renderControls(serverTime(LEASE_ENDS_AT_EPOCH_MS));
        await act(async () => vi.advanceTimersByTime(1_000));
        expect(container.textContent).toContain('Bob: away');
    });

    it('does not carry the present hunters of one room into another', async () => {
        const first = createConnection('finished', serverTime(0));
        await render(createElement(RelicRematchControls, { game: first }));
        expect(container.textContent).toContain('Bob: waiting');

        const otherRoom = { ...first.rooms[0]!, roomId: 'room-2', snapshot: createRoom('room-2') };
        const moved = { ...first, serverClock: NO_SERVER_TIME, roomId: 'room-2', rooms: [...first.rooms, otherRoom] };
        await render(createElement(RelicRematchControls, { game: moved }));
        await act(async () => vi.advanceTimersByTime(1_000));
        expect(container.textContent).not.toContain('Bob: waiting');
    });

    it('drafts a rematch consent from the server-judged lease, and none while the page holds no server time', () => {
        const input = {
            snapshot: createSnapshot('finished'),
            room: createRoom(),
            sessionId: 'alice',
            request: { kind: 'set-rematch-ready', ready: true, characterId: 'kael-ironstride' }
        } as const;

        expect(createRelicRematchDraft({ ...input, serverClock: serverTime(0) })).toMatchObject({ kind: 'set-rematch-ready' });
        expect(createRelicRematchDraft({ ...input, serverClock: NO_SERVER_TIME })).toBeUndefined();
    });
});

async function render(element: ReactElement): Promise<void> {
    await act(async () => root.render(element));
}

function findButton(name: string): HTMLButtonElement {
    const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name);
    if (!button) {
        throw new Error(`Expected the ${name} button.`);
    }
    return button;
}

function serverTime(serverEpochMs: number): RelicHuntersRuntime.Connection['serverClock'] {
    return {
        deadlineAfter: (durationMs) => serverEpochMs + durationMs,
        compareDeadline: compareTestDeadline(() => serverEpochMs)
    };
}

/** Both hunters' leases end at 60 s of server time. */
function createRoom(groupId = 'room-1'): GroupSnapshot {
    return createGroupSnapshotFixture({
        applicationId: 'rallar-server',
        workspaceId: 'default',
        groupId,
        sessionIds: ['alice', 'bob']
    });
}

function createSnapshot(phase: 'planning' | 'finished'): RelicPublicSnapshot {
    const snapshot = toPublicRelicSnapshot(createRelicGame('room-1', 'room-1', 1));
    return {
        ...snapshot,
        phase,
        adminPlayerId: 'bob',
        players: ['alice', 'bob'].map((playerId) => ({
            playerId,
            username: playerId === 'alice' ? 'Alice' : 'Bob',
            characterId: 'kael-ironstride',
            roomId: 'entrance',
            escaped: false,
            defeated: false
        } as RelicPublicSnapshot['players'][number]))
    };
}

/** The part of the runtime's connection these controls read; Alice plays and Bob is Keeper. */
function createConnection(
    phase: 'planning' | 'finished',
    serverClock: RelicHuntersRuntime.Connection['serverClock']
): RelicHuntersRuntime.Connection {
    const room = createRoom();
    return {
        serverClock,
        snapshot: createSnapshot(phase),
        session: { clientId: 'alice', sessionId: 'alice', username: 'Alice', accessToken: 'token', expiresAtEpochMs: 1 },
        playerId: 'alice',
        participation: 'player',
        connectionState: 'ready',
        roomId: 'room-1',
        rooms: [{ roomId: 'room-1', roomRef: room.group, name: 'Relic Hunters', snapshot: room }],
        directory: { status: 'ready', entries: [], error: undefined },
        diagnostics: { middlewareConnected: true }
    } as unknown as RelicHuntersRuntime.Connection;
}

function createPreferences(): RelicPreferences {
    return {
        lang: 'en',
        ambientEnabled: false,
        helpVisible: false,
        toggleLanguage: vi.fn(),
        toggleAmbient: vi.fn(),
        enableAmbient: vi.fn(),
        setHelpVisible: vi.fn()
    };
}
