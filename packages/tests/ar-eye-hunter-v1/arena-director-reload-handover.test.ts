// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRallarFacade } from '@shared-web/browser/rallar.ts';
import type { RallarRoomState } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import type { RallarGameRallarFacade } from '@shared-web/game/mod.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';

import { GAME_PROTOCOL, type ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import { finishArenaMatchIfDue, startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import { createInitialVitalsState } from '@ar-eye-hunter/arena-player-state.ts';
import type { ArenaRematchCommand } from '@ar-eye-hunter/arena-rematch.ts';
import { createInitialLoadoutState } from '@ar-eye-hunter/arena-weapons.ts';
import { createInitialArenaState, toArenaSnapshot, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';
import type { ArenaRallarGameMatchHandle } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';

import { createDefaultTestSession } from '../shared-web/api-middleware-test-double.ts';
import { toDirectorAppointment } from '../shared-web/director-group-snapshot-fixture.ts';
import { createDirectorRelayPage, type DirectorRelayPage } from '../shared-web/director/director-relay-page-fixture.ts';
import { settleTurns } from '../shared-web/messages/edge-order/edge-order-page-fixture.ts';
import { createGameRoomStateFixture } from '../shared-web/rallar-game-room-state-fixture.ts';

/**
 * Two AR Eye pages in one room, each with its own Rallar session, director relay and messaging stack, and each running
 * the app's own match runtime and director state acceptance. The app binds the `rallar` module singleton, so each page
 * imports the app modules afresh with its own facade in place of that singleton.
 */
const ROOM_REF: GroupRef = { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' };
const DIRECTOR_SESSION_ID = 'director-session';
const PEER_SESSION_ID = 'peer-session';
/** The director relay page fixture signs every page in as one principal, so both sessions are that member's. */
const PRINCIPAL_ID = createDefaultTestSession().clientId;
/** AR Eye's director heartbeat TTL: `DEFAULT_RALLAR_GAME_HEARTBEAT_TTL_MS` in `packages/shared-web/game/match.ts`. */
const HEARTBEAT_TTL_MS = 10_000;
const COMPLETED_MATCH_ID = 'completed-match';

interface ArenaRoom {
    /** The room as every page's room cache holds it; the test replaces it when the server's presence changes. */
    roomState: RallarRoomState;
    /** The room snapshots every page's director status reads; the test replaces an entry to change the appointment. */
    readonly snapshots: GroupSnapshot[];
}

interface ArenaPage {
    readonly relay: DirectorRelayPage;
    readonly match: ArenaRallarGameMatchHandle;
    readonly arenaSnapshotRef: { current: ArenaSnapshot | undefined; };
    /** How many of the messages this page sent on each carrier the test has already delivered. */
    readonly delivered: Record<ALDeliveryCarrier, number>;
    stop(): Promise<void>;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean; }).IS_REACT_ACT_ENVIRONMENT = true;

const pages: ArenaPage[] = [];

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
});

afterEach(async () => {
    for (const page of pages.splice(0)) {
        await page.stop();
    }
    vi.doUnmock('@shared-web/browser/rallar.ts');
    vi.resetModules();
    vi.useRealTimers();
});

describe('an AR Eye director that reloads at Play again', () => {
    it('leaves its peers the completed match and the rematch roster, and loses no ready vote', async () => {
        const room = createArenaRoom();
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        director.arenaSnapshotRef.current = createCompletedArenaSnapshot(room);
        await director.match.publishSnapshot(director.arenaSnapshotRef.current, { reliable: true });
        await deliverSent(director, peer);
        await sendReady(peer, room, true);
        await deliverSent(peer, director);
        await deliverSent(director, peer);
        expect(readReadySessionIds(peer)).toEqual([PEER_SESSION_ID]);

        // Play again on the director's signalled page reloads it (`arena-rematch-controls.tsx`). The tab keeps its
        // session in sessionStorage, so the reloaded page is the same session and still the appointed director.
        await director.stop();
        // A page admits its session to the room's presence under a generation of its own
        // (`browser-session-heartbeat.ts`), so the room every page holds names the reloaded page's generation.
        readmitSession(room, DIRECTOR_SESSION_ID);
        const reloaded = await startArenaPage(DIRECTOR_SESSION_ID, room);
        // Between the reload and the reloaded scene's first frame, the peer's player cancels its ready vote.
        await sendReady(peer, room, false);
        await deliverSent(peer, reloaded);
        // The reloaded scene starts from a new arena and publishes it: `ArenaSceneRuntime` builds
        // `createInitialArenaState` without a snapshot, and `stepArenaScene` publishes it through
        // `publishCurrentArenaSnapshot` to `match.publishSnapshot(snapshot, { reliable: true })`.
        reloaded.arenaSnapshotRef.current ??= toArenaSnapshot(createInitialArenaState(undefined, Date.now()), ROOM_REF.groupId, Date.now());
        await reloaded.match.publishSnapshot(reloaded.arenaSnapshotRef.current, { reliable: true });
        await deliverSent(reloaded, peer);

        expect.soft(peer.arenaSnapshotRef.current?.match).toMatchObject({ matchId: COMPLETED_MATCH_ID, status: 'complete' });
        expect.soft(peer.arenaSnapshotRef.current?.match?.results?.map((result) => result.sessionId).sort()).toEqual(
            [DIRECTOR_SESSION_ID, PEER_SESSION_ID].sort()
        );
        // The roster is still the rematch's, and the cancelled vote the room's leader confirmed is in it.
        expect.soft(readRoster(peer)).toEqual([
            { sessionId: DIRECTOR_SESSION_ID, ready: false },
            { sessionId: PEER_SESSION_ID, ready: false }
        ]);
    });
});

function createArenaRoom(): ArenaRoom {
    const roomState = createGameRoomStateFixture(ROOM_REF, [{
        principalId: PRINCIPAL_ID,
        username: 'hunter',
        role: 'member',
        status: 'active',
        isOwner: false,
        isOnline: true,
        sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID],
        topicGrants: {}
    }]);
    const current = roomState.currentRoom;
    if (!current) {
        throw new Error('The room state fixture carries the current room.');
    }
    const appointment = toDirectorAppointment({
        sessionId: DIRECTOR_SESSION_ID,
        principalId: PRINCIPAL_ID,
        epoch: 1,
        appointedAtEpochMs: Date.now(),
        heartbeatTtlMs: HEARTBEAT_TTL_MS
    });
    const snapshot = { ...current, group: { ...current.group, metadata: { rallarDirector: appointment } } };
    return { roomState: { ...roomState, currentRoom: snapshot }, snapshots: [snapshot] };
}

/** The session's page connected again: the room's presence names it under a new generation. */
function readmitSession(room: ArenaRoom, sessionId: string): void {
    const current = room.roomState.currentRoom;
    if (!current) {
        throw new Error('The room state carries the current room.');
    }
    const readmitted: GroupSnapshot = {
        ...current,
        activeSessions: current.activeSessions.map((session) =>
            session.sessionId === sessionId ? { ...session, generationId: `${session.generationId}-reloaded` } : session
        )
    };
    room.roomState = { ...room.roomState, currentRoom: readmitted };
    room.snapshots[0] = readmitted;
}

/** A completed match both sessions played, as its director holds it. */
function createCompletedArenaSnapshot(room: ArenaRoom): ArenaSnapshot {
    let state = createInitialArenaState(12, 1_000);
    for (const sessionId of [DIRECTOR_SESSION_ID, PEER_SESSION_ID]) {
        state = upsertPlayerPose(state, {
            sessionId,
            username: sessionId,
            color: '#ffffff',
            position: [0, 1.72, 0],
            rotation: [0, 0, 0],
            vitals: createInitialVitalsState(),
            loadout: createInitialLoadoutState(),
            score: 20,
            seq: 1,
            sentAtEpochMs: Date.now()
        }, Date.now());
    }
    const started = startArenaMatch(state, {
        matchId: COMPLETED_MATCH_ID,
        directorSessionId: DIRECTOR_SESSION_ID,
        durationMs: 60_000,
        sentAtEpochMs: Date.now() - 61_000
    }, Date.now() - 61_000);
    expect(started.accepted).toBe(true);
    const completed = finishArenaMatchIfDue(started.state, Date.now());
    expect(completed.match?.status).toBe('complete');
    expect(readRallarGameParticipants(room.roomState.currentRoom, Date.now())).toHaveLength(2);
    return toArenaSnapshot(completed, ROOM_REF.groupId, Date.now());
}

async function sendReady(page: ArenaPage, room: ArenaRoom, ready: boolean): Promise<void> {
    const participant = readRallarGameParticipants(room.roomState.currentRoom, Date.now()).find((entry) => entry.sessionId === page.relay.session.sessionId);
    if (!participant) {
        throw new Error('The page is a room participant.');
    }
    const command: ArenaRematchCommand = {
        kind: 'ready',
        ready,
        sessionId: participant.sessionId,
        participationKey: participant.participationKey,
        completedGameId: COMPLETED_MATCH_ID,
        settingsKey: 'duration:60000:0'
    };
    const counts = { ws: page.relay.page.sent.ws.length, rtc: page.relay.page.sent.rtc.length };
    const sending = page.match.sendIntent({ protocol: GAME_PROTOCOL, kind: 'match-rematch-intent', command });
    await settleTurns();
    // The room's leader confirms a command when it admits it, before the app has accepted it.
    for (const carrier of ['ws', 'rtc'] as const) {
        for (const message of page.relay.page.sent[carrier].slice(counts[carrier])) {
            page.relay.page.acknowledge(carrier, message);
        }
    }
    expect((await sending).status).toBe('sent');
}

function readRoster(page: ArenaPage): readonly { readonly sessionId: string; readonly ready: boolean; }[] | undefined {
    return page.arenaSnapshotRef.current?.match?.rematch?.preparation.players
        .map((player) => ({ sessionId: player.sessionId, ready: player.ready }))
        .sort((left, right) => left.sessionId.localeCompare(right.sessionId));
}

function readReadySessionIds(page: ArenaPage): readonly string[] {
    return page.arenaSnapshotRef.current?.match?.rematch?.preparation.players
        .filter((player) => player.ready)
        .map((player) => player.sessionId) ?? [];
}

/** Hands every message the sender sent since the last call to the receiver, on the carrier it was sent on. */
async function deliverSent(from: ArenaPage, to: ArenaPage): Promise<void> {
    for (const carrier of ['ws', 'rtc'] as const) {
        const sent: readonly ALMessage[] = from.relay.page.sent[carrier];
        const pending = sent.slice(from.delivered[carrier]);
        from.delivered[carrier] = sent.length;
        for (const message of pending) {
            await to.relay.page.deliver(carrier, message);
            await settleTurns();
        }
    }
    await settleTurns();
}

async function startArenaPage(sessionId: string, room: ArenaRoom): Promise<ArenaPage> {
    const relay = createDirectorRelayPage(sessionId, room.snapshots);
    const rallar = createArenaPageFacade(relay, room);
    vi.resetModules();
    vi.doMock('@shared-web/browser/rallar.ts', () => ({ rallar }));
    const { createArenaMatchRuntime } = await import(
        '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/create-arena-match-runtime.ts'
    );
    const { useArenaStateAcceptance } = await import(
        '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/state/use-arena-state-acceptance.ts'
    );
    vi.doUnmock('@shared-web/browser/rallar.ts');
    const arenaSnapshotRef: { current: ArenaSnapshot | undefined; } = { current: undefined };
    const arenaMatchRef: { current: ArenaRallarGameMatchHandle | undefined; } = { current: undefined };
    const roomIdRef = { current: ROOM_REF.groupId as string | undefined };
    const ignore = () => {};
    const stateInput = {
        setError: ignore,
        nowMs: () => Date.now(),
        arenaMatchRef,
        arenaSnapshotRef,
        roomIdRef,
        setActiveEvent: ignore,
        setArenaSnapshot: ignore,
        setPickupAcceptances: ignore,
        setRemoteEvents: ignore,
        setRemotePlayerHits: ignore,
        publishMatchLifecycleOutput: async () => {}
    };
    const acceptance = await renderStateAcceptance(() => useArenaStateAcceptance(stateInput));
    const match = createArenaMatchRuntime(
        {
            ...acceptance.value,
            acceptMotionMessage: ignore,
            acceptPeerShot: ignore,
            acceptDirectorOutput: ignore,
            nowMs: () => Date.now(),
            arenaMatchRef,
            arenaSnapshotRef,
            isCurrentNetworkGeneration: () => true,
            roomIdRef,
            setActiveEvent: ignore,
            setArenaSnapshot: ignore,
            setRemoteEvents: ignore
        },
        1,
        ROOM_REF.groupId
    );
    arenaMatchRef.current = match;
    await match.start();
    await settleTurns();
    const page: ArenaPage = {
        relay,
        match,
        arenaSnapshotRef,
        delivered: { ws: relay.page.sent.ws.length, rtc: relay.page.sent.rtc.length },
        stop: async () => {
            match.stop();
            await acceptance.unmount();
        }
    };
    pages.push(page);
    return page;
}

/** Renders the app's state acceptance hook once and holds what it returned. */
async function renderStateAcceptance<T>(
    useValue: () => T
): Promise<{ readonly value: T; unmount(): Promise<void>; }> {
    const container = document.createElement('div');
    document.body.append(container);
    const root: Root = createRoot(container);
    const holder: { value?: T; } = {};
    function Holder() {
        holder.value = useValue();
        return null;
    }
    await act(async () => root.render(createElement(Holder)));
    if (holder.value === undefined) {
        throw new Error('The state acceptance hook did not render.');
    }
    return {
        value: holder.value,
        unmount: async () => {
            await act(async () => root.unmount());
            container.remove();
        }
    };
}

/** One page's Rallar facade: its own session, director status and relay, and the room state the test fixes. */
function createArenaPageFacade(page: DirectorRelayPage, room: ArenaRoom): RallarGameRallarFacade {
    const base = createRallarFacade();
    const subscribeNone = () => () => {};
    return {
        session: () => page.session,
        subscriptions: base.subscriptions,
        rooms: {
            ...base.rooms,
            state: () => room.roomState,
            onChange: subscribeNone,
            waitForPresence: () => Promise.reject(new Error('No page in this test waits for presence.'))
        },
        people: { ...base.people, onChange: subscribeNone },
        director: {
            ...base.director,
            status: (target, options) => page.status.read(target, options),
            onStatus: (listener) => page.status.onStatus(listener),
            createRelay: (config) => page.runtime.create(config)
        },
        rtc: { ...base.rtc, onStatus: subscribeNone },
        realtime: { ...base.realtime, onJson: subscribeNone },
        messages: { ...base.messages, ws: { ...base.messages.ws, onMessage: subscribeNone } },
        ws: base.ws
    };
}
