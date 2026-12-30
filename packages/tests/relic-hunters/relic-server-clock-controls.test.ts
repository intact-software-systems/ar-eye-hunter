// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    applyRelicCommand,
    createRelicGame,
    RELIC_LATE_PLAN_MS,
    RELIC_PROTOCOL_VERSION,
    toPublicRelicSnapshot,
    type RelicPublicSnapshot
} from '@relic-hunters/mod.ts';
import { toRallarRoomSummary } from '@shared-web/browser/rooms/room-group-state-translation.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { RelicLobby } from '../../../apps/relic-hunters-v1/src/game/hud/relic-lobby.tsx';
import { RelicRoundPlan } from '../../../apps/relic-hunters-v1/src/game/hud/relic-plan.tsx';
import { RelicRematchControls } from '../../../apps/relic-hunters-v1/src/game/hud/relic-rematch-controls.tsx';
import type { RelicHuntersRuntime } from '../../../apps/relic-hunters-v1/src/game/relic-hunters-runtime.ts';
import { createInitialRelicRuntimeDiagnostics } from '../../../apps/relic-hunters-v1/src/game/relic-runtime-diagnostics.ts';
import { createRelicRematchDraft } from '../../../apps/relic-hunters-v1/src/game/runtime/relic-command-draft.ts';
import type { RelicPreferences } from '../../../apps/relic-hunters-v1/src/game/use-relic-preferences.ts';
import { useRelicTurn } from '../../../apps/relic-hunters-v1/src/game/use-relic-turn.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import { compareTestDeadline } from '../shared-web/compare-test-deadline.ts';
import { requireRelicCommandApplied } from './require-relic-command-applied.ts';

vi.mock('@shared-react/room-moderation-panel.tsx', () => ({ RoomModerationPanel: () => null }));
vi.mock('../../../apps/relic-hunters-v1/src/game/hud/relic-room-hosting.tsx', () => ({ RelicRoomHosting: () => null }));

const LEASE_ENDS_AT_EPOCH_MS = 60_000;
const NO_SERVER_TIME: RelicHuntersRuntime.Connection['serverClock'] = {
    deadlineAfter: () => undefined,
    compareDeadline: () => 'unavailable'
};

let root: Root;
let container: HTMLElement;

describe('Relic controls', () => {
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

    it('lets a hunter leave the room while another command is unanswered, as when the connection is lost', async () => {
        const game = createConnection('planning', serverTime(0));
        const renderLobby = (commandInFlight: string) =>
            render(createElement(RelicLobby, {
                game: { ...game, diagnostics: { ...game.diagnostics, commandInFlight } },
                preferences: createPreferences()
            }));

        await renderLobby('submit-action');
        expect(findButton('Leave room').disabled).toBe(false);
        expect(findButton('Leave room').nextElementSibling?.textContent).toContain('Leave room removes you');
        await renderLobby('leave-expedition');
        expect(findButton('Leave room').disabled).toBe(true);
        // The leave can wait for the other command to end.
        expect(findButton('Leave room').nextElementSibling?.textContent).toBe('Leaving…');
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

    it('offers to resolve the round only once the server is certain to accept it', async () => {
        const deadlineEpochMs = 1_000 + createPlanningSnapshot().roundTimeLimitMs + RELIC_LATE_PLAN_MS;
        const possiblyOver = { ...serverTime(deadlineEpochMs + 50), compareDeadline: () => 'overlaps' as const };

        await render(createElement(RoundPlan, { serverClock: possiblyOver }));
        expect(findButton('Submit Plan ↵').disabled).toBe(false);
        expect(container.textContent).not.toContain('Resolve Timed-Out Round');
        await render(createElement(RoundPlan, { serverClock: serverTime(deadlineEpochMs) }));
        await act(async () => vi.advanceTimersByTime(250));
        expect(container.textContent).toContain('Resolve Timed-Out Round');
    });

    it('says that the time is up only while it sends the plan the hunter did not submit', async () => {
        const snapshot = createPlanningSnapshot();
        const answer = Promise.withResolvers<'accepted'>();
        const readTimer = async (serverEpochMs: number) => {
            await render(createElement(RoundPlan, { serverClock: serverTime(serverEpochMs), submitAction: () => answer.promise }));
            await act(async () => vi.advanceTimersByTime(250));
            return container.querySelector('.round-timer')?.textContent;
        };

        expect(await readTimer(1_000 + snapshot.roundTimeLimitMs - 1)).toBe('Time left0:01');
        expect(await readTimer(1_000 + snapshot.roundTimeLimitMs)).toBe('Time is up — submitting your plan…');
        await act(async () => answer.resolve('accepted'));
        expect(container.querySelector('.round-timer')?.textContent).toBe('Time left0:00');
    });

    it('offers no resolving while a plan sent at the round\'s end can still be on its way', async () => {
        const closesAtEpochMs = 1_000 + createPlanningSnapshot().roundTimeLimitMs + RELIC_LATE_PLAN_MS;

        await render(createElement(RoundPlan, { serverClock: serverTime(closesAtEpochMs - 1) }));
        await act(async () => vi.advanceTimersByTime(250));

        expect(container.textContent).not.toContain('Resolve Timed-Out Round');
    });

    it.each(
        [
            [[], '2 timed-out hunters.'],
            [['alice'], '1 timed-out hunter.']
        ] as const
    )('says that a missing plan does not count when the round is resolved now, with %j submitted', async (submittedPlayerIds, waiting) => {
        const snapshot = createPlanningSnapshot();
        const serverClock = serverTime(1_000 + snapshot.roundTimeLimitMs + RELIC_LATE_PLAN_MS);

        await render(createElement(RoundPlan, { serverClock, snapshot: { ...snapshot, submittedPlayerIds } }));
        await act(async () => vi.advanceTimersByTime(250));

        expect(container.querySelector('.force-resolve-panel')?.textContent)
            .toContain(`${waiting} If you resolve now, missing plans do not count this round.`);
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

interface RoundPlanProps extends Pick<RelicHuntersRuntime.Connection, 'serverClock'> {
    readonly snapshot?: RelicPublicSnapshot;
    readonly submitAction?: RelicHuntersRuntime.Connection['submitAction'];
}

function RoundPlan({ serverClock, snapshot = createPlanningSnapshot(), submitAction = async () => 'accepted' }: RoundPlanProps) {
    const game = { ...createConnection('planning', serverClock), snapshot, submitAction };
    return createElement(RelicRoundPlan, { game, turn: useRelicTurn(game, createPreferences(), []), lang: 'en' });
}

/** Alice and Bob plan a round that began at 1 s of server time. */
function createPlanningSnapshot(): RelicPublicSnapshot {
    const commands = [['alice', 'join-expedition'], ['bob', 'join-expedition'], ['alice', 'start-expedition']] as const;
    const planning = commands.reduce((state, [senderId, kind]) =>
        requireRelicCommandApplied(applyRelicCommand(state, {
            protocolVersion: RELIC_PROTOCOL_VERSION,
            gameId: 'room-1',
            username: senderId,
            kind
        }, { senderId, now: 1_000, presentPlayerIds: ['alice', 'bob'] })).state, createRelicGame('room-1', 'room-1', 1));
    return toPublicRelicSnapshot(planning);
}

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
    const connection: Partial<RelicHuntersRuntime.Connection> = {
        serverClock,
        snapshot: createSnapshot(phase),
        session: { clientId: 'alice', sessionId: 'alice', username: 'Alice', accessToken: 'token', expiresAtEpochMs: 1 },
        playerId: 'alice',
        participation: 'player',
        connectionState: 'ready',
        canCommand: true,
        roomId: 'room-1',
        rooms: [toRallarRoomSummary({ snapshot: room, sessionId: 'alice', currentRoomRef: room.group })],
        directory: { status: 'ready', entries: [], error: undefined },
        diagnostics: { ...createInitialRelicRuntimeDiagnostics(undefined), middlewareConnected: true }
    };
    return connection as RelicHuntersRuntime.Connection;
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
