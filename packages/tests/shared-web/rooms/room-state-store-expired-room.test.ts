import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { BrowserFacadeRuntimeState } from '@shared-web/browser/composition/browser-facade-runtime-state.ts';
import { BrowserTransportRuntime } from '@shared-web/browser/connection/browser-transport-runtime.ts';
import { BrowserDirectorRelayRuntime } from '@shared-web/browser/director/browser-director-relay-runtime.ts';
import {
    BrowserDirectorRelayTransport,
    RALLAR_DIRECTOR_RELAY_PROTOCOL
} from '@shared-web/browser/director/browser-director-relay-transport.ts';
import { BrowserDirectorStatusRuntime } from '@shared-web/browser/director/browser-director-status-runtime.ts';
import type { RallarDirectorRelayHandle } from '@shared-web/browser/director/rallar-director-facade.ts';
import { RoomStateStore } from '@shared-web/browser/rooms/room-state-store.ts';
import { BROWSER_STATE_CACHE_TTL_MS } from '@shared-web/browser/state-cache/initialise-browser-cache-repositories.ts';
import { createRallarStateCacheReadPort } from '@shared-web/browser/state-cache/rallar-state-store.ts';
import { clearDeniedRoomIfUnchanged } from '@shared-web/browser/state-read/reconciliation.ts';
import { readRallarGameTargetParticipation } from '@shared-web/game/match/rallar-game-participation.ts';
import { newALRoute, newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import {
    createRallarGroupDirectorAppointment,
    mergeRallarGroupDirectorMetadata,
    readRallarGroupDirectorFromSnapshot
} from '@shared/api/group-director.ts';
import { toCanonicalGroupRef, type GroupRef, type GroupSnapshot } from '@shared/api/group-types.ts';
import { removeGroupStateSnapshotByRef, setGroupStateSnapshot } from '@shared/repository/group-state-snapshots-repository.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';
import { createEdgeOrderPage, type EdgeOrderPage } from '../messages/edge-order/edge-order-page-fixture.ts';
import { QUIET_PAGE_RELOAD } from '../page-reload/page-reload-fixtures.ts';

const scope = { applicationId: 'app-1', workspaceId: 'workspace-1' };
const START = 1_000_000;

/** Both the player and the session carry the fixture's session id, as its members do. */
const player: AuthSession = {
    clientId: 'player',
    sessionId: 'player',
    username: 'player',
    accessToken: 'token',
    expiresAtEpochMs: START + 3_600_000
};

/** The cache is real, so that an expired snapshot, a removed one and an emptied cache stay different things. */
class PageInRoom {
    session: AuthSession | undefined = player;
    readonly runtime = new BrowserFacadeRuntimeState(
        new BrowserTransportRuntime({
            openSessionChannelPort: () => undefined,
            pageReload: QUIET_PAGE_RELOAD,
            readSession: () => this.session
        })
    );
    readonly store = new RoomStateStore({
        runtime: this.runtime,
        readSession: () => this.session,
        stateCache: createRallarStateCacheReadPort()
    });

    enter(snapshot: GroupSnapshot): void {
        setGroupStateSnapshot(snapshot);
        this.store.setCurrentRoom(snapshot);
        this.report();
    }

    /** What the page's listeners hear after a change of its cache. */
    report(): string | undefined {
        const state = this.store.state();
        this.store.emit(state);
        return state.shownRoom?.group.groupId;
    }

    /** The page's connection ended and the next one begins with an empty cache. */
    replaceConnection(): void {
        this.runtime.clearCurrentRoom();
        configureTestCacheRepositories();
    }
}

describe('the selected room once its cached snapshot expired', () => {
    let page: PageInRoom;
    let selected: GroupSnapshot;

    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(START);
        configureTestCacheRepositories();
        page = new PageInRoom();
        selected = createRoom('selected', 1);
        page.enter(selected);
    });
    afterEach(() => vi.useRealTimers());

    function expire(): void {
        vi.setSystemTime(Date.now() + BROWSER_STATE_CACHE_TTL_MS + 1);
    }

    it('is no current room, has no members and is not listed, and is still the shown one', () => {
        expect(page.store.state()).toMatchObject({ currentRoom: selected, shownRoom: selected });
        expire();

        expect(page.store.state()).toEqual({
            rooms: [],
            currentRoomId: undefined,
            currentRoomRef: undefined,
            currentRoom: undefined,
            shownRoom: selected,
            members: []
        });
        expect(page.store.isInRoom(selected.group)).toBe(true);
    });

    it('is reported once for each publication, as every other state is', () => {
        const shown: (string | undefined)[] = [];
        onTestFinished(page.store.onChange((state) => void shown.push(state.shownRoom?.group.groupId), { emitCurrent: false }));
        expire();
        expect(shown).toEqual([]);
        page.report();
        page.store.departRoom(selected.group);
        page.report();
        expect(shown).toEqual(['selected', undefined]);
    });

    it('is shown as the cache last held it, though nobody read the state in between', () => {
        const later = createRoom('selected', 2, ['player']);
        setGroupStateSnapshot(later);
        expire();

        expect(page.store.state().shownRoom).toBe(later);
    });

    it('gives way to the next snapshot', () => {
        expire();
        expect(page.report()).toBe('selected');
        const answered = createRoom('selected', 3);
        setGroupStateSnapshot(answered);

        expect(page.store.state()).toMatchObject({ currentRoom: answered, shownRoom: answered });
        expect(page.store.state().rooms.map((room) => room.snapshot)).toEqual([answered]);
    });

    it('stays the shown room while the next connection has not read it yet, however long that takes', () => {
        page.replaceConnection();
        expect(page.report()).toBe('selected');
        expire();
        expect(page.report()).toBe('selected');
        expect(page.store.state()).toMatchObject({ currentRoom: undefined, shownRoom: selected });
    });

    it('is no room to go by for a send, a receive, a room change or whatever asks for the current one', () => {
        expect(page.store.resolveCurrentRoomRef()).toEqual(toCanonicalGroupRef(selected.group));
        expire();
        expect(page.report()).toBe('selected');

        expect(page.store.findGroupSnapshot(selected.group)).toBeUndefined();
        expect(page.store.readGroupSnapshots()).toEqual([]);
        expect(page.store.resolveRoomSendFence(selected.group)).toEqual({ minSnapshotVersion: undefined, rosterVersion: undefined });
        expect(page.store.resolveCurrentRoomRef()).toBeUndefined();
        expect(page.store.departureRoom()).toMatchObject({ groupId: 'selected' });
    });

    it('proves nobody a player of a match, though it still shows who was there', () => {
        const present = selected.activeSessions[0].sessionId;
        const readParticipation = () =>
            readRallarGameTargetParticipation({ deadlineAfter: () => START, rooms: page.store }, present, { roomRef: selected.group }).status;
        expect(readParticipation()).toBe('present');
        expire();

        expect(page.store.state().shownRoom?.activeSessions[0].sessionId).toBe(present);
        expect(readParticipation()).toBe('absent');
    });

    describe('directed by this page', () => {
        const appointment = createRallarGroupDirectorAppointment({ session: player, now: START, heartbeatTtlMs: 600_000 });
        let messaging: EdgeOrderPage;
        let status: BrowserDirectorStatusRuntime;
        let intents: object[];

        beforeEach(() => {
            const directed = createRoom('selected', 2);
            page.enter({ ...directed, group: { ...directed.group, metadata: mergeRallarGroupDirectorMetadata(undefined, appointment) } });
            messaging = createEdgeOrderPage({ sessionId: player.sessionId });
            intents = [];
            status = new BrowserDirectorStatusRuntime({
                roomStateStore: page.store,
                readWindow: () => ({ earliestEpochMs: Date.now(), latestEpochMs: Date.now() }),
                readSession: () => page.session,
                resolveDefaultRoom: () => undefined
            });
        });

        function openRelay(roomRef: GroupRef | undefined): RallarDirectorRelayHandle<object, object, object> {
            const runtime = new BrowserDirectorRelayRuntime({
                status,
                transport: new BrowserDirectorRelayTransport({
                    messages: messaging.messages,
                    readSession: () => page.session,
                    isWebSocketDown: () => false
                }),
                messages: messaging.messages,
                timers: createDefaultTimers(),
                readSession: () => page.session,
                isConnected: () => true
            });
            const relay = runtime.create<object, object, object>({
                roomRef,
                topicId: 'app.director',
                intentTypeId: 'intent',
                outputTypeId: 'output',
                heartbeatIntervalMs: 1_000,
                snapshotIntervalMs: 1_000,
                readSnapshot: () => ({ round: 1 }),
                onIntent: (message) => void intents.push(message.data)
            });
            onTestFinished(() => relay.stop());
            return relay;
        }

        async function deliverIntent(move: string): Promise<void> {
            const intent = newALUnicastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'other',
                toPeerId: player.sessionId,
                route: newALRoute('app.director', selected.group.groupId, move),
                typeId: 'intent',
                resource: {
                    protocol: RALLAR_DIRECTOR_RELAY_PROTOCOL,
                    topicId: 'app.director',
                    typeId: 'intent',
                    roomId: selected.group.groupId,
                    epoch: appointment.epoch,
                    sentAtEpochMs: Date.now(),
                    payload: { move }
                },
                options: { groupRef: selected.group }
            });
            await messaging.deliver('ws', intent);
        }

        it('still shows who directs it, and holds the right to direct no longer', () => {
            expect(status.read()).toMatchObject({ role: 'director', isDirector: true, active: true });
            expire();

            expect(readRallarGroupDirectorFromSnapshot(page.store.state().shownRoom)).toEqual(appointment);
            expect(status.read()).toMatchObject({ role: 'none', isDirector: false, isFresh: false, active: false });
            expect(status.read(selected.group)).toMatchObject({ role: 'none', isDirector: false });
        });

        it.each([
            { target: 'names it', readTarget: () => selected.group },
            { target: 'follows the current room', readTarget: () => undefined }
        ])('ends the sends, the timers and the intents of a relay that $target', async ({ readTarget }) => {
            const relay = openRelay(readTarget());
            await deliverIntent('before');
            await vi.advanceTimersByTimeAsync(1_000);
            expect(await relay.sendOutput({ n: 1 })).toMatchObject({ status: 'sent' });
            expect(intents).toEqual([{ move: 'before' }]);
            const countSent = () => messaging.sent.ws.length + messaging.sent.rtc.length;
            const sentBefore = countSent();
            expect(sentBefore).toBeGreaterThan(2);
            expire();

            await vi.advanceTimersByTimeAsync(5_000);
            await deliverIntent('after');

            for (const send of [relay.sendOutput({ n: 2 }), relay.sendHeartbeat(), relay.sendSnapshot(), relay.sendIntent({}), relay.requestSync()]) {
                expect(await send).toMatchObject({ status: 'no-director' });
            }
            expect(countSent()).toBe(sentBefore);
            expect(intents).toEqual([{ move: 'before' }]);
        });
    });

    it('is not another room the page is in, whose snapshot expired as well', () => {
        const next = createRoom('next', 1);
        page.enter(next);
        expire();

        expect(page.report()).toBe('next');
        expect(page.store.state().rooms).toEqual([]);
    });

    describe.each([
        { gap: 'in the same connection', lose: () => expire() },
        { gap: 'over a new connection', lose: () => page.replaceConnection() }
    ])('$gap', ({ lose }) => {
        it.each<Readonly<{ ending: string; end: () => void | Promise<boolean>; }>>([
            { ending: 'the player leaves', end: () => page.store.clearCurrentRoomIfMatches(selected.group, true) },
            { ending: 'the server answers that the page lost the room', end: () => void page.store.departRoom(selected.group) },
            { ending: 'the server refuses the return', end: () => void page.store.refuseReturn(selected.group) },
            { ending: 'the server refuses to let the member leave', end: () => void page.store.departKeptRoom(selected.group, true) },
            { ending: 'a read of the room is refused', end: () => clearDeniedRoomIfUnchanged(page.store, selected.group, undefined) },
            { ending: 'the page is hidden', end: () => void page.store.departEveryRoom() },
            { ending: 'a snapshot no longer lists the player', end: () => void setGroupStateSnapshot(createRoom('selected', 2, ['other'])) },
            { ending: 'a snapshot shows the room archived', end: () => void setGroupStateSnapshot(toArchived(createRoom('selected', 2))) },
            {
                ending: 'the player signs out',
                end: () => {
                    page.session = undefined;
                }
            },
            {
                ending: 'another player signs in',
                end: () => {
                    page.session = { ...player, clientId: 'next-player', sessionId: 'next-session' };
                }
            }
        ])('ends at once, and for good, when $ending', async ({ end }) => {
            lose();
            expect(page.report()).toBe('selected');

            await end();

            expect(page.report()).toBeUndefined();
            expect(page.store.state().members).toEqual([]);
            expire();
            expect(page.report()).toBeUndefined();
        });

        it('gives way at once to another room the player enters, and does not come back after it', () => {
            lose();
            const next = createRoom('next', 1);
            page.enter(next);
            expect(page.report()).toBe('next');
            page.store.clearCurrentRoomIfMatches(next.group, true);
            expect(page.report()).toBeUndefined();
        });
    });

    it('is not shown for another room the page selected and no connection has read yet', () => {
        page.replaceConnection();
        page.store.setCurrentRoom(createRoom('next', 1));

        expect(page.report()).toBeUndefined();
    });

    it('ends when its snapshot is removed from the cache, expired or not', () => {
        removeGroupStateSnapshotByRef(selected.group);
        expect(page.report()).toBeUndefined();

        page.enter(selected);
        expire();
        expect(page.report()).toBe('selected');
        removeGroupStateSnapshotByRef(selected.group);
        expect(page.report()).toBeUndefined();
    });
});

function createRoom(groupId: string, revision: number, sessionIds: readonly string[] = ['player', 'other']): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...scope, groupId, sessionIds });
    return {
        ...snapshot,
        causalRevision: { groupRevision: revision, presenceRevision: revision },
        // A presence lease outlives the cached snapshot, so that only the snapshot's own end is judged here.
        activeSessions: snapshot.activeSessions.map((presence) => ({ ...presence, expiresAtEpochMs: START + 3_600_000 })),
        group: { ...snapshot.group, snapshotVersion: revision, presenceVersion: revision }
    };
}

function toArchived(snapshot: GroupSnapshot): GroupSnapshot {
    const { status: _active, archived: _archived, deleted: _deleted, ...group } = snapshot.group;
    return { ...snapshot, group: { ...group, status: 'archived', archived: group.created, deleted: null } };
}
