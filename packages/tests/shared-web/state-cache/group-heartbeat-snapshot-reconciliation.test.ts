import { browserStateCacheLifecycle } from '@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts';
import { adoptGroupSnapshotsFromHeartbeat } from '@shared-web/browser/state-cache/group-heartbeat-snapshot-adoption.ts';
import {
    acceptGroupStateDeltaEnvelope,
    toGroupSnapshotFromDeltaEnvelope
} from '@shared-web/browser/state-cache/group-state-delta-application.ts';
import {
    acceptAuthoritativeGroupStateSnapshot,
    acceptGroupStateSnapshotsOrRecompute
} from '@shared-web/browser/state-cache/state-cache-snapshot-adoption.ts';
import {
    setBrowserStateReadDiagnosticsSink,
    type BrowserStateReadDiagnosticEvent
} from '@shared-web/browser/state-read/diagnostics.ts';
import { isRallarGroupDirectorSessionActive, readRallarGroupDirectorFromSnapshot } from '@shared/api/group-director.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { readRoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { createPassThroughGroupStateSnapshotChangeSink } from '@shared/repository/group-state-snapshot-change-sink.ts';
import * as groupStateSnapshotsRepository from '@shared/repository/group-state-snapshots-repository.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import { toDirectedGroupSnapshot } from '../../shared/to-directed-group-snapshot.ts';
import {
    createGroupSnapshot,
    createGroupStateDeltaEnvelope,
    createWebRtcGroupManager,
    withGroupCausalRevision
} from './browser-state-cache-lifecycle-fixtures.ts';

/** One sink per file, so a connect's initialise and hydrate match as the middleware's do. */
const passThroughGroupStateDiagnostics = createPassThroughGroupStateSnapshotChangeSink();

describe('group heartbeat snapshot reconciliation', () => {
    beforeEach(() => {
        configureTestCacheRepositories();
    });

    it('reconciles a removed peer when the surviving session lease advances at the same causal revision', async () => {
        const now = Date.now();
        const group = createGroupSnapshot({
            groupId: 'heartbeat-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-a', 'session-b'],
            snapshotVersion: 1
        });
        const observed = {
            ...group,
            activeSessions: group.activeSessions.map((session) => ({
                ...session,
                lastHeartbeatAtEpochMs: now,
                expiresAtEpochMs: now + 60_000
            }))
        };
        const returned = {
            ...observed,
            activeSessions: [{
                ...observed.activeSessions[0]!,
                lastHeartbeatAtEpochMs: now + 1_000,
                expiresAtEpochMs: now + 120_000
            }],
            onlineMemberCount: 1
        };
        const manager = createWebRtcGroupManager();
        const listener = vi.fn();
        const unsubscribe = browserStateCacheLifecycle.onChange(listener);

        try {
            await browserStateCacheLifecycle.hydrate({
                groupStateDiagnostics: passThroughGroupStateDiagnostics,
                webRtcGroupManager: manager,
                clientData: { clientId: 'session-a', sessionId: 'session-a', isOnline: true },
                clientSnapshots: [],
                groupSnapshots: [observed],
                options: { scope: { applicationId: 'app-1', workspaceId: 'workspace-b' } }
            });
            manager.acceptGroupUpdate.mockClear();
            listener.mockClear();

            adoptGroupSnapshotsFromHeartbeat([observed], [returned]);
            await groupStateSnapshotsRepository.waitForGroupStateSnapshotChangesIdle();

            expect(groupStateSnapshotsRepository.findGroupStateSnapshotByRef(group.group)).toBe(returned);
            expect(manager.acceptGroupUpdate).toHaveBeenCalledWith(returned);
            expect(listener).toHaveBeenCalledWith({ clients: [], groups: [returned] });
        }
        finally {
            unsubscribe();
        }
    });

    it('adopts the server\'s snapshot when the cached one holds other content at the same causal revision', async () => {
        const group = createGroupSnapshot({
            groupId: 'heartbeat-divergent-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-a', 'session-b', 'session-c'],
            snapshotVersion: 5
        });
        const grantOf = (principalId: string) => ({
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            groupId: 'heartbeat-divergent-room',
            principalId,
            topics: { 'room.feed': { publish: true, subscribe: false } },
            updated: group.group.updated
        });
        const observed = { ...group, publicationGrants: [grantOf('session-b')] };
        const returned = { ...group, publicationGrants: [grantOf('session-b'), grantOf('session-c')] };
        await browserStateCacheLifecycle.hydrate({
            groupStateDiagnostics: passThroughGroupStateDiagnostics,
            webRtcGroupManager: createWebRtcGroupManager(),
            clientData: { clientId: 'session-a', sessionId: 'session-a', isOnline: true },
            clientSnapshots: [],
            groupSnapshots: [observed],
            options: { scope: { applicationId: 'app-1', workspaceId: 'workspace-b' } }
        });

        const diagnostics: BrowserStateReadDiagnosticEvent[] = [];
        setBrowserStateReadDiagnosticsSink((event) => diagnostics.push(event));

        try {
            expect(() => adoptGroupSnapshotsFromHeartbeat([observed], [returned])).not.toThrow();
            await groupStateSnapshotsRepository.waitForGroupStateSnapshotChangesIdle();
        }
        finally {
            setBrowserStateReadDiagnosticsSink(undefined);
        }

        expect(groupStateSnapshotsRepository.findGroupStateSnapshotByRef(group.group)).toEqual(returned);
        expect(diagnostics).toEqual([{
            name: 'rallar.browser.state-read',
            feature: 'group',
            operation: 'heartbeat',
            result: 'revision-conflict',
            durationMs: 0
        }]);
    });
});

/** A page that never gets an event of the director's renewals: its own heartbeat answers are all it learns them from. */
describe('the director lease a page learns from its heartbeat answers', () => {
    const START = 1_000_000;
    const DIRECTOR_LEASE_MS = 11_000;

    beforeEach(() => {
        configureTestCacheRepositories();
        setBrowserStateReadDiagnosticsSink(undefined);
    });

    function roomAt(atEpochMs: number, leaseMs = DIRECTOR_LEASE_MS): GroupSnapshot {
        const room = createGroupSnapshot({
            groupId: 'directed-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['director', 'guest'],
            snapshotVersion: 1
        });
        return toDirectedGroupSnapshot({
            ...room,
            activeSessions: room.activeSessions.map((session) => ({
                ...session,
                lastHeartbeatAtEpochMs: atEpochMs,
                expiresAtEpochMs: atEpochMs + leaseMs
            }))
        }, { directorLeaseExpiresAtEpochMs: atEpochMs + leaseMs });
    }

    /** The room once the director's session connected again as a new generation, whose lease the server takes as it is. */
    function roomAfterReconnectAt(atEpochMs: number): GroupSnapshot {
        const room = withGroupCausalRevision(roomAt(atEpochMs), { groupRevision: 2, presenceRevision: 2 });
        return {
            ...room,
            activeSessions: room.activeSessions.map((session) =>
                session.sessionId === 'director' ? { ...session, generationId: 'reconnected', generationVersion: 2 } : session
            )
        };
    }

    /** The room at its revision with the leases the director and the guest renewed at different times. */
    function roomRenewedAt(directorAtEpochMs: number, guestAtEpochMs: number): GroupSnapshot {
        const room = roomAt(directorAtEpochMs);
        const [, guest] = roomAt(guestAtEpochMs).activeSessions;
        return { ...room, activeSessions: [room.activeSessions[0]!, guest!] };
    }

    function withoutGuest(room: GroupSnapshot): GroupSnapshot {
        return { ...room, activeSessions: room.activeSessions.slice(0, 1), onlineMemberCount: 1 };
    }

    function heldLeaseEnds() {
        const held = heldRoom();
        return {
            director: readRoomDirectorSuccession(held.group.metadata)?.directorLeaseExpiresAtEpochMs,
            sessions: held.activeSessions.map((session) => session.expiresAtEpochMs)
        };
    }

    /** Another member's change: a presence revision, as the group row that holds the director lease is not written. */
    function toNextRevision(room: GroupSnapshot): GroupSnapshot {
        return withGroupCausalRevision(room, { groupRevision: 1, presenceRevision: 2 });
    }

    function heldRoom(): GroupSnapshot {
        const held = groupStateSnapshotsRepository.findGroupStateSnapshotByRef(roomAt(START).group);
        if (!held) {
            throw new Error('The page holds no room');
        }
        return held;
    }

    function isDirectorLive(atEpochMs: number): boolean {
        const held = heldRoom();
        return isRallarGroupDirectorSessionActive(held, readRallarGroupDirectorFromSnapshot(held), atEpochMs);
    }

    it('keeps the director live long past the lease the page joined with', () => {
        groupStateSnapshotsRepository.setGroupStateSnapshot(roomAt(START));
        for (let second = 1; second <= 60; second += 1) {
            const now = START + second * 1_000;
            expect(isDirectorLive(now)).toBe(true);
            adoptGroupSnapshotsFromHeartbeat([heldRoom()], [roomAt(now)]);
        }
        expect(readRoomDirectorSuccession(heldRoom().group.metadata)?.directorLeaseExpiresAtEpochMs)
            .toBe(START + 60_000 + DIRECTOR_LEASE_MS);
    });

    it('starts a joining or reloading page from the lease of that moment and renews it from the next answer', () => {
        groupStateSnapshotsRepository.setGroupStateSnapshot(roomAt(START + 30_000));
        expect(isDirectorLive(START + 40_999)).toBe(true);
        adoptGroupSnapshotsFromHeartbeat([heldRoom()], [roomAt(START + 40_000)]);
        expect(isDirectorLive(START + 50_999)).toBe(true);
    });

    it('sees a live director as lost between answers that come further apart than the director lease', () => {
        groupStateSnapshotsRepository.setGroupStateSnapshot(roomAt(START));
        expect(isDirectorLive(START + 19_000)).toBe(false);
        adoptGroupSnapshotsFromHeartbeat([heldRoom()], [roomAt(START + 19_900)]);
        expect(isDirectorLive(START + 20_000)).toBe(true);
    });

    it('takes the later director lease from an answer whose session leases are unchanged', () => {
        const held = roomAt(START);
        groupStateSnapshotsRepository.setGroupStateSnapshot(held);
        const answer = { ...held, group: roomAt(START + 5_000).group };
        adoptGroupSnapshotsFromHeartbeat([held], [answer]);
        expect(heldRoom()).toEqual(answer);
    });

    it('keeps the later director lease when an older answer arrives after it', () => {
        const later = roomAt(START + 5_000);
        groupStateSnapshotsRepository.setGroupStateSnapshot(later);
        adoptGroupSnapshotsFromHeartbeat([later], [roomAt(START)]);
        expect(heldRoom()).toBe(later);
        adoptGroupSnapshotsFromHeartbeat([later], [{ ...later, group: roomAt(START).group }]);
        expect(heldRoom()).toBe(later);
    });

    it('keeps the later director and session leases when a delta was read before them', () => {
        const held = roomAt(START + 5_000);
        const read = toNextRevision(roomAt(START));
        const envelope = { ...createGroupStateDeltaEnvelope(read, held.causalRevision), sessions: read.activeSessions };
        const applied = toGroupSnapshotFromDeltaEnvelope(held, envelope).right;
        expect(applied?.causalRevision).toEqual(envelope.resultingCausalRevision);
        expect(readRoomDirectorSuccession(applied?.group.metadata)?.directorLeaseExpiresAtEpochMs)
            .toBe(START + 5_000 + DIRECTOR_LEASE_MS);
        expect(applied?.activeSessions).toEqual(held.activeSessions);
    });

    it('takes the later director lease from an answer that a newer room revision overtook', () => {
        const observed = roomAt(START);
        const overtaking = toNextRevision(roomAt(START));
        groupStateSnapshotsRepository.setGroupStateSnapshot(overtaking);
        adoptGroupSnapshotsFromHeartbeat([observed], [roomAt(START + 5_000)]);
        expect(heldRoom().causalRevision).toEqual(overtaking.causalRevision);
        expect(isDirectorLive(START + 5_000 + DIRECTOR_LEASE_MS - 1)).toBe(true);
    });

    it('takes the shorter lease a delta announces for a reconnected director, and renews it from then on', async () => {
        const held = roomAt(START, 120_000);
        groupStateSnapshotsRepository.setGroupStateSnapshot(held);
        const reconnected = roomAfterReconnectAt(START + 2_000);
        const applied = await acceptGroupStateDeltaEnvelope(
            { ...createGroupStateDeltaEnvelope(reconnected, held.causalRevision), sessions: [reconnected.activeSessions[0]!] },
            { applicationId: 'app-1', workspaceId: 'workspace-b' }
        );
        expect(applied).toBe('applied');
        expect(heldLeaseEnds().director).toBe(START + 2_000 + DIRECTOR_LEASE_MS);

        for (let second = 3; second <= 60; second += 1) {
            adoptGroupSnapshotsFromHeartbeat([heldRoom()], [roomAfterReconnectAt(START + second * 1_000)]);
        }
        expect(heldLeaseEnds()).toEqual({
            director: START + 60_000 + DIRECTOR_LEASE_MS,
            sessions: [START + 60_000 + DIRECTOR_LEASE_MS, START + 120_000]
        });
    });

    it('does not take the longer lease of the replaced director connection from a late answer', () => {
        const observed = roomAt(START, 119_000);
        const reconnected = roomAfterReconnectAt(START + 2_000);
        const beforeItsSummary = withGroupCausalRevision(roomAt(START + 2_000), { groupRevision: 2, presenceRevision: 1 });
        for (const held of [beforeItsSummary, reconnected]) {
            groupStateSnapshotsRepository.setGroupStateSnapshot(held);
            adoptGroupSnapshotsFromHeartbeat([observed], [roomAt(START, 120_000)]);
            expect(heldLeaseEnds().director).toBe(START + 2_000 + DIRECTOR_LEASE_MS);
        }
    });

    it.each(
        [
            ['the director', START + 5_000, START],
            ['the guest', START, START + 5_000]
        ] as const
    )('takes the later lease of %s from an answer in which the other lease is older', (_case, directorAt, guestAt) => {
        const held = roomRenewedAt(START + 5_000 - (directorAt - START), START + 5_000 - (guestAt - START));
        groupStateSnapshotsRepository.setGroupStateSnapshot(held);
        adoptGroupSnapshotsFromHeartbeat([held], [roomRenewedAt(directorAt, guestAt)]);
        expect(heldRoom()).toEqual(roomRenewedAt(START + 5_000, START + 5_000));
    });

    it('keeps the later director lease when an answer that lists a missing member again holds an older one', () => {
        const held = withoutGuest(roomAt(START));
        const later = { ...held, group: roomAt(START + 5_000).group };
        groupStateSnapshotsRepository.setGroupStateSnapshot(later);
        adoptGroupSnapshotsFromHeartbeat([later], [roomAt(START)]);
        expect(heldLeaseEnds().director).toBe(START + 5_000 + DIRECTOR_LEASE_MS);
    });

    it.each(
        [
            ['a point read', acceptAuthoritativeGroupStateSnapshot],
            ['a list read', (read, scope) => acceptGroupStateSnapshotsOrRecompute([read], scope)]
        ] satisfies [string, (read: GroupSnapshot, scope: StateScope) => Promise<boolean>][]
    )('takes the later leases of a room it already holds from %s, and never an older one', async (_case, accept) => {
        const scope = { applicationId: 'app-1', workspaceId: 'workspace-b' };
        groupStateSnapshotsRepository.setGroupStateSnapshot(roomAt(START));
        await accept(roomAt(START + 20_000), scope);
        expect(isDirectorLive(START + 20_000)).toBe(true);
        expect(heldRoom()).toEqual(roomAt(START + 20_000));

        await accept(roomAt(START + 10_000), scope);
        expect(heldRoom()).toEqual(roomAt(START + 20_000));
    });
});
