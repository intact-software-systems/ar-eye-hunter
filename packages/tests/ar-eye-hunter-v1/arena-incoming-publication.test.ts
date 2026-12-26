// @vitest-environment happy-dom
import { act, createElement, type RefObject, type SetStateAction } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ArenaEvent, ArenaSnapshot, PickupAccepted, PlayerHitAccepted } from '@ar-eye-hunter/arena-contracts.ts';
import { type ArenaSimulationState } from '@ar-eye-hunter/arena-contracts.ts';
import { finishArenaMatchIfDue, startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import { createInitialVitalsState } from '@ar-eye-hunter/arena-player-state.ts';
import { applyArenaRematchCommand, type ArenaRematchCommand } from '@ar-eye-hunter/arena-rematch.ts';
import {
    createInitialArenaState,
    hydrateArenaSnapshot,
    resolveEyeAttackCue,
    resolvePickupIntent,
    resolvePlayerHitIntent,
    spawnWeaponPickup,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import type { ArenaMatchLifecycleMessage, GameRealtimeMessage, PlayerPose, RemotePlayer } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { useArenaDirectorMessageAcceptance } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/messages/use-arena-director-message-acceptance.ts';
import {
    useArenaPeerMessageAcceptance,
    type ArenaPeerMessageAcceptance
} from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/messages/use-arena-peer-message-acceptance.ts';
import type { ArenaMatchStartRefusal } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/state/use-arena-match-start-state.ts';
import { useArenaStateAcceptance, type ArenaStateAcceptance } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/state/use-arena-state-acceptance.ts';
import type { ArenaRallarGameMatchHandle } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { toExpiredRoomState } from '../shared-web/rooms/to-expired-room-state.ts';
import { createLiveArenaSnapshotFixture, type LiveArenaSnapshotFixture } from './live-arena-snapshot-fixture.ts';

import { rallar } from '@shared-web/browser/rallar.ts';
import { scheduledSessionHttpApi } from '@shared-web/browser/rooms/sessions/scheduled-session-http-api.ts';
import type { RallarGameMatchStatus } from '@shared-web/game/mod.ts';
import { toGroupSessionTiming, type GroupSessionPreview } from '@shared/api/group-sessions/group-session-schedule.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';

vi.mock('@shared-web/browser/rallar.ts', async () => {
    const { createGroupSnapshotFixture } = await import('../shared-web/authoritative-group-fixtures.ts');
    const snapshot = createGroupSnapshotFixture({
        applicationId: 'ar-eye-hunter',
        workspaceId: 'players',
        groupId: 'arena-1',
        sessionIds: ['attacker', 'target', 'picker']
    });
    return {
        rallar: {
            session: () => ({ clientId: 'attacker', sessionId: 'attacker', username: 'attacker', accessToken: 'test', expiresAtEpochMs: 9999999999999 }),
            rooms: { state: () => ({ rooms: [], currentRoom: snapshot, shownRoom: snapshot }) },
            // A server time inside the fixture's leases, which end at 60 s.
            deadlineAfter: (durationMs: number) => 1_000 + durationMs
        }
    };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean; }).IS_REACT_ACT_ENVIRONMENT = true;

interface IncomingFixture {
    readonly live: LiveArenaSnapshotFixture;
    readonly activeEvent: DeferredState<ArenaEvent | undefined>;
    readonly events: DeferredState<readonly ArenaEvent[]>;
    readonly hits: DeferredState<readonly PlayerHitAccepted[]>;
    readonly pickups: DeferredState<readonly PickupAccepted[]>;
    readonly players: DeferredState<ReadonlyMap<string, RemotePlayer>>;
    readonly matchRef: RefObject<Pick<ArenaRallarGameMatchHandle, 'publishEvent' | 'publishSnapshot' | 'status'> | undefined>;
    readonly roomIdRef: RefObject<string | undefined>;
    startRefusal: ArenaMatchStartRefusal | undefined;
    clock: number;
}

interface IncomingOwners {
    readonly acceptance: ArenaStateAcceptance;
    readonly director: ReturnType<typeof useArenaDirectorMessageAcceptance>;
    readonly peers: ArenaPeerMessageAcceptance;
    unmount(): Promise<void>;
}

interface IncomingMessages {
    readonly snapshot: ArenaSnapshot;
    readonly start: GameRealtimeMessage;
    readonly end: GameRealtimeMessage;
    readonly event: GameRealtimeMessage;
    readonly hit: GameRealtimeMessage;
    readonly pickup: GameRealtimeMessage;
    readonly eye: GameRealtimeMessage;
    readonly motion: GameRealtimeMessage;
}

class DeferredState<
    T extends
        | ArenaEvent
        | readonly ArenaEvent[]
        | readonly PlayerHitAccepted[]
        | readonly PickupAccepted[]
        | ReadonlyMap<string, RemotePlayer>
        | undefined,
> {
    private readonly pending: SetStateAction<T>[] = [];
    value: T;
    constructor(value: T) {
        this.value = value;
    }
    readonly set = (update: SetStateAction<T>): void => {
        this.pending.push(update);
    };
    flush(): void {
        for (const update of this.pending.splice(0)) {
            this.value = typeof update === 'function' ? update(this.value) : update;
        }
    }
}

let mounted: IncomingOwners | undefined;
afterEach(async () => {
    await mounted?.unmount();
    mounted = undefined;
    vi.restoreAllMocks();
});

for (const kind of ['start', 'end', 'event', 'hit', 'pickup', 'eye', 'motion'] as const) {
    describe(`incoming ${kind} publication`, () => {
        it.each([true, false])('publishes only while the captured owner remains current (%s)', async (current) => {
            const messages = incomingMessages();
            const fixture = incomingFixture(messages.snapshot);
            mounted = await mountIncoming(fixture);
            let valid = true;
            const { peers, director } = mounted;
            const deliver = () =>
                kind === 'motion'
                    ? peers.acceptMotionMessage('attacker', messages.motion, () => valid)
                    : director(messages[kind], () => valid);
            deliver();
            valid = current;
            if (!current) {
                replaceRoom(fixture);
            }
            const previous = fixture.live.arenaSnapshotRef.current;
            if (!current) {
                deliver();
            }
            flushIncoming(fixture);
            if (current) {
                if (kind === 'motion') {
                    expect([...fixture.players.value.keys()]).toEqual(['attacker']);
                }
                else if (kind === 'event') {
                    expect(fixture.events.value.at(-1)?.id).toBe('incoming-event');
                    expect(fixture.activeEvent.value?.id).toBe('incoming-event');
                }
                else {
                    expect(fixture.live.arenaSnapshotRef.current?.revision).toBeGreaterThan(messages.snapshot.revision);
                }
            }
            else {
                expect(fixture.live.arenaSnapshotRef.current).toBe(previous);
                expect(fixture.players.value.size).toBe(0);
                expect(fixture.activeEvent.value).toBeUndefined();
                expect(fixture.events.value).toEqual([]);
                expect(fixture.hits.value).toEqual([]);
                expect(fixture.pickups.value).toEqual([]);
            }
        });
    });
}

describe('accepted state derived publication', () => {
    it.each(['hit', 'pickup', 'eye'] as const)('fences delayed %s event publications', async (kind) => {
        const messages = incomingMessages();
        const fixture = incomingFixture(messages.snapshot);
        mounted = await mountIncoming(fixture);
        let valid = true;
        mounted.director(messages[kind], () => valid);
        fixture.clock = 99999;
        valid = false;
        replaceRoom(fixture);
        flushIncoming(fixture);
        expect(fixture.activeEvent.value).toBeUndefined();
        expect(fixture.events.value).toEqual([]);
        expect(fixture.hits.value).toEqual([]);
        expect(fixture.pickups.value).toEqual([]);
    });

    it.each(['hit', 'pickup', 'eye'] as const)('stamps the snapshot of an accepted %s with the supplied clock', async (kind) => {
        const messages = incomingMessages();
        const fixture = incomingFixture(messages.snapshot);
        mounted = await mountIncoming(fixture);
        mounted.director(messages[kind], () => true);
        expect(fixture.live.arenaSnapshotRef.current?.sentAtEpochMs).toBe(5000);
    });

    it('allows a fresh replacement owner after ignoring the old owner\'s queued and late work', async () => {
        const messages = incomingMessages();
        const fixture = incomingFixture(messages.snapshot);
        mounted = await mountIncoming(fixture);
        let previousValid = true;
        mounted.director(messages.start, () => previousValid);
        previousValid = false;
        replaceRoom(fixture);
        mounted.director(messages.start, () => previousValid);
        mounted.director(messages.event, () => true);
        flushIncoming(fixture);
        expect(fixture.live.arenaSnapshotRef.current?.roomId).toBe('replacement');
        expect(fixture.live.arenaSnapshotRef.current?.match).toBeUndefined();
        expect(fixture.events.value.map((event) => event.id)).toEqual(['incoming-event']);
        expect(fixture.activeEvent.value?.id).toBe('incoming-event');
    });
});

describe('accepted match-start lifetime', () => {
    it.each(['current', 'replacement', 'network-end'] as const)('retains its publisher and supplied time across the event await (%s)', async (end) => {
        vi.spyOn(Date, 'now').mockReturnValue(5001);
        const messages = incomingMessages();
        const fixture = incomingFixture(messages.snapshot);
        const eventStarted = Promise.withResolvers<void>();
        const eventDone = Promise.withResolvers<void>();
        const snapshots: ArenaSnapshot[] = [];
        let valid = true;
        fixture.matchRef.current = {
            status: () => {
                throw new Error('No rematch authority is configured in this incoming-publication fixture.');
            },
            publishEvent: async () => {
                eventStarted.resolve();
                await eventDone.promise;
                return { status: 'sent' };
            },
            publishSnapshot: async (snapshot) => {
                snapshots.push(snapshot);
                return { status: 'sent' };
            }
        };
        mounted = await mountIncoming(fixture);
        const completion = mounted.acceptance.acceptMatchStartIntent({
            matchId: 'accepted-start',
            directorSessionId: 'attacker',
            durationMs: 60000,
            sentAtEpochMs: 1000
        }, () => valid);
        await eventStarted.promise;
        fixture.clock = 99999;
        if (end === 'replacement') {
            replaceRoom(fixture);
            fixture.matchRef.current = {
                status: () => {
                    throw new Error('No rematch authority is configured in this incoming-publication fixture.');
                },
                publishEvent: async () => ({ status: 'sent' }),
                publishSnapshot: async (snapshot) => {
                    snapshots.push(snapshot);
                    return { status: 'sent' };
                }
            };
        }
        if (end !== 'current') {
            valid = false;
        }
        eventDone.resolve();
        await completion;
        flushIncoming(fixture);
        if (end === 'current') {
            expect(snapshots.map((snapshot) => snapshot.match?.startedAtEpochMs)).toEqual([5000]);
            expect(fixture.live.arenaSnapshotRef.current?.sentAtEpochMs).toBe(5000);
        }
        else {
            expect(snapshots).toEqual([]);
            if (end === 'replacement') {
                expect(fixture.live.arenaSnapshotRef.current?.roomId).toBe('replacement');
            }
        }
    });

    it.each(['start', 'rematch'] as const)('sends the arena a hit moved on while the %s was sent, not the older one', async (kind) => {
        const fixture = incomingFixture(kind === 'start' ? incomingMessages().snapshot : readyRematchSnapshot());
        const eventStarted = Promise.withResolvers<void>();
        const eventDone = Promise.withResolvers<void>();
        const sent: ArenaSnapshot[] = [];
        fixture.matchRef.current = {
            status: attackerDirectorStatus,
            publishEvent: async () => {
                eventStarted.resolve();
                await eventDone.promise;
                return { status: 'sent' };
            },
            publishSnapshot: async (snapshot) => {
                sent.push(snapshot);
                return { status: 'sent' };
            }
        };
        const { acceptance } = mounted = await mountIncoming(fixture);
        const completion = kind === 'start'
            ? acceptance.acceptMatchStartIntent(
                { matchId: 'start-before-hit', directorSessionId: 'attacker', durationMs: 60000, sentAtEpochMs: 1000 },
                () => true
            )
            : acceptance.acceptRematchIntent({ ...REMATCH, sessionId: 'attacker', kind: 'start' }, () => true);
        await eventStarted.promise;
        const started = fixture.live.arenaSnapshotRef.current!;
        expect(started.match?.status).toBe('active');
        fixture.live.setArenaSnapshot({ ...started, revision: started.revision + 1 });
        eventDone.resolve();
        await completion;
        expect(sent.map((snapshot) => [snapshot.match?.matchId, snapshot.revision])).toEqual([[started.match?.matchId, started.revision + 1]]);
    });

    it('starts no match and no scheduled session by a room that expired since the start was accepted', async () => {
        const fixture = incomingFixture(incomingMessages().snapshot);
        const room = rallar.rooms.state().currentRoom!;
        const schedule = { revision: 1, startsAtEpochMs: 1_000, cancelledAtEpochMs: null, liveStandby: true } as const;
        const metadata = { ...room.group.metadata, rallarSessionSchedule: schedule };
        const serverRequests: string[] = [];
        const lobby: GroupSessionPreview = {
            roomRef: room.group,
            displayName: 'Scheduled arena',
            schedule,
            timing: toGroupSessionTiming(schedule, 1_000),
            serverNowEpochMs: 1_000,
            maxPlayers: 4,
            availableSeats: 1,
            participation: 'admitted',
            isOrganizer: true,
            canEnter: true,
            canReserve: true,
            admissionDenial: null,
            standbyOpen: true,
            attendance: { checkedIn: 2, awaitingEntry: 0, offered: 0, waiting: 0, nextDeadlineEpochMs: null }
        };
        vi.spyOn(scheduledSessionHttpApi, 'read').mockImplementation(async () => {
            serverRequests.push('read-session');
            return lobby;
        });
        vi.spyOn(scheduledSessionHttpApi, 'change').mockImplementation(async ({ request }) => {
            serverRequests.push(request.action);
        });
        vi.spyOn(rallar.rooms, 'state').mockReturnValue(
            toExpiredRoomState({ ...rallar.rooms.state(), currentRoom: { ...room, group: { ...room.group, metadata } } })
        );
        const published = capturePublications(fixture);
        mounted = await mountIncoming(fixture);

        await mounted.acceptance.acceptMatchStartIntent(
            { matchId: 'expired-start', directorSessionId: 'attacker', durationMs: 60000, sentAtEpochMs: 1000 },
            () => true
        );

        expect(fixture.startRefusal).toEqual({ reason: 'interrupted' });
        expect(serverRequests).toEqual([]);
        expect(fixture.live.arenaSnapshotRef.current?.match).toBeUndefined();
        expect(published).toEqual([]);
    });

    it('starts no rematch by a room that expired since the command was accepted', async () => {
        const fixture = incomingFixture(readyRematchSnapshot());
        vi.spyOn(rallar.rooms, 'state').mockReturnValue(toExpiredRoomState(rallar.rooms.state()));
        const published = capturePublications(fixture);
        mounted = await mountIncoming(fixture);

        await mounted.acceptance.acceptRematchIntent({ ...REMATCH, sessionId: 'attacker', kind: 'start' }, () => true);

        expect(fixture.live.arenaSnapshotRef.current?.match?.status).toBe('complete');
        expect(published).toEqual(['director-rematch-refused']);
    });

    it('binds an unscoped bootstrap snapshot to the current room', async () => {
        const fixture = incomingFixture({ ...incomingMessages().snapshot, roomId: undefined });
        const snapshots: ArenaSnapshot[] = [];
        fixture.matchRef.current = {
            status: () => {
                throw new Error('No rematch authority is configured in this incoming-publication fixture.');
            },
            publishEvent: async () => ({ status: 'sent' }),
            publishSnapshot: async (snapshot) => {
                snapshots.push(snapshot);
                return { status: 'sent' };
            }
        };
        mounted = await mountIncoming(fixture);
        await mounted.acceptance.acceptMatchStartIntent(
            { matchId: 'bootstrap-start', directorSessionId: 'attacker', durationMs: 60000, sentAtEpochMs: 1000 },
            () => true
        );
        flushIncoming(fixture);
        expect(fixture.live.arenaSnapshotRef.current?.roomId).toBe('arena-1');
        expect(fixture.live.arenaSnapshotRef.current?.match?.matchId).toBe('bootstrap-start');
        expect(snapshots.map((snapshot) => snapshot.roomId)).toEqual(['arena-1']);
    });

    it('uses the server clock to refuse early scheduled starts and permits an explicit start at the boundary', async () => {
        const fixture = incomingFixture(incomingMessages().snapshot);
        const room = rallar.rooms.state().currentRoom;
        if (!room) {
            throw new Error('Expected the current arena room');
        }
        const schedule = { revision: 1, startsAtEpochMs: 3_600_000, cancelledAtEpochMs: null };
        const scheduledRoom = { ...room, group: { ...room.group, metadata: { ...room.group.metadata, rallarSessionSchedule: schedule } } };
        vi.spyOn(rallar.rooms, 'state').mockReturnValue({ ...rallar.rooms.state(), currentRoom: scheduledRoom });
        const read = vi.spyOn(scheduledSessionHttpApi, 'read').mockResolvedValue({
            roomRef: room.group,
            displayName: 'Scheduled arena',
            schedule,
            timing: toGroupSessionTiming(schedule, 3_599_999),
            serverNowEpochMs: 3_599_999,
            maxPlayers: 4,
            availableSeats: 1,
            participation: 'admitted',
            isOrganizer: true,
            canEnter: true,
            canReserve: true,
            admissionDenial: null
        });
        const snapshots: ArenaSnapshot[] = [];
        fixture.matchRef.current = {
            status: () => {
                throw new Error('The start gate must not grant director authority.');
            },
            publishEvent: async () => ({ status: 'sent' }),
            publishSnapshot: async (snapshot) => {
                snapshots.push(snapshot);
                return { status: 'sent' };
            }
        };
        mounted = await mountIncoming(fixture);
        const intent = { matchId: 'scheduled-start', directorSessionId: 'attacker', durationMs: 60000 as const, sentAtEpochMs: 1000 };
        await mounted.acceptance.acceptMatchStartIntent(intent, () => true);
        expect(snapshots).toEqual([]);
        expect(fixture.live.arenaSnapshotRef.current?.match).toBeUndefined();
        expect(fixture.startRefusal).toEqual({
            reason: 'session-refused',
            message: 'Wait until the scheduled start time before starting gameplay.'
        });
        const early = await read.mock.results[0]?.value;
        if (!early) {
            throw new Error('Expected a checked scheduled-session preview');
        }
        const delayed = Promise.withResolvers<typeof early>();
        read.mockReturnValueOnce(delayed.promise);
        const starting = mounted.acceptance.acceptMatchStartIntent(intent, () => true);
        const current = fixture.live.arenaSnapshotRef.current;
        if (!current) {
            throw new Error('Expected current lobby state');
        }
        // Ordinary movement changes simulation while server-time permission is in flight.
        fixture.live.setArenaSnapshot({ ...current, revision: 100 });
        delayed.resolve({ ...early, serverNowEpochMs: 3_600_000, timing: toGroupSessionTiming(schedule, 3_600_000) });
        await starting;
        expect(snapshots).toHaveLength(1);
        expect(fixture.live.arenaSnapshotRef.current?.match?.matchId).toBe('scheduled-start');
        expect(fixture.live.arenaSnapshotRef.current?.revision).toBeGreaterThan(100);
    });

    it('rejects a match-start against an explicitly prior-room snapshot', async () => {
        vi.spyOn(Date, 'now').mockReturnValue(5001);
        const fixture = incomingFixture({ ...incomingMessages().snapshot, roomId: 'prior-room' });
        const events: GameRealtimeMessage[] = [];
        fixture.matchRef.current = {
            status: () => {
                throw new Error('No rematch authority is configured in this incoming-publication fixture.');
            },
            publishEvent: async (event) => {
                events.push(event);
                return { status: 'sent' };
            },
            publishSnapshot: async () => ({ status: 'sent' })
        };
        mounted = await mountIncoming(fixture);
        await mounted.acceptance.acceptMatchStartIntent(
            { matchId: 'wrong-start', directorSessionId: 'attacker', durationMs: 60000, sentAtEpochMs: 1000 },
            () => true
        );
        flushIncoming(fixture);
        expect(fixture.live.arenaSnapshotRef.current?.match).toBeUndefined();
        expect(events).toEqual([]);
    });
});

function incomingFixture(snapshot: ArenaSnapshot): IncomingFixture {
    return {
        activeEvent: new DeferredState<ArenaEvent | undefined>(undefined),
        events: new DeferredState<readonly ArenaEvent[]>([]),
        hits: new DeferredState<readonly PlayerHitAccepted[]>([]),
        pickups: new DeferredState<readonly PickupAccepted[]>([]),
        players: new DeferredState<ReadonlyMap<string, RemotePlayer>>(new Map()),
        matchRef: { current: undefined },
        live: createLiveArenaSnapshotFixture(snapshot),
        roomIdRef: { current: 'arena-1' },
        startRefusal: undefined,
        clock: 5000
    };
}

async function mountIncoming(fixture: IncomingFixture): Promise<IncomingOwners> {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let owners: Omit<IncomingOwners, 'unmount'> | undefined;
    function Harness() {
        const input = {
            setError: () => {},
            completeMatchStart: () => {},
            refuseMatchStart: (_matchId: string, refusal: ArenaMatchStartRefusal) => {
                fixture.startRefusal = refusal;
            },
            nowMs: () => fixture.clock,
            nowMonotonicMs: () => fixture.clock,
            nowDeviceEpochMs: () => fixture.clock,
            publishMatchLifecycleOutput: async (
                match: Pick<ArenaRallarGameMatchHandle, 'publishEvent'>,
                message: ArenaMatchLifecycleMessage
            ) => void await match.publishEvent(message, { ack: 'all-logical-recipients' }),
            arenaMatchRef: fixture.matchRef,
            ...fixture.live,
            roomIdRef: fixture.roomIdRef,
            setActiveEvent: fixture.activeEvent.set,
            setRemoteEvents: fixture.events.set,
            setPickupAcceptances: fixture.pickups.set,
            setRemotePlayerHits: fixture.hits.set,
            sessionRef: { current: undefined },
            setRemotePlayers: fixture.players.set,
            setRemoteShots: () => {}
        };
        const acceptance = useArenaStateAcceptance(input);
        owners = {
            acceptance,
            director: useArenaDirectorMessageAcceptance({ ...input, ...acceptance }),
            peers: useArenaPeerMessageAcceptance(input)
        };
        return null;
    }
    await act(async () => root.render(createElement(Harness)));
    if (!owners) {
        throw new Error('The incoming owners did not mount.');
    }
    return {
        ...owners,
        unmount: async () => {
            await act(async () => root.unmount());
            container.remove();
        }
    };
}

function replaceRoom(fixture: IncomingFixture): void {
    const snapshot = toArenaSnapshot(createInitialArenaState(12, 1000), 'replacement', 1000);
    fixture.live.setArenaSnapshot(snapshot);
    fixture.roomIdRef.current = 'replacement';
    fixture.activeEvent.value = undefined;
    fixture.events.value = [];
    fixture.hits.value = [];
    fixture.pickups.value = [];
    fixture.players.value = new Map();
}

function flushIncoming(fixture: IncomingFixture): void {
    fixture.activeEvent.flush();
    fixture.events.flush();
    fixture.hits.flush();
    fixture.pickups.flush();
    fixture.players.flush();
}

function incomingMessages(): IncomingMessages {
    const now = 1000;
    const initial = spawnWeaponPickup(createInitialArenaState(44, now), now, 'audit-pea-shooter');
    const pickup = initial.pickups[0];
    const pose: PlayerPose = {
        sessionId: 'attacker',
        username: 'attacker',
        color: '#00ffaa',
        position: [0, 1.72, 0],
        rotation: [0, 0, 0],
        vitals: createInitialVitalsState(),
        score: 0,
        seq: 1,
        sentAtEpochMs: now
    };
    const state = upsertPlayerPose(
        upsertPlayerPose(upsertPlayerPose(initial, pose, now), {
            ...pose,
            sessionId: 'target',
            position: [0, 1.72, 9]
        }, now),
        { ...pose, sessionId: 'picker', position: pickup.position },
        now
    );
    const started = startArenaMatch(state, { matchId: 'incoming-match', directorSessionId: 'attacker', durationMs: 60000, sentAtEpochMs: now }, now);
    if (!started.accepted) {
        throw new Error('Incoming acceptance fixture did not resolve.');
    }
    const ended = finishArenaMatchIfDue(started.state, now + 60001);
    if (!ended.match) {
        throw new Error('Incoming match fixture did not finish.');
    }
    return {
        snapshot: toArenaSnapshot(state, 'arena-1', now),
        start: { protocol: 'ar-eye-hunter.v1', kind: 'director-match-started', accepted: started.acceptedMatch },
        end: {
            protocol: 'ar-eye-hunter.v1',
            kind: 'director-match-ended',
            accepted: {
                match: ended.match,
                revision: ended.revision,
                acceptedAtEpochMs: now + 60001
            }
        },
        event: {
            protocol: 'ar-eye-hunter.v1',
            kind: 'arena-event',
            event: { id: 'incoming-event', kind: 'spawn-eye', startsAtEpochMs: now, expiresAtEpochMs: 9000, revision: state.revision + 1, source: 'director' }
        },
        ...incomingCombatMessages(state, now),
        motion: { protocol: 'ar-eye-hunter.v1', kind: 'player-pose', pose }
    };
}

/** What the fixture's match publishes: the kind of each event, and `snapshot` for each arena. */
function capturePublications(fixture: IncomingFixture): readonly string[] {
    const published: string[] = [];
    fixture.matchRef.current = {
        status: attackerDirectorStatus,
        publishEvent: async (event) => {
            published.push(event.kind);
            return { status: 'sent' };
        },
        publishSnapshot: async () => {
            published.push('snapshot');
            return { status: 'sent' };
        }
    };
    return published;
}

const REMATCH = { completedGameId: 'completed', settingsKey: 'duration:60000:0' } as const;

/** The completed match whose three players all confirmed the next one. */
function readyRematchSnapshot(): ArenaSnapshot {
    const started = startArenaMatch(hydrateArenaSnapshot(incomingMessages().snapshot), {
        matchId: REMATCH.completedGameId,
        directorSessionId: 'attacker',
        durationMs: 60_000,
        sentAtEpochMs: 1_000
    }, 1_000);
    const participants = readRallarGameParticipants(rallar.rooms.state().currentRoom, 1_000);
    const ready = participants.reduce((state, { sessionId, participationKey }) => {
        const command: ArenaRematchCommand = { ...REMATCH, sessionId, participationKey, kind: 'ready', ready: true };
        const accepted = applyArenaRematchCommand(state, command, { nowEpochMs: 1_000, leaderSessionId: 'attacker', participants });
        expect(accepted.left).toBeUndefined();
        return accepted.right!.state;
    }, finishArenaMatchIfDue(started.state, 61_001));
    return toArenaSnapshot(ready, 'arena-1', 1_000);
}

function attackerDirectorStatus(): RallarGameMatchStatus {
    return {
        phase: 'active',
        protocol: 'ar-eye-hunter.v1',
        topicId: 'room.ar-eye-hunter.director',
        localPeerId: 'attacker',
        directorPeerId: 'attacker',
        directorIsFresh: true,
        directorAuthority: 'active',
        egress: { reliable: 'ready', realtime: 'ready' },
        recovery: { status: 'idle' },
        started: true,
        stopped: false,
        updatedAtEpochMs: 1_000
    };
}

function incomingCombatMessages(state: ArenaSimulationState, now: number): Pick<IncomingMessages, 'hit' | 'pickup' | 'eye'> {
    const hit = resolvePlayerHitIntent({
        state,
        nowEpochMs: now,
        intent: {
            shot: {
                sessionId: 'attacker',
                username: 'attacker',
                color: '#00ffaa',
                origin: [0, 1.72, 0],
                direction: [0, 0, 1],
                seq: 1,
                sentAtEpochMs: now,
                weaponKind: 'pulse-rifle' as const
            },
            targetSessionId: 'target',
            predictedImpact: [0, 1.72, 9],
            sentAtEpochMs: now
        }
    });
    const picked = resolvePickupIntent(state, {
        pickupId: state.pickups[0].id,
        sessionId: 'picker',
        position: state.pickups[0].position,
        seq: 1,
        sentAtEpochMs: now
    }, now);
    const eye = resolveEyeAttackCue(state, {
        id: 'cue-1',
        targetId: state.targets[0].id,
        targetSessionId: 'target',
        origin: [0, 1.72, 0],
        aimPoint: [0, 1.72, 9],
        damage: 5,
        range: 50,
        coneRadians: 0.1,
        startsAtEpochMs: 500,
        firesAtEpochMs: now,
        expiresAtEpochMs: 2000,
        revision: state.revision
    }, now);
    if (!hit.accepted || !picked.accepted || !eye.accepted) {
        throw new Error('Incoming combat fixture did not resolve.');
    }
    return {
        hit: { protocol: 'ar-eye-hunter.v1', kind: 'director-combat-tick', shots: [], hits: [hit.acceptedHit] },
        pickup: { protocol: 'ar-eye-hunter.v1', kind: 'director-pickup-accepted', accepted: picked.acceptedPickup },
        eye: { protocol: 'ar-eye-hunter.v1', kind: 'director-combat-tick', shots: [], hits: [], eyeHits: [eye.acceptedAttack] }
    };
}
