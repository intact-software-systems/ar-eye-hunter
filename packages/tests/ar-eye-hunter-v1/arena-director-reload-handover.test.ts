// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
import { createRallarFacade, type RallarFacade } from '@shared-web/browser/rallar.ts';
import type { RallarRoomState } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import { resolveRallarGameTypeIds } from '@shared-web/game/match.ts';
import type { RallarGameRallarFacade } from '@shared-web/game/mod.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { GroupRef, GroupRole, GroupSnapshot } from '@shared/api/group-types.ts';
import { changeRoomDirectorSuccession } from '@shared/api/room-directors/change-room-director-succession.ts';
import {
    decodeRoomDirectorSuccessionCommand,
    readRoomDirectorSuccession,
    type RoomDirectorSuccession
} from '@shared/api/room-directors/room-director-succession-record.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';

import { GAME_PROTOCOL, type ArenaSnapshot, type ShotAccepted } from '@ar-eye-hunter/arena-contracts.ts';
import { finishArenaMatchIfDue, startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import { createInitialVitalsState } from '@ar-eye-hunter/arena-player-state.ts';
import { applyArenaRematchCommand, type ArenaRematchCommand } from '@ar-eye-hunter/arena-rematch.ts';
import { createInitialLoadoutState } from '@ar-eye-hunter/arena-weapons.ts';
import { createInitialArenaState, hydrateArenaSnapshot, toArenaSnapshot, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';
import type { RallarDirectorStatus } from '@shared-web/browser/rallar.ts';
import { GAME_DIRECTOR_TOPIC_ID } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import type { ArenaMatchHandle } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/create-arena-match-handle.ts';
import type { ArenaDirectorRelease } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/hand-over-arena-director.ts';
import type { ArenaMatchStartRefusal } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/state/use-arena-match-start-state.ts';

import { createDefaultTestSession } from '../shared-web/api-middleware-test-double.ts';
import { toDirectorAppointment } from '../shared-web/director-group-snapshot-fixture.ts';
import { createDirectorRelayPage, type DirectorRelayPage } from '../shared-web/director/director-relay-page-fixture.ts';
import { settleTurns } from '../shared-web/messages/edge-order/edge-order-page-fixture.ts';
import { createGameRoomStateFixture } from '../shared-web/rallar-game-room-state-fixture.ts';
import { toExpiredRoomState } from '../shared-web/rooms/to-expired-room-state.ts';
import { createLiveArenaSnapshotFixture, type LiveArenaSnapshotFixture } from './live-arena-snapshot-fixture.ts';

/**
 * Two AR Eye pages in one room, each with its own Rallar session, director relay and messaging stack, and each running
 * the app's own match runtime, director state acceptance and director hand-over. The app binds the `rallar` module
 * singleton, so each page imports the app modules afresh with its own facade in place of that singleton. The room's
 * director changes go through the server's succession rule, `changeRoomDirectorSuccession`, at the test clock.
 */
const ROOM_REF: GroupRef = { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' };
const DIRECTOR_SESSION_ID = 'director-session';
const PEER_SESSION_ID = 'peer-session';
/** A player page that joined after the match completed and has received none of the room's state. */
const LATE_SESSION_ID = 'arrived-late-session';
/** The director relay page fixture signs every page in as one principal, so both sessions are that member's. */
const PRINCIPAL_ID = createDefaultTestSession().clientId;
/** AR Eye's director heartbeat TTL: `DEFAULT_RALLAR_GAME_HEARTBEAT_TTL_MS` in `packages/shared-web/game/match.ts`. */
const HEARTBEAT_TTL_MS = 10_000;
/** The hand-over waits two heartbeat TTLs for its successor (`hand-over-arena-director.ts`). */
const HAND_OVER_BOUND_MS = 2 * HEARTBEAT_TTL_MS;
/** A new director waits one player-hosted reconnect window for its players' state (`PLAYER_HOSTED_ROOM_DIRECTOR_POLICY`). */
const RECONNECT_WINDOW_MS = 5_000;
const COMPLETED_MATCH_ID = 'completed-match';
const ACCEPTED_SHOT: ShotAccepted = {
    shot: {
        sessionId: DIRECTOR_SESSION_ID,
        username: 'director',
        color: '#00ffaa',
        origin: [0, 2, 0],
        direction: [0, 0, 1],
        seq: 1,
        sentAtEpochMs: 1_000_000,
        weaponKind: 'pulse-rifle'
    },
    hit: false,
    impact: [0, 2, 4],
    scoreDelta: 0,
    combo: 0,
    multiplier: 1,
    overdrive: 0,
    revision: 1,
    acceptedAtEpochMs: 1_000_000
};

interface ArenaRoom {
    /** The latest server time every page can prove; undefined while the pages hold none. */
    readLatestServerEpochMs: () => number | undefined;
    /** The room as every page's room cache holds it; the test replaces it when the server's presence changes. */
    roomState: RallarRoomState;
    /** The room snapshots every page's director status reads; the test replaces an entry to change the appointment. */
    readonly snapshots: GroupSnapshot[];
    /** Every director command the room admitted or refused, in order. */
    readonly commands: RoomDirectorSuccession.Command[];
}

interface ArenaPage extends LiveArenaSnapshotFixture {
    readonly relay: DirectorRelayPage;
    readonly match: ArenaMatchHandle;
    /** How many of the messages this page sent on each carrier the test has already delivered. */
    readonly delivered: Record<ALDeliveryCarrier, number>;
    readonly roomIdRef: { current: string | undefined; };
    /** The page's network generation; its abort ends what the page started in the room. */
    readonly network: AbortController;
    /** Every director status the page's appointment set. */
    readonly directorStatuses: RallarDirectorStatus[];
    /** Why the page refused its host's match starts. */
    readonly startRefusals: ArenaMatchStartRefusal[];
    /** Whether the page holds its arena back while it asks its players for theirs (`ArenaDirectorStateRecovery`). */
    holdsArena(): boolean;
    /** The page's director hand-over before its reload, as its "Play again" runs it (`ArenaDirectorAppointment`). */
    handOver(signal?: AbortSignal): Promise<ArenaDirectorRelease>;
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
    it('hands the room to its peer first, which keeps the completed match, the roster and a cancelled vote', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        await playCompletedMatch(room, director, peer);

        // Play again on the director's signalled page hands the room over before it reloads (`arena-rematch-controls.tsx`).
        const released = await deliverUntilSettled(director.handOver(), [[director, peer], [peer, director]]);
        expect(released).toBe('released');
        expect(readAppointedSessionId(room)).toBe(PEER_SESSION_ID);
        // The page's director status follows the appointment its succession made.
        expect(director.directorStatuses.at(-1)?.appointment?.sessionId).toBe(PEER_SESSION_ID);

        // The tab keeps its session in sessionStorage, so the reloaded page is the same session, a player of the room.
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
        reloaded.setArenaSnapshot(
            reloaded.arenaSnapshotRef.current ?? toArenaSnapshot(createInitialArenaState(undefined, Date.now()), ROOM_REF.groupId, Date.now())
        );
        await reloaded.match.publishSnapshot(reloaded.arenaSnapshotRef.current!, { reliable: true });
        await deliverSent(reloaded, peer);

        expect(peer.arenaSnapshotRef.current?.match).toMatchObject({ matchId: COMPLETED_MATCH_ID, status: 'complete' });
        expect(peer.arenaSnapshotRef.current?.match?.results?.map((result) => result.sessionId).sort()).toEqual(
            [DIRECTOR_SESSION_ID, PEER_SESSION_ID].sort()
        );
        // The roster is still the rematch's, and the cancelled vote the room's new leader admitted is in it.
        expect(readRoster(peer)).toEqual([
            { sessionId: DIRECTOR_SESSION_ID, ready: false },
            { sessionId: PEER_SESSION_ID, ready: false }
        ]);
    });

    it('sends a shot of the tick that was open when it appointed its successor', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        await playCompletedMatch(room, director, peer);
        const handingOver = director.handOver();
        await settleTurns();
        await deliverSent(director, peer);
        await deliverSent(peer, director);
        // The hand-over reads the players' answers each quarter of a second, and appoints at the next read.
        await vi.advanceTimersByTimeAsync(200);
        expect(readAppointedSessionId(room)).toBe(DIRECTOR_SESSION_ID);
        director.match.combatTick.addShot(ACCEPTED_SHOT);
        await vi.advanceTimersByTimeAsync(50);
        expect(readAppointedSessionId(room)).toBe(PEER_SESSION_ID);

        expect(JSON.stringify([director.relay.page.sent.rtc, director.relay.page.sent.ws])).toContain('director-combat-tick');
        await deliverUntilSettled(handingOver, [[director, peer], [peer, director]]);
    });

    // The election ranks a page by its last capability report, and a page reports when it attempts an appointment, so
    // the page that loaded last ranks first; it holds none of the room's state until the director's next snapshot.
    it('appoints the peer that holds its completed match, not a player page that holds none of it', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID, LATE_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        const late = await startArenaPage(LATE_SESSION_ID, room);
        await settleDirectorRecovery(director, [peer, late]);
        await playCompletedMatch(room, director, peer);
        expect(late.arenaSnapshotRef.current).toBeUndefined();

        const released = await deliverUntilSettled(director.handOver(), [
            [director, [peer, late]],
            [peer, [director, late]],
            [late, [director, peer]]
        ]);

        expect(released).toBe('released');
        expect(room.commands.filter((command) => command.operation === 'appoint')).toEqual([
            expect.objectContaining({ targetSessionId: PEER_SESSION_ID })
        ]);
        expect(readAppointedSessionId(room)).toBe(PEER_SESSION_ID);
    });

    it('keeps the room and its build when no other player shows it holds the completed match within the bound', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, LATE_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const late = await startArenaPage(LATE_SESSION_ID, room);
        // The director asked the late page for its arena when it started, before it held the match; the late page
        // answered that it holds none, so the director published nothing.
        await deliverFor(RECONNECT_WINDOW_MS, [[director, late], [late, director]]);
        expect(late.arenaSnapshotRef.current).toBeUndefined();
        director.setArenaSnapshot(createCompletedArenaSnapshot(room, [DIRECTOR_SESSION_ID, LATE_SESSION_ID]));

        const handingOver = director.handOver();
        // The late page hears the offer but holds no snapshot of the room, so it does not answer.
        await deliverFor(HAND_OVER_BOUND_MS + 1_000, [[director, late], [late, director]]);

        expect(await handingOver).toBe('kept');
        expect(room.commands).toEqual([]);
        expect(readAppointedSessionId(room)).toBe(DIRECTOR_SESSION_ID);
    });

    it('keeps the room and its build when its successor shows no heartbeat and snapshot within the bound', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        await playCompletedMatch(room, director, peer);

        const handingOver = director.handOver();
        await deliverUntil(() => readAppointedSessionId(room) === PEER_SESSION_ID, [[director, peer], [peer, director]]);
        // Nothing the successor sends reaches the director after its answer.
        await vi.advanceTimersByTimeAsync(HAND_OVER_BOUND_MS - 2_000);
        expect(await isSettled(handingOver)).toBe(false);
        await vi.advanceTimersByTimeAsync(3_000);

        expect(await handingOver).toBe('kept');
        expect(readAppointedSessionId(room)).toBe(DIRECTOR_SESSION_ID);
        expect(director.arenaSnapshotRef.current?.match).toMatchObject({ matchId: COMPLETED_MATCH_ID, status: 'complete' });
        expect(peer.arenaSnapshotRef.current?.match).toMatchObject({ matchId: COMPLETED_MATCH_ID, status: 'complete' });
        expect(readReadySessionIds(peer)).toEqual([PEER_SESSION_ID]);
    });

    // Only a room owner or admin appoints another session (`changeRoomDirectorSuccession`).
    it('answers that the room has another director when it cannot take the room back from a successor that did not catch up', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        await playCompletedMatch(room, director, peer);

        const handingOver = director.handOver();
        await deliverUntil(() => readAppointedSessionId(room) === PEER_SESSION_ID, [[director, peer], [peer, director]]);
        changeMemberRole(room, 'member');
        await vi.advanceTimersByTimeAsync(HAND_OVER_BOUND_MS);

        expect(await handingOver).toBe('superseded');
        expect(room.commands.map((command) => command.operation)).toEqual(['configure', 'appoint', 'appoint']);
        expect(readAppointedSessionId(room)).toBe(PEER_SESSION_ID);
    });

    it('stops at once when its page leaves the room while it waits for its successor', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        await playCompletedMatch(room, director, peer);

        const handingOver = director.handOver();
        await deliverUntil(() => readAppointedSessionId(room) === PEER_SESSION_ID, [[director, peer], [peer, director]]);
        const commands = room.commands.length;
        const stopped = expect(handingOver).rejects.toThrow('The page left the room.');
        director.network.abort(new Error('The page left the room.'));
        await vi.advanceTimersByTimeAsync(500);

        await stopped;
        expect(room.commands).toHaveLength(commands);
    });

    it('asks its successor again for the snapshot when its first request was not sent', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        await playCompletedMatch(room, director, peer);
        const requestSync = director.match.requestSync.bind(director.match);
        const requests = vi.spyOn(director.match, 'requestSync')
            .mockRejectedValueOnce(new Error('The director relay is reconnecting.'))
            .mockImplementation(requestSync);

        const released = await deliverUntilSettled(director.handOver(), [[director, peer], [peer, director]]);

        expect(released).toBe('released');
        expect(requests.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    it('offers its match again until a player answers, so a lost offer does not keep the room', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        await playCompletedMatch(room, director, peer);
        const offers = vi.spyOn(director.match, 'publishEvent');

        const handingOver = director.handOver();
        await settleTurns();
        // The first offer is lost on its way to the peer.
        discardSent(director);
        const released = await deliverUntilSettled(handingOver, [[director, peer], [peer, director]]);

        expect(released).toBe('released');
        expect(offers.mock.calls.filter(([event]) => event.kind === 'director-hand-over-offer').length)
            .toBeGreaterThanOrEqual(2);
        expect(readAppointedSessionId(room)).toBe(PEER_SESSION_ID);
    });

    // A page that starts to direct holds its arena back while it asks its players for theirs, and a page has one open
    // offer (`ArenaDirectorOfferAnswers`), so a hand-over started then offers once that ends.
    it('offers the room only once it took the newer arena its players hold when it hands over as it starts to direct', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID, LATE_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        const late = await startArenaPage(LATE_SESSION_ID, room);
        await settleDirectorRecovery(director, [peer, late]);
        const newest = await playReadyVoteOnlyPeerHolds(room, director, peer, late);
        await director.stop();
        appointSession(room, LATE_SESSION_ID);
        const routes: ArenaRoutes = [[late, peer], [peer, late]];
        await deliverUntil(() => late.holdsArena(), routes);

        const handingOver = late.handOver();
        await deliverUntil(() => room.commands.some((command) => command.operation === 'appoint'), routes);

        expect(late.arenaSnapshotRef.current?.revision).toBe(newest.revision);
        expect(await deliverUntilSettled(handingOver, routes)).toBe('released');
        expect(readAppointedSessionId(room)).toBe(PEER_SESSION_ID);
    });

    // The election ranks only the pages whose capability report it still counts; a page answers the offer without one.
    it('appoints the answering page that holds the newest revision of its match when the election ranks none of them', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID, LATE_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        const late = await startArenaPage(LATE_SESSION_ID, room);
        await settleDirectorRecovery(director, [peer, late]);
        const completed = createCompletedArenaSnapshot(room);
        director.setArenaSnapshot(completed);
        late.setArenaSnapshot(completed);
        peer.setArenaSnapshot({ ...completed, revision: completed.revision + 1 });
        vi.spyOn(director.match, 'election').mockReturnValue({ ...director.match.election(), candidates: [] });

        // The late page's answer reaches the director before the peer's, within one read of the answers.
        await deliverUntilSettled(director.handOver(), [[director, [peer, late]], [late, director], [peer, director]]);

        expect(room.commands.filter((command) => command.operation === 'appoint')).toEqual([
            expect.objectContaining({ targetSessionId: PEER_SESSION_ID })
        ]);
    });

    it('keeps the room when its page has moved to another room since Play again', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        await startArenaPage(PEER_SESSION_ID, room);
        director.roomIdRef.current = 'another-arena';

        expect(await director.handOver()).toBe('kept');
        expect(room.commands).toEqual([]);
    });

    it('appoints no successor by a room that expired after its player answered the offer', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        await playCompletedMatch(room, director, peer);

        const handingOver = director.handOver();
        await settleTurns();
        await deliverSent(director, peer);
        await deliverSent(peer, director);
        room.roomState = toExpiredRoomState(room.roomState);
        await deliverFor(HAND_OVER_BOUND_MS + 1_000, [[director, peer], [peer, director]]);

        expect(await handingOver).toBe('kept');
        expect(room.commands).toEqual([]);
    });

    it('reloads at once when no other player session is in the room', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);

        expect(await director.handOver()).toBe('released');
        expect(room.commands).toEqual([]);
    });

    it('keeps the room while its page holds no server time to tell whether another player is in it', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        await startArenaPage(PEER_SESSION_ID, room);
        room.readLatestServerEpochMs = () => undefined;

        expect(await director.handOver()).toBe('kept');
        expect(room.commands).toEqual([]);
    });

    it('keeps the room when its peer is present by server time, though the device clock passed the peer\'s lease', async () => {
        const room = createArenaRoom({ role: 'member', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const serverEpochMs = Date.now();
        room.readLatestServerEpochMs = () => serverEpochMs;
        // The room's leases last 60 s.
        vi.setSystemTime(serverEpochMs + 60_001);

        expect(await director.handOver()).toBe('kept');
    });

    // A series occurrence refuses succession (`computeGroupDirectorAppointment`), so its director cannot hand over.
    it('keeps the room and its build in a series occurrence while its peer is in the room', async () => {
        const room = createArenaRoom({
            role: 'owner',
            sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID],
            metadata: { rallarSessionSchedule: { revision: 1, startsAtEpochMs: 900_000, cancelledAtEpochMs: null, seriesId: 'series-1' } }
        });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        await startArenaPage(PEER_SESSION_ID, room);

        expect(await director.handOver()).toBe('kept');
        expect(room.commands).toEqual([]);
    });

    // Only a room owner or admin appoints another session (`changeRoomDirectorSuccession`).
    it('keeps the room and its build when it directs as a member', async () => {
        const room = createArenaRoom({ role: 'member', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        await startArenaPage(PEER_SESSION_ID, room);

        expect(await director.handOver()).toBe('kept');
        expect(room.commands).toEqual([]);
    });
});

describe('an AR Eye director that its players ask for the match', () => {
    it('answers all requests within 250 ms with one snapshot, which each asking page takes', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID, LATE_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const players = [await startArenaPage(PEER_SESSION_ID, room), await startArenaPage(LATE_SESSION_ID, room)];
        await settleDirectorRecovery(director, players);
        director.setArenaSnapshot(createCompletedArenaSnapshot(room));
        const sentBefore = countSentSnapshots(director);

        for (const player of [...players, ...players]) {
            void player.match.requestSync({ reason: 'arena-peer-ready' }).catch(() => {});
            await settleTurns();
            await deliverSent(player, director);
        }
        expect(countSentSnapshots(director) - sentBefore).toBe(0);
        await deliverFor(1_000, [[director, players]]);

        expect(countSentSnapshots(director) - sentBefore).toBe(1);
        for (const player of players) {
            expect(player.arenaSnapshotRef.current?.match?.matchId).toBe(COMPLETED_MATCH_ID);
        }
    });
});

describe('an AR Eye player page that holds a completed match', () => {
    // The wipe of D1116 Q9: the director's page came back without the room's state and its scene published a new arena.
    it('keeps the match when the room\'s director page comes back without it and publishes a new arena', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        await playCompletedMatch(room, director, peer);

        await director.stop();
        readmitSession(room, DIRECTOR_SESSION_ID);
        const reloaded = await startArenaPage(DIRECTOR_SESSION_ID, room);
        reloaded.setArenaSnapshot(toArenaSnapshot(createInitialArenaState(undefined, Date.now()), ROOM_REF.groupId, Date.now()));
        expect((await reloaded.match.publishSnapshot(reloaded.arenaSnapshotRef.current!, { reliable: true })).status).toBe('sent');
        await deliverSent(reloaded, peer);

        expect(peer.arenaSnapshotRef.current?.match).toMatchObject({ matchId: COMPLETED_MATCH_ID, status: 'complete' });
        expect(readReadySessionIds(peer)).toEqual([PEER_SESSION_ID]);
    });

    it('takes the rematch its director starts from that match', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        await playCompletedMatch(room, director, peer);
        director.setArenaSnapshot(startRematchSnapshot(room, director.arenaSnapshotRef.current!));
        await director.match.publishSnapshot(director.arenaSnapshotRef.current!, { reliable: true });
        await deliverSent(director, peer);

        expect(peer.arenaSnapshotRef.current?.match).toMatchObject({ status: 'active' });
        expect(peer.arenaSnapshotRef.current?.match?.matchId).not.toBe(COMPLETED_MATCH_ID);
    });
});

describe('an AR Eye page that becomes its room\'s director', () => {
    // A reloaded director keeps its appointment, which names its session, and its scene starts without the room's state.
    it('takes a player\'s completed match when it comes back without it, and the room plays on: ready, then a rematch', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        await playCompletedMatch(room, director, peer);

        await director.stop();
        readmitSession(room, DIRECTOR_SESSION_ID);
        const reloaded = await startArenaPage(DIRECTOR_SESSION_ID, room);
        await deliverUntil(
            () => reloaded.arenaSnapshotRef.current?.match?.matchId === COMPLETED_MATCH_ID,
            [[reloaded, peer], [peer, reloaded]]
        );
        expect(readReadySessionIds(reloaded)).toEqual([PEER_SESSION_ID]);

        await sendRematchCommand(reloaded, room, { kind: 'ready', ready: true });
        await deliverSent(reloaded, peer);
        expect([...readReadySessionIds(peer)].sort()).toEqual([DIRECTOR_SESSION_ID, PEER_SESSION_ID].sort());

        await sendRematchCommand(reloaded, room, { kind: 'start' });
        await deliverSent(reloaded, peer);
        expect(peer.arenaSnapshotRef.current?.match).toMatchObject({ status: 'active' });
        expect(peer.arenaSnapshotRef.current?.match?.matchId).not.toBe(COMPLETED_MATCH_ID);
    });

    // The page judges a command that reaches it while it holds its arena back once it took the player's match, not
    // against the arena it came back with.
    it('judges a ready vote that reaches it before its players answered against the completed match it then takes', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        await playCompletedMatch(room, director, peer);

        await director.stop();
        readmitSession(room, DIRECTOR_SESSION_ID);
        const reloaded = await startArenaPage(DIRECTOR_SESSION_ID, room);
        // The peer's answer to the offer has not reached the reloaded page when the peer withdraws its ready vote.
        await deliverUntil(
            () => peer.relay.page.sent.ws.length + peer.relay.page.sent.rtc.length > peer.delivered.ws + peer.delivered.rtc,
            [[reloaded, peer]]
        );
        await sendReady(peer, room, false);
        await deliverUntil(
            () => reloaded.arenaSnapshotRef.current?.match?.matchId === COMPLETED_MATCH_ID,
            [[reloaded, peer], [peer, reloaded]]
        );
        await deliverFor(1_000, [[reloaded, peer], [peer, reloaded]]);

        expect(readRoster(reloaded)).toEqual([
            { sessionId: DIRECTOR_SESSION_ID, ready: false },
            { sessionId: PEER_SESSION_ID, ready: false }
        ]);
        expect(readRoster(peer)).toEqual(readRoster(reloaded));
    });

    it('takes the newer revision a player holds when it missed the room\'s last ready vote', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID, LATE_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        const late = await startArenaPage(LATE_SESSION_ID, room);
        await settleDirectorRecovery(director, [peer, late]);
        const newest = await playReadyVoteOnlyPeerHolds(room, director, peer, late);

        // The director's tab closed, and the room elected the late page.
        await director.stop();
        appointSession(room, LATE_SESSION_ID);
        await deliverUntil(
            () => late.arenaSnapshotRef.current?.revision === newest.revision,
            [[late, peer], [peer, late]]
        );

        expect(readReadySessionIds(late)).toEqual([PEER_SESSION_ID]);
    });

    // The rematch is a new match at the arena's next revision (`startPreparedArenaMatch`).
    it('takes the rematch a player holds when it holds only the completed match, and the player keeps it', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID, LATE_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        const late = await startArenaPage(LATE_SESSION_ID, room);
        await settleDirectorRecovery(director, [peer, late]);
        director.setArenaSnapshot(createCompletedArenaSnapshot(room));
        await director.match.publishSnapshot(director.arenaSnapshotRef.current!, { reliable: true });
        await deliverSent(director, [peer, late]);
        await sendReady(peer, room, true);
        await deliverSent(peer, director);
        await deliverSent(director, [peer, late]);
        const completed = late.arenaSnapshotRef.current!;
        expect(completed.match).toMatchObject({ matchId: COMPLETED_MATCH_ID, status: 'complete' });
        // The snapshot that starts the rematch reaches the peer only.
        director.setArenaSnapshot(startRematchSnapshot(room, director.arenaSnapshotRef.current!));
        await director.match.publishSnapshot(director.arenaSnapshotRef.current!, { reliable: true });
        await deliverSent(director, peer);
        const rematch = peer.arenaSnapshotRef.current!;
        expect(rematch.match).toMatchObject({ status: 'active' });
        expect(rematch.revision).toBeGreaterThan(completed.revision);

        await director.stop();
        appointSession(room, LATE_SESSION_ID);
        await deliverUntil(
            () => late.arenaSnapshotRef.current?.match?.matchId === rematch.match?.matchId,
            [[late, peer], [peer, late]]
        );
        await deliverFor(1_000, [[late, peer], [peer, late]]);

        expect(peer.arenaSnapshotRef.current?.match?.matchId).toBe(rematch.match?.matchId);
        expect(peer.arenaSnapshotRef.current?.revision).toBeGreaterThanOrEqual(rematch.revision);
    });

    it('ends its hold once the players still in the room answered when a player leaves the room while it asks', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID, LATE_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        const late = await startArenaPage(LATE_SESSION_ID, room);
        await settleDirectorRecovery(director, [peer, late]);
        await director.stop();
        appointSession(room, LATE_SESSION_ID);
        const routes: ArenaRoutes = [[late, peer], [peer, late]];
        await deliverUntil(() => late.holdsArena(), routes);
        await deliverFor(1_000, routes);
        // The closed director tab's session is still in the room's presence, and answers nothing.
        expect(late.holdsArena()).toBe(true);

        leaveRoom(room, DIRECTOR_SESSION_ID);
        await deliverFor(500, routes);

        expect(late.holdsArena()).toBe(false);
    });

    it('ends its hold once the room expired while it asks, since it takes no player\'s answer by that room', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        const routes: ArenaRoutes = [[director, peer]];
        await deliverFor(1_000, routes);
        expect(director.holdsArena()).toBe(true);

        room.roomState = toExpiredRoomState(room.roomState);
        await deliverFor(500, routes);

        expect(director.holdsArena()).toBe(false);
    });

    it('keeps the players of its arena when the room expires after only one of them answered', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID, LATE_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        const late = await startArenaPage(LATE_SESSION_ID, room);
        await settleDirectorRecovery(director, [peer, late]);
        await playReadyVoteOnlyPeerHolds(room, director, peer, late);
        const readPlayerIds = () => late.arenaSnapshotRef.current?.players.map((player) => player.sessionId);
        const before = readPlayerIds();
        expect(before).toHaveLength(2);
        await director.stop();
        appointSession(room, LATE_SESSION_ID);
        const routes: ArenaRoutes = [[late, peer], [peer, late]];
        await deliverUntil(() => late.holdsArena(), routes);
        await deliverFor(1_000, routes);
        expect(late.holdsArena()).toBe(true);

        room.roomState = toExpiredRoomState(room.roomState);
        await deliverFor(500, routes);

        expect(late.holdsArena()).toBe(false);
        expect(readPlayerIds()).toEqual(before);
    });

    it('does not take itself to be alone while its page holds no server time, and asks its players once it does', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, PEER_SESSION_ID, LATE_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const peer = await startArenaPage(PEER_SESSION_ID, room);
        const late = await startArenaPage(LATE_SESSION_ID, room);
        await settleDirectorRecovery(director, [peer, late]);
        const newest = await playReadyVoteOnlyPeerHolds(room, director, peer, late);
        await director.stop();
        room.readLatestServerEpochMs = () => undefined;
        appointSession(room, LATE_SESSION_ID);
        const routes: ArenaRoutes = [[late, peer], [peer, late]];
        await deliverUntil(() => late.holdsArena(), routes);
        await deliverFor(1_000, routes);
        expect(late.holdsArena()).toBe(true);

        room.readLatestServerEpochMs = () => Date.now();
        await deliverUntil(() => late.arenaSnapshotRef.current?.revision === newest.revision, routes);

        expect(readReadySessionIds(late)).toEqual([PEER_SESSION_ID]);
    });

    it('publishes the arena it holds once one reconnect window passes without a player\'s answer', async () => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, LATE_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const late = await startArenaPage(LATE_SESSION_ID, room);
        const own = toArenaSnapshot(createInitialArenaState(undefined, Date.now()), ROOM_REF.groupId, Date.now());
        director.setArenaSnapshot(own);

        // The late page's answers do not reach the director.
        await deliverFor(RECONNECT_WINDOW_MS - 1_000, [[director, late]]);
        expect(late.arenaSnapshotRef.current).toBeUndefined();
        await deliverFor(2_000, [[director, late]]);

        expect(late.arenaSnapshotRef.current?.revision).toBe(own.revision);
    });

    // The start waits for the director's reconnect window, which a player that stays silent holds open to its end. The
    // age is what the page's clock shows then: its timers ran 100 ms late, or its machine slept 2 s into the window.
    it.each([
        { waitedMs: 0, lateMs: 100, started: true, refusals: [] },
        { waitedMs: 2_000, lateMs: 180_000, started: false, refusals: [{ reason: 'not-in-time' }] }
    ])('judges its host\'s start after the window when its clock is $lateMs ms late', async ({ waitedMs, lateMs, started, refusals }) => {
        const room = createArenaRoom({ role: 'owner', sessionIds: [DIRECTOR_SESSION_ID, LATE_SESSION_ID] });
        const director = await startArenaPage(DIRECTOR_SESSION_ID, room);
        const silent = await startArenaPage(LATE_SESSION_ID, room);
        director.setArenaSnapshot(toArenaSnapshot(createInitialArenaState(undefined, Date.now()), ROOM_REF.groupId, Date.now()));
        // These pages have no motion lane, so the send of a started match fails at the snapshot that follows the start.
        void director.match.sendIntent({
            protocol: GAME_PROTOCOL,
            kind: 'match-start-intent',
            intent: { matchId: 'waited-start', directorSessionId: DIRECTOR_SESSION_ID, durationMs: 60_000, sentAtEpochMs: Date.now() }
        }).catch(() => {});
        await deliverFor(waitedMs, [[director, silent]]);
        vi.setSystemTime(Date.now() + lateMs);
        expect(director.holdsArena()).toBe(true);
        await deliverUntil(() => !director.holdsArena(), [[director, silent]]);

        expect(director.arenaSnapshotRef.current?.match !== undefined).toBe(started);
        expect(director.startRefusals).toEqual(refusals);
    });
});

interface ArenaRoomInput {
    readonly role: GroupRole;
    readonly sessionIds: readonly string[];
    readonly metadata?: ApiJsonObject;
}

/** A room its director session directs under an appointment made before the room had a succession policy. */
function createArenaRoom(input: ArenaRoomInput): ArenaRoom {
    const roomState = createGameRoomStateFixture(ROOM_REF, [{
        principalId: PRINCIPAL_ID,
        username: 'hunter',
        role: input.role,
        status: 'active',
        isOwner: input.role === 'owner',
        isOnline: true,
        sessionIds: [...input.sessionIds],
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
    const snapshot = {
        ...current,
        group: { ...current.group, metadata: { ...input.metadata, rallarDirector: appointment } }
    };
    return {
        readLatestServerEpochMs: () => Date.now(),
        roomState: { ...roomState, currentRoom: snapshot, shownRoom: snapshot },
        snapshots: [snapshot],
        commands: []
    };
}

/** The room every page holds after a change the server made. */
function replaceRoom(room: ArenaRoom, snapshot: GroupSnapshot): void {
    room.roomState = { ...room.roomState, currentRoom: snapshot, shownRoom: snapshot };
    room.snapshots[0] = snapshot;
}

/** The room's one member, whose sessions are every page's, now holds the given role. */
function changeMemberRole(room: ArenaRoom, role: GroupRole): void {
    const current = room.snapshots[0];
    replaceRoom(room, { ...current, members: current.members.map((member) => ({ ...member, role })) });
    room.roomState = { ...room.roomState, members: room.roomState.members.map((member) => ({ ...member, role })) };
}

/** The session's page connected again: the room's presence names it under a new generation. */
function readmitSession(room: ArenaRoom, sessionId: string): void {
    const current = room.snapshots[0];
    replaceRoom(room, {
        ...current,
        activeSessions: current.activeSessions.map((session) =>
            session.sessionId === sessionId ? { ...session, generationId: `${session.generationId}-reloaded` } : session
        )
    });
}

/** The session's page left the room: its presence no longer names it. */
function leaveRoom(room: ArenaRoom, sessionId: string): void {
    const current = room.snapshots[0];
    replaceRoom(room, { ...current, activeSessions: current.activeSessions.filter((session) => session.sessionId !== sessionId) });
}

/** The room appointed the session's page as an elected appointment does, at the next director epoch. */
function appointSession(room: ArenaRoom, sessionId: string): void {
    const current = room.snapshots[0];
    const previous = readRallarGroupDirectorAppointment(current.group.metadata);
    const appointment = toDirectorAppointment({
        sessionId,
        principalId: PRINCIPAL_ID,
        epoch: (previous?.epoch ?? 0) + 1,
        appointedAtEpochMs: Date.now(),
        heartbeatTtlMs: HEARTBEAT_TTL_MS
    });
    replaceRoom(room, { ...current, group: { ...current.group, metadata: { ...current.group.metadata, rallarDirector: appointment } } });
}

/** The room's director operations, judged by the server's succession rule at the test clock. */
function createRoomDirectorOperations(
    room: ArenaRoom,
    actor: { readonly principalId: string; readonly sessionId: string; }
): Pick<RoomDirectorOperations, 'readDirector' | 'watchDirector' | 'changeDirector'> {
    const readView = (): RoomDirectorOperations.View => {
        const metadata = room.snapshots[0].group.metadata;
        return {
            revision: room.commands.length,
            appointment: readRallarGroupDirectorAppointment(metadata) ?? null,
            succession: readRoomDirectorSuccession(metadata)
        };
    };
    return {
        readDirector: async () => readView(),
        watchDirector: () => () => {},
        changeDirector: async (_room, command) => {
            const decoded = decodeRoomDirectorSuccessionCommand(command);
            room.commands.push(decoded);
            const snapshot = room.snapshots[0];
            const decision = changeRoomDirectorSuccession({ snapshot, actor, command: decoded, nowEpochMs: Date.now() });
            if ('rejectionCode' in decision) {
                throw new Error(decision.message);
            }
            replaceRoom(room, { ...snapshot, group: { ...snapshot.group, metadata: decision.metadata } });
            return readView();
        }
    };
}

function readAppointedSessionId(room: ArenaRoom): string | undefined {
    return readRallarGroupDirectorAppointment(room.snapshots[0].group.metadata)?.sessionId;
}

/**
 * The director asked every other player page for its arena when it started to direct, and holds back the commands that
 * move its arena on until each answered (`ArenaDirectorStateRecovery`). Its first offer went out as its page started,
 * before the test delivered anything; it offers again each second and reads the answers each quarter second, so two
 * seconds of delivery between the pages end its hold.
 */
async function settleDirectorRecovery(director: ArenaPage, players: readonly ArenaPage[]): Promise<void> {
    await deliverFor(2_000, [[director, players], ...players.map((player) => [player, director] as const)]);
}

/** The director publishes the match both sessions completed, and the peer's player chooses Play again. */
async function playCompletedMatch(room: ArenaRoom, director: ArenaPage, peer: ArenaPage): Promise<void> {
    await settleDirectorRecovery(director, [peer]);
    director.setArenaSnapshot(createCompletedArenaSnapshot(room));
    await director.match.publishSnapshot(director.arenaSnapshotRef.current!, { reliable: true });
    await deliverSent(director, peer);
    await sendReady(peer, room, true);
    await deliverSent(peer, director);
    await deliverSent(director, peer);
    expect(readReadySessionIds(peer)).toEqual([PEER_SESSION_ID]);
}

/**
 * The director publishes a completed match to the peer and the late page, and the snapshot that carries the peer's
 * ready vote reaches the peer only; answers that newer snapshot.
 */
async function playReadyVoteOnlyPeerHolds(
    room: ArenaRoom,
    director: ArenaPage,
    peer: ArenaPage,
    late: ArenaPage
): Promise<ArenaSnapshot> {
    director.setArenaSnapshot(createCompletedArenaSnapshot(room));
    await director.match.publishSnapshot(director.arenaSnapshotRef.current!, { reliable: true });
    await deliverSent(director, [peer, late]);
    await sendRematchCommand(peer, room, { kind: 'ready', ready: true });
    await deliverSent(peer, director);
    await deliverSent(director, peer);
    const newest = peer.arenaSnapshotRef.current!;
    expect(late.arenaSnapshotRef.current!.revision).toBeLessThan(newest.revision);
    return newest;
}

/** A completed match the given sessions played, as its director holds it. */
function createCompletedArenaSnapshot(
    room: ArenaRoom,
    sessionIds: readonly string[] = [DIRECTOR_SESSION_ID, PEER_SESSION_ID]
): ArenaSnapshot {
    let state = createInitialArenaState(12, 1_000);
    for (const sessionId of sessionIds) {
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
    expect(readRallarGameParticipants(room.roomState.currentRoom, Date.now()).length).toBeGreaterThanOrEqual(sessionIds.length);
    return toArenaSnapshot(completed, ROOM_REF.groupId, Date.now());
}

/** The director starts the rematch of the completed match the peer readied for, readying itself first. */
function startRematchSnapshot(room: ArenaRoom, held: ArenaSnapshot): ArenaSnapshot {
    const participants = readRallarGameParticipants(room.roomState.currentRoom, Date.now());
    const authority = { nowEpochMs: Date.now(), leaderSessionId: DIRECTOR_SESSION_ID, participants };
    const identity = { sessionId: DIRECTOR_SESSION_ID, completedGameId: COMPLETED_MATCH_ID, settingsKey: 'duration:60000:0' };
    const ready = applyArenaRematchCommand(hydrateArenaSnapshot(held), {
        ...identity,
        kind: 'ready',
        ready: true,
        participationKey: participants.find((entry) => entry.sessionId === DIRECTOR_SESSION_ID)!.participationKey
    }, authority);
    const rematch = applyArenaRematchCommand(ready.right!.state, { ...identity, kind: 'start' }, authority).right;
    expect(rematch).toBeDefined();
    return toArenaSnapshot(rematch!.state, ROOM_REF.groupId, Date.now());
}

async function sendReady(page: ArenaPage, room: ArenaRoom, ready: boolean): Promise<void> {
    await sendRematchCommand(page, room, { kind: 'ready', ready });
}

/** The page's player confirms the next match of the completed one, as its rematch controls send it. */
async function sendRematchCommand(
    page: ArenaPage,
    room: ArenaRoom,
    draft: Readonly<{ kind: 'ready'; ready: boolean; }> | Readonly<{ kind: 'start'; }>
): Promise<void> {
    const participant = readRallarGameParticipants(room.roomState.currentRoom, Date.now()).find((entry) => entry.sessionId === page.relay.session.sessionId);
    if (!participant) {
        throw new Error('The page is a room participant.');
    }
    const identity = { sessionId: participant.sessionId, completedGameId: COMPLETED_MATCH_ID, settingsKey: 'duration:60000:0' };
    const command: ArenaRematchCommand = draft.kind === 'ready'
        ? { ...draft, ...identity, participationKey: participant.participationKey }
        : { ...draft, ...identity };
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

/** Hands every message the sender sent since the last call to each receiver, on the carrier it was sent on. */
async function deliverSent(from: ArenaPage, to: ArenaPage | readonly ArenaPage[]): Promise<void> {
    const receivers = Array.isArray(to) ? to : [to];
    for (const carrier of ['ws', 'rtc'] as const) {
        const sent: readonly ALMessage[] = from.relay.page.sent[carrier];
        const pending = sent.slice(from.delivered[carrier]);
        from.delivered[carrier] = sent.length;
        for (const message of pending) {
            for (const receiver of receivers) {
                await receiver.relay.page.deliver(carrier, message);
                await settleTurns();
            }
        }
    }
    await settleTurns();
}

function countSentSnapshots(page: ArenaPage): number {
    const { snapshot } = resolveRallarGameTypeIds(GAME_DIRECTOR_TOPIC_ID);
    return [...page.relay.page.sent.rtc, ...page.relay.page.sent.ws].filter((message) => message.payload.typeId === snapshot).length;
}

/** Everything the sender sent since the last delivery is lost on its way. */
function discardSent(from: ArenaPage): void {
    for (const carrier of ['ws', 'rtc'] as const) {
        from.delivered[carrier] = from.relay.page.sent[carrier].length;
    }
}

/** Who hears what each sender sends. */
type ArenaRoutes = readonly (readonly [ArenaPage, ArenaPage | readonly ArenaPage[]])[];

/** Lets time pass in quarter seconds, delivering what each page sent to the other, until the operation settles. */
async function deliverUntilSettled<T>(operation: Promise<T>, routes: ArenaRoutes): Promise<T> {
    for (let elapsedMs = 0; elapsedMs <= HAND_OVER_BOUND_MS && !(await isSettled(operation)); elapsedMs += 250) {
        await vi.advanceTimersByTimeAsync(250);
        for (const [from, to] of routes) {
            await deliverSent(from, to);
        }
    }
    return await operation;
}

/** Lets time pass in quarter seconds, delivering what each page sent to the other, until the condition holds. */
async function deliverUntil(condition: () => boolean, routes: ArenaRoutes): Promise<void> {
    for (let elapsedMs = 0; elapsedMs <= HAND_OVER_BOUND_MS && !condition(); elapsedMs += 250) {
        await vi.advanceTimersByTimeAsync(250);
        for (const [from, to] of routes) {
            await deliverSent(from, to);
        }
    }
    expect(condition()).toBe(true);
}

/** Lets the given time pass in quarter seconds, delivering what each page sent to the other. */
async function deliverFor(durationMs: number, routes: ArenaRoutes): Promise<void> {
    for (let elapsedMs = 0; elapsedMs < durationMs; elapsedMs += 250) {
        await vi.advanceTimersByTimeAsync(250);
        for (const [from, to] of routes) {
            await deliverSent(from, to);
        }
    }
}

async function isSettled<T>(operation: Promise<T>): Promise<boolean> {
    const pending = Symbol('pending');
    return await Promise.race([operation.then(() => true, () => true), settleTurns().then(() => pending)]) !== pending;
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
    const { useArenaDirectorAppointment } = await import(
        '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/use-arena-director-appointment.ts'
    );
    const { ArenaDirectorOfferAnswers } = await import(
        '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/arena-director-offer-answers.ts'
    );
    const { ArenaDirectorStateRecovery } = await import(
        '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/arena-director-state-recovery.ts'
    );
    vi.doUnmock('@shared-web/browser/rallar.ts');
    const live = createLiveArenaSnapshotFixture(undefined);
    const arenaMatchRef: { current: ArenaMatchHandle | undefined; } = { current: undefined };
    const roomIdRef = { current: ROOM_REF.groupId as string | undefined };
    const network = new AbortController();
    const directorStatuses: RallarDirectorStatus[] = [];
    const timers = createDefaultElapsedTimers();
    const offerAnswers = new ArenaDirectorOfferAnswers();
    const stateRecovery = new ArenaDirectorStateRecovery({ timers, answers: offerAnswers });
    const startRefusals: ArenaMatchStartRefusal[] = [];
    const ignore = () => {};
    const stateInput = {
        completeMatchStart: ignore,
        refuseMatchStart: (_matchId: string, refusal: ArenaMatchStartRefusal) => void startRefusals.push(refusal),
        nowMs: () => Date.now(),
        nowDeviceEpochMs: () => Date.now(),
        arenaMatchRef,
        ...live,
        roomIdRef,
        setActiveEvent: ignore,
        setPickupAcceptances: ignore,
        setRemoteEvents: ignore,
        setRemotePlayerHits: ignore,
        publishMatchLifecycleOutput: async () => {}
    };
    const appointmentInput = {
        arenaMatchRef,
        arenaSnapshotRef: live.arenaSnapshotRef,
        holdsOwnArenaRef: live.holdsOwnArenaRef,
        offerAnswers,
        stateRecovery,
        isCurrentNetworkGeneration: () => !network.signal.aborted,
        currentNetworkSignal: () => network.signal,
        timers,
        nowDeviceEpochMs: () => Date.now(),
        networkGenerationRef: { current: 1 },
        roomIdRef,
        setDirectorAttempt: ignore,
        setDirectorStatus: (status: RallarDirectorStatus | ((previous: RallarDirectorStatus) => RallarDirectorStatus)) => {
            if (typeof status !== 'function') {
                directorStatuses.push(status);
            }
        },
        setGameDiagnostics: ignore
    };
    const rendered = await renderHooks(() => ({
        acceptance: useArenaStateAcceptance(stateInput),
        appointment: useArenaDirectorAppointment(appointmentInput)
    }));
    const { match } = createArenaMatchRuntime(
        {
            ...rendered.value.acceptance,
            acceptMotionMessage: ignore,
            acceptPeerShot: ignore,
            acceptDirectorOutput: ignore,
            nowMs: () => Date.now(),
            nowMonotonicMs: () => performance.now(),
            timers,
            arenaMatchRef,
            ...live,
            offerAnswers,
            stateRecovery,
            isCurrentNetworkGeneration: () => true,
            roomIdRef,
            setActiveEvent: ignore,
            runBestEffortNetworkTask: (task) => void task(),
            countPlayerHitRefusal: ignore,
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
        ...live,
        roomIdRef,
        network,
        directorStatuses,
        startRefusals,
        holdsArena: () => stateRecovery.holds(),
        delivered: { ws: relay.page.sent.ws.length, rtc: relay.page.sent.rtc.length },
        handOver: (signal = new AbortController().signal) => rendered.value.appointment.handOverDirector(signal),
        stop: async () => {
            match.stop();
            await rendered.unmount();
        }
    };
    pages.push(page);
    return page;
}

/** Renders the app's hooks once and holds what they returned. */
async function renderHooks<T>(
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
        throw new Error('The page\'s hooks did not render.');
    }
    return {
        value: holder.value,
        unmount: async () => {
            await act(async () => root.unmount());
            container.remove();
        }
    };
}

/** One page's Rallar facade: its own session, director status and relay, and the room the test holds. */
function createArenaPageFacade(
    page: DirectorRelayPage,
    room: ArenaRoom
): RallarGameRallarFacade & Pick<RallarFacade, 'compareDeadline'> {
    const base = createRallarFacade();
    const subscribeNone = () => () => {};
    const actor = { principalId: page.session.clientId, sessionId: page.session.sessionId };
    return {
        session: () => page.session,
        deadlineAfter: (durationMs: number) => {
            const latestEpochMs = room.readLatestServerEpochMs();
            return latestEpochMs === undefined ? undefined : latestEpochMs + durationMs;
        },
        compareDeadline: (deadlineEpochMs: number) => Date.now() >= deadlineEpochMs ? 'at-or-after' : 'before',
        subscriptions: base.subscriptions,
        rooms: {
            ...base.rooms,
            ...createRoomDirectorOperations(room, actor),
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
