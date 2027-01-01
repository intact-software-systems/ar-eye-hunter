import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import type { RallarDirectorStatus } from '@shared-web/browser/rallar.ts';
import {
    createRallarGameEnvelope,
    type RallarGameEnvelope,
    type RallarGameMatchStatus,
    type RallarGameSendResult
} from '@shared-web/game/mod.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { OnlineTable, type OnlineView } from '../../src/online/online-table.ts';
import type { TableIntent, TableSnapshot } from '../../src/online/table-protocol.ts';
import {
    isCell,
    isPlacement,
    placement,
    type Placement
} from '../placement.ts';

const roomRef = { applicationId: 'table', workspaceId: 'default', groupId: 'room' };
const host = 'host';
const guest = 'guest';
const initialStatus: RallarGameMatchStatus = {
    phase: 'lobby',
    protocol: 'rallar-table/v1',
    topicId: 'room.table.placement',
    roomRef,
    directorIsFresh: false,
    directorAuthority: 'none',
    egress: { reliable: 'empty', realtime: 'empty' },
    recovery: { status: 'idle' },
    started: true,
    stopped: false,
    updatedAtEpochMs: 1
};

type MatchConfig = Parameters<OnlineTable.Dependencies<Placement, number>['createGameMatch']>[0];

class TestRoom {
    snapshot = createGroupSnapshotFixture({ ...roomRef, sessionIds: [host, guest] });
    readonly ports = new Map<string, MatchConfig>();
    readonly sent: RallarGameEnvelope<TableIntent<number>>[] = [];
    readonly views = new Map<string, OnlineView<Placement>>();
    readonly disconnected = new Set<string>();
    readonly signedOut = new Set<string>();
    private seq = 0;
    private appointments = 0;
    private dropSnapshot = false;
    failure: 'before-delivery' | 'after-delivery' | undefined;
    fresh = true;
    serverEpochMs: number | undefined = 1_000;
    stops = 0;
    syncs = 0;

    table(sessionId: string, options: { series?: string; resuming?: boolean; } = {}): OnlineTable<Placement, number> {
        return new OnlineTable({
            ...options,
            room: { roomRef, snapshot: () => this.snapshot },
            rules: placement,
            isPosition: isPlacement,
            isAction: isCell,
            changed: (view) => this.views.set(sessionId, view)
        }, this.dependencies(sessionId));
    }

    view(sessionId: string): OnlineView<Placement> {
        const view = this.views.get(sessionId);
        if (!view) {
            throw new Error(`Missing player view: ${sessionId}`);
        }
        return view;
    }

    director(sessionId: string): RallarDirectorStatus {
        const appointment = this.appointments
            ? {
                version: 1 as const,
                mode: 'appointed-spa' as const,
                sessionId: host,
                principalId: host,
                epoch: this.appointments,
                appointedAtEpochMs: 1,
                heartbeatTtlMs: 10_000
            }
            : undefined;
        const isFresh = !!appointment && this.fresh;
        return {
            roomRef,
            role: sessionId === host ? 'director' : 'client',
            state: isFresh ? 'fresh' : 'stale',
            appointment,
            isDirector: !!appointment && sessionId === host,
            isFresh,
            active: isFresh,
            freshness: isFresh ? 'fresh' : 'stale',
            nowEpochMs: Date.now()
        };
    }

    private dependencies(sessionId: string): OnlineTable.Dependencies<Placement, number> {
        const participant = this.snapshot.activeSessions.find((entry) => entry.sessionId === sessionId);
        if (!participant) {
            throw new Error(`Missing session: ${sessionId}`);
        }
        const session: AuthSession = {
            clientId: participant.principalId,
            sessionId,
            username: participant.principalId,
            accessToken: 'test',
            expiresAtEpochMs: 60_000
        };
        return {
            session: () => this.signedOut.has(sessionId) ? undefined : session,
            connected: () => !this.disconnected.has(sessionId),
            director: () => this.director(sessionId),
            appoint: async () => {
                this.appointments++;
                return this.director(sessionId);
            },
            createGameMatch: (config) => this.bind(sessionId, config),
            serverClock: { deadlineAfter: (durationMs: number) => this.serverEpochMs === undefined ? undefined : this.serverEpochMs + durationMs },
            nowMonotonicMs: () => performance.now(),
            newId: () => `${sessionId}-${++this.seq}`
        };
    }

    private bind(sessionId: string, config: MatchConfig): ReturnType<OnlineTable.Dependencies<Placement, number>['createGameMatch']> {
        this.ports.set(sessionId, config);
        return {
            start: async () => initialStatus,
            stop: () => {
                this.stops++;
                this.ports.delete(sessionId);
            },
            sendIntent: async (intent) => this.send(sessionId, intent),
            publishSnapshot: async (snapshot) => {
                await this.deliverSnapshot(snapshot);
                return { status: 'sent' };
            },
            requestSync: async () => {
                this.syncs++;
                const snapshot = await this.ports.get(host)?.readSnapshot?.();
                if (snapshot) {
                    await this.deliverSnapshot(snapshot);
                }
                return { status: 'sent' };
            }
        };
    }

    private async send(sessionId: string, intent: TableIntent<number>): Promise<RallarGameSendResult> {
        const envelope = this.envelope('intent', sessionId, intent);
        this.sent.push(envelope);
        const failure = this.failure;
        this.failure = undefined;
        if (failure === 'before-delivery') {
            return { status: 'failed' };
        }
        this.dropSnapshot = failure === 'after-delivery';
        await this.ports.get(host)?.onIntent?.(envelope);
        return { status: failure === 'after-delivery' ? 'failed' : 'sent' };
    }

    private async deliverSnapshot(snapshot: TableSnapshot<Placement>): Promise<void> {
        if (this.dropSnapshot) {
            this.dropSnapshot = false;
            return;
        }
        for (const [sessionId, port] of this.ports) {
            if (sessionId !== host && !this.disconnected.has(sessionId)) {
                await port.onSnapshot?.(this.envelope('snapshot', host, snapshot));
            }
        }
    }

    envelope<T>(kind: 'intent' | 'snapshot', sessionId: string, payload: T): RallarGameEnvelope<T> {
        const participant = this.snapshot.activeSessions.find((session) => session.sessionId === sessionId);
        return createRallarGameEnvelope({
            protocol: 'rallar-table/v1',
            roomRef,
            kind,
            senderId: sessionId,
            senderGenerationId: participant?.generationId ?? 'missing',
            directorEpoch: this.appointments,
            seq: ++this.seq,
            payload
        });
    }
}

function beginTest(): TestRoom {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    return new TestRoom();
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it.each(['room', 'session'])('waits for server time without losing the host, then rejects an expired %s lease even with a slow device', async (lease) => {
    const room = beginTest();
    if (lease === 'room') {
        room.snapshot = { ...room.snapshot, group: { ...room.snapshot.group, expiresAtEpochMs: 15_000 } };
    }
    const owner = room.table(host);
    const friend = room.table(guest);
    await owner.start();
    await friend.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(room.view(host).canPlay).toBe(true);

    room.serverEpochMs = undefined;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(room.view(host)).toMatchObject({ canPlay: false, ended: false });
    expect(room.view(guest).ended).toBe(false);

    room.serverEpochMs = 12_000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(room.view(host).canPlay).toBe(true);
    room.serverEpochMs = lease === 'room' ? 15_000 : 60_000;
    await vi.advanceTimersByTimeAsync(500);
    expect(room.view(host).canPlay).toBe(false);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(room.view(guest).ended).toBe(true);
    owner.stop();
    friend.stop();
});

it('starts play when the same guest returns after missing the host’s readiness confirmation', async () => {
    const room = beginTest();
    const owner = room.table(host);
    const friend = room.table(guest);
    room.failure = 'before-delivery';
    await owner.start();
    await friend.start();
    room.failure = 'before-delivery';
    await vi.advanceTimersByTimeAsync(500);
    const initial = await room.ports.get(host)?.readSnapshot?.();
    expect(initial?.seats).toEqual([null, expect.objectContaining({ principalId: guest })]);

    const both = room.snapshot;
    room.disconnected.add(guest);
    room.snapshot = { ...both, activeSessions: both.activeSessions.filter((session) => session.principalId !== guest) };
    await vi.advanceTimersByTimeAsync(3000);
    expect(room.view(host)).toMatchObject({ canPlay: false, pending: false });

    room.disconnected.delete(guest);
    room.snapshot = both;
    await vi.advanceTimersByTimeAsync(3000);
    expect(room.view(host).canPlay).toBe(true);
    owner.play(7);
    expect(room.view(guest).match?.history).toEqual(['7']);
    owner.stop();
    friend.stop();
});

it('uses the same placement decision on both clients, repairs a failed send and recovers a reconnect', async () => {
    const room = beginTest();
    const owner = room.table(host);
    const friend = room.table(guest);
    await owner.start();
    expect(room.view(host).match).toBeUndefined();
    await friend.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(room.view(host).canPlay).toBe(true);
    expect(room.view(guest).canPlay).toBe(false);
    const initialBoard = room.view(guest).boardGeneration;
    owner.play(7);
    expect(room.view(guest).boardGeneration).toBe(initialBoard);
    expect(room.view(guest).match?.position.marks).toEqual([7]);
    room.failure = 'before-delivery';
    friend.play(4);
    expect(room.view(guest).pending).toBe(true);
    expect(room.view(guest).match?.position.marks).toEqual([7]);
    await vi.advanceTimersByTimeAsync(3500);
    expect(room.view(host).match?.history).toEqual(['7', '4']);
    expect(room.view(guest).match).toEqual(room.view(host).match);
    const retried = room.sent.filter((envelope) => envelope.payload.kind === 'turn' && envelope.senderId === guest);
    expect(retried).toHaveLength(2);
    expect(retried[0].payload.id).toBe(retried[1].payload.id);
    await room.ports.get(host)?.onIntent?.(retried[0]);
    expect(room.view(host).match?.revision).toBe(2);
    owner.play(6);
    room.failure = 'after-delivery';
    friend.play(3);
    expect(room.view(guest).pending).toBe(true);
    expect(room.view(guest).match?.history).toEqual(['7', '4', '6']);
    expect(room.view(host).match?.history).toEqual(['7', '4', '6', '3']);
    await vi.advanceTimersByTimeAsync(3000);
    expect(room.view(guest).match).toEqual(room.view(host).match);
    expect(room.view(guest).pending).toBe(false);
    expect(room.sent.filter((envelope) => envelope.payload.kind === 'turn' && envelope.payload.action === 3)).toHaveLength(1);
    room.failure = 'after-delivery';
    const beforeMissedTurn = room.view(guest).boardGeneration;
    owner.play(2);
    expect(room.view(guest).match?.history).toEqual(['7', '4', '6', '3']);
    await vi.advanceTimersByTimeAsync(6000);
    const recoveredBoard = room.view(guest).boardGeneration;
    expect(recoveredBoard).not.toBe(beforeMissedTurn);
    expect(room.view(guest).match).toEqual(room.view(host).match);

    room.disconnected.add(guest);
    room.snapshot = { ...room.snapshot, activeSessions: room.snapshot.activeSessions.filter((session) => session.principalId !== guest) };
    await vi.advanceTimersByTimeAsync(500);
    expect(room.view(host).connected).toBe(false);
    expect(room.view(guest).canPlay).toBe(false);
    room.disconnected.delete(guest);
    const reconnected = createGroupSnapshotFixture({ ...roomRef, sessionIds: [host, guest] });
    room.snapshot = {
        ...reconnected,
        activeSessions: reconnected.activeSessions.map((session) => session.principalId === guest ? { ...session, generationId: 'new-generation' } : session)
    };
    friend.sync();
    await vi.advanceTimersByTimeAsync(3000);
    expect(room.view(host).connected).toBe(true);
    expect(room.view(guest).boardGeneration).toBe(recoveredBoard);
    expect(room.view(guest).match).toEqual(room.view(host).match);
    await room.ports.get(host)?.onIntent?.(retried[0]);
    owner.resign();
    expect(room.view(guest).match?.result?.winner).toBe(1);
    owner.rematch();
    friend.rematch();
    expect(room.view(guest).seat).toBe(0);
    expect(room.view(guest).canPlay).toBe(true);
    expect(room.view(host).match?.position.marks).toEqual([]);
    owner.stop();
    friend.stop();
    expect(room.stops).toBe(2);
});

it.each(['turn', 'resignation', 'rematch'] as const)('keeps a %s made before the page showed that the other player is still coming back', async (kind) => {
    const room = beginTest();
    const owner = room.table(host);
    const friend = room.table(guest);
    await owner.start();
    await friend.start();
    await vi.advanceTimersByTimeAsync(1000);
    if (kind === 'rematch') {
        friend.resign();
        friend.rematch();
    }
    const both = room.snapshot;
    room.disconnected.add(guest);
    room.snapshot = { ...both, activeSessions: both.activeSessions.filter((session) => session.principalId !== guest) };
    expect(room.view(host).connected).toBe(true);

    if (kind === 'turn') {
        owner.play(7);
    }
    else if (kind === 'resignation') {
        owner.resign();
    }
    else {
        owner.rematch();
    }
    await vi.advanceTimersByTimeAsync(5000);
    expect(room.view(host)).toMatchObject({
        canPlay: false,
        pending: true,
        status: 'Waiting for the other player to reconnect…'
    });
    expect(room.view(host).match?.history).toEqual([]);

    room.disconnected.delete(guest);
    room.snapshot = {
        ...both,
        activeSessions: both.activeSessions.map((session) => session.principalId === guest ? { ...session, generationId: 'replacement' } : session)
    };
    friend.sync();
    await vi.advanceTimersByTimeAsync(3000);
    const outcome = {
        turn: { history: ['7'], result: undefined },
        resignation: { history: [], result: expect.objectContaining({ winner: 1 }) },
        rematch: { history: [], result: undefined }
    }[kind];
    for (const player of [host, guest]) {
        expect(room.view(player)).toMatchObject({ connected: true, pending: false, match: outcome });
    }
    expect(room.view(host).seat).toBe(kind === 'rematch' ? 1 : 0);
    owner.stop();
    friend.stop();
});

it.each(['another player', 'a second session'])('stops requesting an occupied seat after the host refuses %s', async (visitorKind) => {
    const room = beginTest();
    const owner = room.table(host);
    const friend = room.table(guest);
    await owner.start();
    await friend.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(room.view(host).canPlay).toBe(true);
    const replacement = 'new-session';
    if (visitorKind === 'another player') {
        friend.stop();
        room.snapshot = createGroupSnapshotFixture({ ...roomRef, sessionIds: [host, replacement] });
    }
    else {
        const guestSession = room.snapshot.activeSessions.find((session) => session.principalId === guest);
        if (!guestSession) {
            throw new Error('Guest session missing');
        }
        room.snapshot = {
            ...room.snapshot,
            activeSessions: [...room.snapshot.activeSessions, { ...guestSession, sessionId: replacement, generationId: 'second' }]
        };
    }
    const visitor = room.table(replacement);
    await visitor.start();
    await vi.advanceTimersByTimeAsync(3000);
    const requests = room.sent.filter((envelope) => envelope.senderId === replacement && envelope.payload.kind === 'ready');
    expect(requests).toHaveLength(1);
    expect(room.view(replacement)).toMatchObject({ ended: true, pending: false, status: expect.stringMatching(/seat.*occupied/i) });
    expect(room.view(host).ended).toBe(false);
    expect(room.view(guest).ended).toBe(false);
    owner.stop();
    friend.stop();
    visitor.stop();
});

it('rejects commands from the wrong room or generation and terminates when the creator disappears', async () => {
    const room = beginTest();
    const owner = room.table(host);
    const friend = room.table(guest);
    await owner.start();
    await friend.start();
    await vi.advanceTimersByTimeAsync(1000);
    const match = room.view(host).match;
    if (!match) {
        throw new Error('Both players should have confirmed readiness.');
    }
    const command = room.envelope(
        'intent',
        host,
        { game: 'placement', version: 1, matchId: match.id, revision: 0, id: 'forged', kind: 'turn', action: 9 } as const
    );
    await room.ports.get(host)?.onIntent?.({ ...command, roomRef: { ...roomRef, workspaceId: 'other' } });
    await room.ports.get(host)?.onIntent?.({ ...command, senderGenerationId: 'old' });
    await room.ports.get(host)?.onIntent?.({ ...command, directorEpoch: 0 });
    expect(room.view(host).match?.history).toEqual([]);
    owner.stop();
    room.fresh = false;
    await vi.advanceTimersByTimeAsync(59_000);
    expect(room.view(guest)).toMatchObject({ ended: false, connected: false, status: 'Waiting for the host…' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(room.view(guest).ended).toBe(true);
    expect(room.view(guest).match?.result).toBeUndefined();
    const last = room.view(guest);
    friend.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(room.view(guest)).toBe(last);
    expect(room.stops).toBe(2);
});

it('ends for a waiting player when the host closes the room and with it the player’s session', async () => {
    const room = beginTest();
    const friend = room.table(guest);
    await friend.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(room.view(guest).ended).toBe(false);
    room.disconnected.add(guest);
    room.signedOut.add(guest);
    await vi.advanceTimersByTimeAsync(1000);
    expect(room.view(guest)).toMatchObject({ ended: true, status: 'The table has closed.' });
});

it('cannot silently replace the existing director with a new host runtime after state loss', async () => {
    const room = beginTest();
    const original = room.table(host);
    await original.start();
    original.stop();
    const reloaded = room.table(host);
    await reloaded.start();
    expect(room.view(host).ended).toBe(true);
    expect(room.director(host).appointment?.epoch).toBe(1);
    expect(room.view(host).match).toBeUndefined();
    reloaded.stop();
    expect(room.stops).toBe(2);
});

it('refuses to restart a switched game when the host reloads without its accepted board', async () => {
    const room = beginTest();
    const original = room.table(host, { series: 'second' });
    await original.start();
    original.stop();
    const reloaded = room.table(host, { series: 'second', resuming: true });
    await reloaded.start();
    expect(room.view(host).ended).toBe(true);
    expect(room.view(host).match).toBeUndefined();
    reloaded.stop();
});

it('keeps a restored host paused until a fresh director heartbeat and then accepts the next turn', async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
        getItem: (key: string) => saved.get(key) ?? null,
        removeItem: (key: string) => saved.delete(key),
        setItem: (key: string, value: string) => saved.set(key, value)
    });
    const room = beginTest();
    const original = room.table(host);
    const friend = room.table(guest);
    await original.start();
    await friend.start();
    await vi.advanceTimersByTimeAsync(1000);
    original.play(7);
    expect(room.view(guest).match?.history).toEqual(['7']);
    friend.play(4);
    const accepted = room.sent.find((envelope) => envelope.senderId === guest && envelope.payload.kind === 'turn');
    if (!accepted) {
        throw new Error('Guest did not send a turn');
    }
    original.saveForReload();
    original.stop();
    room.fresh = false;
    const reloaded = room.table(host, { resuming: true });
    await reloaded.start();
    expect(room.view(host)).toMatchObject({ ended: false, connected: false, canPlay: false });
    room.fresh = true;
    await vi.advanceTimersByTimeAsync(3000);
    await room.ports.get(host)?.onIntent?.(accepted);
    const restored = await room.ports.get(host)?.readSnapshot?.();
    expect(restored?.acknowledgements).toContainEqual(expect.objectContaining({ id: accepted.payload.id, accepted: true }));
    expect(room.view(host).match?.history).toEqual(['7', '4']);
    expect(room.view(host).canPlay).toBe(true);
    reloaded.play(6);
    expect(room.view(guest).match?.history).toEqual(['7', '4', '6']);
    reloaded.stop();
    friend.stop();
});
