import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import {
    initHeartbeat,
    SESSION_HEARTBEAT_RENEWAL_MARGIN_MS,
    stopHeartbeat
} from '@shared-web/browser/session/browser-session-heartbeat.ts';
import {
    adoptGroupSnapshotsFromHeartbeat,
    isGroupHeartbeatSnapshotRenewal
} from '@shared-web/browser/state-cache/group-heartbeat-snapshot-adoption.ts';
import {
    BROWSER_STATE_CACHE_TTL_MS,
    initialiseBrowserCacheRepositories
} from '@shared-web/browser/state-cache/initialise-browser-cache-repositories.ts';
import {
    newALEventRoute,
    newALMulticastMessage
} from '@shared/al-contracts/al-contract.ts';
import type {
    AuthSession,
    ClientInfo,
    OverlayInfo
} from '@shared/api/api-config.ts';
import { isSameGroupRef, toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { ClientSnapshot } from '@shared/api/client-types.ts';
import type { GroupPresenceSession, GroupSnapshot } from '@shared/api/group-types.ts';
import { defaultRepositoryManager } from '@shared/cache/defaultRepositoryManager.ts';
import { computeRtcRoomSnapshotAdmission } from '@shared/multicast/room-authority/rtc-room-snapshot-admission.ts';
import * as clientStateSnapshotsRepository from '@shared/repository/client-state-snapshots-repository.ts';
import {
    findGroupStateSnapshotsBySessionIds,
    getAllGroupStateSnapshots,
    observeGroupStateSnapshot,
    onGroupStateSnapshotChange,
    readableGroupStateSnapshotCache,
    removeGroupStateSnapshotIfUnchanged,
    replaceGroupStateSnapshotIfUnchanged,
    setGroupStateSnapshot,
    waitForGroupStateSnapshotChangesIdle
} from '@shared/repository/group-state-snapshots-repository.ts';
import {
    readableAcceptedOverlayCache,
    setCurrentAcceptedServerOverlayById
} from '@shared/repository/overlays-repository.ts';

import {
    createActiveClientInstanceFixture,
    createActiveClientSessionFixture,
    createClientSnapshotFixture
} from '../authoritative-group-fixtures.ts';
import {
    createGroupSnapshot
} from './browser-state-cache-lifecycle-fixtures.ts';

const roomRef = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    groupId: 'room-1'
};
const overlayId = toScopedOverlayId(roomRef);
const clientData: ClientInfo = {
    clientId: 'receiver',
    sessionId: 'receiver',
    isOnline: true
};
const authSession: AuthSession = {
    clientId: clientData.clientId,
    sessionId: clientData.sessionId,
    username: clientData.clientId,
    accessToken: 'test-token',
    expiresAtEpochMs: 180_000
};

describe('browser group authority retention', () => {
    beforeEach(async () => {
        await defaultRepositoryManager.clear();
        configureApiClient({ apiBaseUrl: '' });
        vi.useFakeTimers();
        vi.setSystemTime(1_000);
        initialiseBrowserCacheRepositories(Date.now);
    });

    afterEach(() => {
        stopHeartbeat();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('keeps room authority readable after a successful current heartbeat renews its cache lifetime', async () => {
        const current = createRoomAuthority(180_000, 1_000);
        const overlay = createAcceptedOverlay();
        const message = createRoomMessage();
        expect(observeGroupStateSnapshot(current)).toBe('inserted');
        expect(setCurrentAcceptedServerOverlayById(overlayId, overlay)).toBe('initial-set');

        vi.setSystemTime(50_000);
        const fetchUrls = await runSuccessfulHeartbeat(current);

        vi.setSystemTime(70_001);
        const readableAuthority = readRtcRoomAuthority();
        const acceptedOverlay = readableAcceptedOverlayCache().read(overlayId);
        const admission = computeRtcRoomSnapshotAdmission({
            message,
            snapshot: readableAuthority,
            overlay: acceptedOverlay,
            selfPeerId: 'receiver',
            fromPeerId: 'origin',
            recipientPeerId: undefined,
            ingressHopVerdict: 'judged',
            layoutChanges: { transitions: [], replacedLayoutOverlapMs: 15_000, planned: null },
            nowMs: Date.now()
        });

        expect.soft(readableAuthority).toEqual(current);
        expect.soft(acceptedOverlay).toEqual(overlay);
        expect(admission.kind).toBe('authorized');
        expect(fetchUrls).toEqual([
            expect.stringContaining('/clients/receiver/instances/receiver/sessions/receiver/heartbeat/requests/'),
            expect.stringContaining('/groups/room-1/sessions/receiver/heartbeat/requests/')
        ]);
    });

    it('adopts whole renewed session leases from a successful current heartbeat', async () => {
        const previous = createRoomAuthority(40_000, 1_000);
        const renewed = createRoomAuthority(120_000, 20_000);
        const overlay = createAcceptedOverlay();
        const message = createRoomMessage();
        expect(observeGroupStateSnapshot(previous)).toBe('inserted');
        expect(setCurrentAcceptedServerOverlayById(overlayId, overlay)).toBe('initial-set');

        vi.setSystemTime(20_000);
        await runSuccessfulHeartbeat(renewed);

        vi.setSystemTime(50_000);
        const readableAuthority = readRtcRoomAuthority();
        const acceptedOverlay = readableAcceptedOverlayCache().read(overlayId);
        const admission = computeRtcRoomSnapshotAdmission({
            message,
            snapshot: readableAuthority,
            overlay: acceptedOverlay,
            selfPeerId: 'receiver',
            fromPeerId: 'origin',
            recipientPeerId: undefined,
            ingressHopVerdict: 'judged',
            layoutChanges: { transitions: [], replacedLayoutOverlapMs: 15_000, planned: null },
            nowMs: Date.now()
        });

        expect.soft(
            readableAuthority?.activeSessions.map((session) => ({
                sessionId: session.sessionId,
                lastHeartbeatAtEpochMs: session.lastHeartbeatAtEpochMs,
                expiresAtEpochMs: session.expiresAtEpochMs
            }))
        ).toEqual(
            renewed.activeSessions.map((session) => ({
                sessionId: session.sessionId,
                lastHeartbeatAtEpochMs: session.lastHeartbeatAtEpochMs,
                expiresAtEpochMs: session.expiresAtEpochMs
            }))
        );
        expect.soft(acceptedOverlay).toEqual(overlay);
        expect(admission.kind).toBe('authorized');
        expect(findGroupStateSnapshotsBySessionIds(['origin', 'receiver'])).toEqual([
            renewed
        ]);
    });

    it('adopts an unchanged cached observation when its in-flight heartbeat response crosses the cache TTL', () => {
        const observed = createRoomAuthority(120_000, 1_000);
        const renewed = createRoomAuthority(140_000, 60_000);
        expect(observeGroupStateSnapshot(observed)).toBe('inserted');

        vi.setSystemTime(50_000);
        const observedBeforeHeartbeat = getAllGroupStateSnapshots();
        expect(observedBeforeHeartbeat).toEqual([observed]);
        vi.setSystemTime(61_001);
        expect(readRtcRoomAuthority()).toBeUndefined();

        adoptGroupSnapshotsFromHeartbeat(observedBeforeHeartbeat, [renewed]);

        expect(readRtcRoomAuthority()).toBe(renewed);
    });

    it('adopts a heartbeat liveness reduction across cache TTL when a surviving lease advances', () => {
        const observed = withLeasePairs(createRoomAuthority(120_000, 20_000), [
            [20_000, 55_000],
            [20_000, 120_000]
        ]);
        expect(observeGroupStateSnapshot(observed)).toBe('inserted');

        vi.setSystemTime(50_000);
        const observedBeforeHeartbeat = getAllGroupStateSnapshots();
        const returned = withActiveSessions(observed, [{
            ...observed.activeSessions[1]!,
            lastHeartbeatAtEpochMs: 60_000,
            expiresAtEpochMs: 140_000
        }]);
        vi.setSystemTime(61_001);
        expect(readRtcRoomAuthority()).toBeUndefined();

        adoptGroupSnapshotsFromHeartbeat(observedBeforeHeartbeat, [returned]);

        expect(readRtcRoomAuthority()).toBe(returned);
        expect(findGroupStateSnapshotsBySessionIds(['origin'])).toEqual([]);
        expect(findGroupStateSnapshotsBySessionIds(['receiver'])).toEqual([returned]);
    });

    it('restores a renewed room session from a current same-tuple heartbeat', () => {
        const full = withLeasePairs(createRoomAuthority(120_000, 20_000), [
            [20_000, 25_000],
            [20_000, 120_000]
        ]);
        const observed = withActiveSessions(full, [full.activeSessions[1]!]);
        const returned = withLeasePairs(full, [
            [31_000, 140_000],
            [31_000, 140_000]
        ]);
        vi.setSystemTime(30_000);
        expect(observeGroupStateSnapshot(observed)).toBe('inserted');
        expect(readRtcRoomAuthority()).toBe(observed);

        vi.setSystemTime(31_000);
        adoptGroupSnapshotsFromHeartbeat([observed], [returned]);

        expect(readRtcRoomAuthority()).toBe(returned);
        expect(findGroupStateSnapshotsBySessionIds(['origin'])).toEqual([returned]);
    });

    it('restores a same-tuple room session when the in-flight heartbeat crosses the cache TTL', () => {
        const full = withLeasePairs(createRoomAuthority(120_000, 20_000), [
            [20_000, 25_000],
            [20_000, 120_000]
        ]);
        const observed = withActiveSessions(full, [full.activeSessions[1]!]);
        const returned = withLeasePairs(full, [
            [60_000, 150_000],
            [60_000, 150_000]
        ]);
        vi.setSystemTime(30_000);
        expect(observeGroupStateSnapshot(observed)).toBe('inserted');

        vi.setSystemTime(50_000);
        const observedBeforeHeartbeat = getAllGroupStateSnapshots();
        expect(observedBeforeHeartbeat).toEqual([observed]);
        vi.setSystemTime(91_001);
        expect(readRtcRoomAuthority()).toBeUndefined();

        adoptGroupSnapshotsFromHeartbeat(observedBeforeHeartbeat, [returned]);

        expect(readRtcRoomAuthority()).toBe(returned);
        expect(findGroupStateSnapshotsBySessionIds(['origin'])).toEqual([returned]);
    });

    it('does not let a delayed same-tuple expansion overwrite concurrent lease renewal after cache TTL', () => {
        const full = createRoomAuthority(120_000, 20_000);
        const observed = withActiveSessions(full, [full.activeSessions[1]!]);
        const returned = withLeasePairs(full, [
            [30_000, 140_000],
            [30_000, 140_000]
        ]);
        const concurrent = withLeasePairs(observed, [[40_000, 160_000]]);
        vi.setSystemTime(30_000);
        expect(observeGroupStateSnapshot(observed)).toBe('inserted');
        vi.setSystemTime(91_001);
        expect(readRtcRoomAuthority()).toBeUndefined();
        expect(replaceGroupStateSnapshotIfUnchanged(observed, concurrent)).toBe(true);

        adoptGroupSnapshotsFromHeartbeat([observed], [returned]);

        expect(readRtcRoomAuthority()).toBe(concurrent);
    });

    it('adopts a trusted same-tuple expansion across cache TTL when session timestamps tie', () => {
        const full = createRoomAuthority(120_000, 30_000);
        const observed = withActiveSessions(full, [full.activeSessions[1]!]);
        vi.setSystemTime(30_000);
        expect(observeGroupStateSnapshot(observed)).toBe('inserted');
        vi.setSystemTime(91_001);
        expect(readRtcRoomAuthority()).toBeUndefined();

        adoptGroupSnapshotsFromHeartbeat([observed], [full]);

        expect(readRtcRoomAuthority()).toBe(full);
    });

    it.each([
        {
            caseName: 'an older lease pair',
            candidate: (current: GroupSnapshot) =>
                withLeasePairs(current, [
                    [10_000, 110_000],
                    [10_000, 110_000]
                ])
        },
        {
            caseName: 'a crossed lease pair',
            candidate: (current: GroupSnapshot) =>
                withLeasePairs(current, [
                    [30_000, 110_000],
                    [30_000, 110_000]
                ])
        },
        {
            caseName: 'one ineligible session pair',
            candidate: (current: GroupSnapshot) =>
                withLeasePairs(current, [
                    [30_000, 130_000],
                    [10_000, 130_000]
                ])
        },
        {
            caseName: 'a reduced session inventory',
            candidate: (current: GroupSnapshot) =>
                withActiveSessions(
                    current,
                    current.activeSessions.slice(0, 1)
                )
        },
        {
            caseName: 'a reduced inventory with a regressing surviving lease pair',
            candidate: (current: GroupSnapshot) =>
                withActiveSessions(current, [{
                    ...current.activeSessions[1]!,
                    lastHeartbeatAtEpochMs: 10_000,
                    expiresAtEpochMs: 130_000
                }])
        }
    ])('does not revive expired authority from $caseName', ({ candidate }) => {
        const current = createRoomAuthority(120_000, 20_000);
        expect(observeGroupStateSnapshot(current)).toBe('inserted');
        vi.setSystemTime(61_001);
        expect(readRtcRoomAuthority()).toBeUndefined();

        adoptGroupSnapshotsFromHeartbeat([current], [candidate(current)]);

        expect(readRtcRoomAuthority()).toBeUndefined();
    });

    it.each([
        {
            caseName: 'changed non-lease authority',
            candidate: (current: GroupSnapshot): GroupSnapshot => ({
                ...current,
                group: { ...current.group, displayName: 'Conflicting room name' }
            })
        },
        {
            caseName: 'a changed session generation',
            candidate: (current: GroupSnapshot): GroupSnapshot => ({
                ...current,
                activeSessions: current.activeSessions.map((session) => ({
                    ...session,
                    generationId: `${session.generationId}-other`
                }))
            })
        },
        {
            caseName: 'changed snapshot counts',
            candidate: (current: GroupSnapshot): GroupSnapshot => ({
                ...current,
                memberCount: current.memberCount + 1
            })
        },
        {
            caseName: 'a reordered session inventory',
            candidate: (current: GroupSnapshot): GroupSnapshot =>
                withActiveSessions(
                    current,
                    current.activeSessions.toReversed()
                )
        }
    ])('restores no authority from an equal-causal conflict for $caseName after cache expiry', ({ candidate }) => {
        const current = createRoomAuthority(120_000, 20_000);
        expect(observeGroupStateSnapshot(current)).toBe('inserted');
        vi.setSystemTime(61_001);
        expect(readRtcRoomAuthority()).toBeUndefined();

        adoptGroupSnapshotsFromHeartbeat([current], [candidate(current)]);

        expect(readRtcRoomAuthority()).toBeUndefined();
    });

    it('makes a renewal win against cleanup captured before the heartbeat', () => {
        const current = createRoomAuthority(120_000, 20_000);
        const renewed = createRoomAuthority(140_000, 30_000);
        expect(observeGroupStateSnapshot(current)).toBe('inserted');

        adoptGroupSnapshotsFromHeartbeat([current], [renewed]);

        expect(removeGroupStateSnapshotIfUnchanged(current.group, current)).toBe(false);
        expect(readRtcRoomAuthority()).toBe(renewed);
    });

    it('installs a new observation identity for an exact heartbeat payload duplicate', () => {
        const current = createRoomAuthority(120_000, 20_000);
        expect(observeGroupStateSnapshot(current)).toBe('inserted');

        adoptGroupSnapshotsFromHeartbeat([current], [current]);

        const renewed = readRtcRoomAuthority();
        expect(renewed).toEqual(current);
        expect(renewed).not.toBe(current);
        expect(removeGroupStateSnapshotIfUnchanged(current.group, current)).toBe(false);
    });

    it('does not recreate authority when captured cleanup wins before renewal', () => {
        const current = createRoomAuthority(120_000, 20_000);
        const renewed = createRoomAuthority(140_000, 30_000);
        expect(observeGroupStateSnapshot(current)).toBe('inserted');
        expect(removeGroupStateSnapshotIfUnchanged(current.group, current)).toBe(true);

        adoptGroupSnapshotsFromHeartbeat([current], [renewed]);

        expect(readRtcRoomAuthority()).toBeUndefined();
    });

    it('preserves a concurrently accepted newer authority snapshot', () => {
        const current = createRoomAuthority(120_000, 20_000);
        const renewed = createRoomAuthority(140_000, 30_000);
        const newer = withCausalRevision(
            createRoomAuthority(160_000, 40_000),
            2
        );
        expect(observeGroupStateSnapshot(current)).toBe('inserted');
        expect(setGroupStateSnapshot(newer)).toBe(true);

        adoptGroupSnapshotsFromHeartbeat([current], [renewed]);

        expect(readRtcRoomAuthority()).toBe(newer);
    });

    it.each([
        { response: 'at the revision observed before the heartbeat', answeredRevision: 1 },
        { response: 'at a later revision', answeredRevision: 2 }
    ])('keeps the lease a heartbeat response $response renewed when a delta overtook it', ({ answeredRevision }) => {
        const observed = createRoomAuthority(120_000, 20_000);
        const answered = withCausalRevision(
            withLeasePairs(observed, [
                [20_000, 120_000],
                [30_000, 140_000]
            ]),
            answeredRevision
        );
        // The delta carries only its own actor's session, so it still holds the receiver's old lease.
        const overtaking = withCausalRevision(
            withLeasePairs(observed, [
                [31_000, 141_000],
                [20_000, 120_000]
            ]),
            3
        );
        expect(observeGroupStateSnapshot(observed)).toBe('inserted');
        expect(setGroupStateSnapshot(overtaking)).toBe(true);

        adoptGroupSnapshotsFromHeartbeat([observed], [answered]);

        expect(readRtcRoomAuthority()).toEqual(withLeasePairs(overtaking, [
            [31_000, 141_000],
            [30_000, 140_000]
        ]));
    });

    it.each([
        { since: 'left', toHeldSession: () => [] },
        {
            since: 'reconnected',
            toHeldSession: (session: GroupPresenceSession) => [{ ...session, generationId: 'generation-2' }]
        },
        {
            since: 'started to drain',
            toHeldSession: (session: GroupPresenceSession) => [{ ...session, drainingAtEpochMs: 25_000 }]
        }
    ])('changes nothing for a session that $since after an overtaken heartbeat', ({ toHeldSession }) => {
        const observed = createRoomAuthority(120_000, 20_000);
        const answered = createRoomAuthority(140_000, 30_000);
        const [origin, receiver] = observed.activeSessions;
        const newer = withCausalRevision(
            withActiveSessions(observed, [
                ...toHeldSession(origin!),
                { ...receiver!, lastHeartbeatAtEpochMs: 31_000, expiresAtEpochMs: 141_000 }
            ]),
            2
        );
        expect(observeGroupStateSnapshot(observed)).toBe('inserted');
        expect(setGroupStateSnapshot(newer)).toBe(true);

        adoptGroupSnapshotsFromHeartbeat([observed], [answered]);

        expect(readRtcRoomAuthority()).toBe(newer);
    });

    it('keeps a removed member removed when an overtaken heartbeat still lists it and renews another session', () => {
        const observed = createRoomAuthority(120_000, 20_000);
        const answered = createRoomAuthority(140_000, 30_000);
        const removed = withCausalRevision(
            {
                ...withActiveSessions(observed, [observed.activeSessions[1]!]),
                members: observed.members.map((member) =>
                    member.principalId === 'origin'
                        ? { ...member, status: 'removed' as const, left: null, removed: member.updated, banned: null }
                        : member
                )
            },
            2
        );
        expect(observeGroupStateSnapshot(observed)).toBe('inserted');
        expect(setGroupStateSnapshot(removed)).toBe(true);

        adoptGroupSnapshotsFromHeartbeat([observed], [answered]);

        expect(readRtcRoomAuthority()).toEqual(withActiveSessions(removed, [answered.activeSessions[1]!]));
        expect(findGroupStateSnapshotsBySessionIds(['origin'])).toEqual([]);
    });

    it('keeps a session that joined after an overtaken heartbeat and renews the ones the answer names', () => {
        const observed = createRoomAuthority(120_000, 20_000);
        const [origin, receiver] = createRoomAuthority(140_000, 30_000).activeSessions;
        const joined = { ...origin!, sessionId: 'joined', principalId: 'joined' };
        const newer = withCausalRevision(
            withActiveSessions(observed, [...observed.activeSessions, joined]),
            2
        );
        expect(observeGroupStateSnapshot(observed)).toBe('inserted');
        expect(setGroupStateSnapshot(newer)).toBe(true);

        adoptGroupSnapshotsFromHeartbeat([observed], [withActiveSessions(observed, [origin!, receiver!])]);

        expect(readRtcRoomAuthority()).toEqual(withActiveSessions(newer, [origin!, receiver!, joined]));
    });

    it('keeps the held lease when an overtaken heartbeat names a later heartbeat but no later expiry', () => {
        const observed = createRoomAuthority(120_000, 20_000);
        const newer = withCausalRevision(observed, 2);
        expect(observeGroupStateSnapshot(observed)).toBe('inserted');
        expect(setGroupStateSnapshot(newer)).toBe(true);

        adoptGroupSnapshotsFromHeartbeat([observed], [createRoomAuthority(119_000, 30_000)]);

        expect(readRtcRoomAuthority()).toBe(newer);
    });

    it('does not bring back an expired newer room from an overtaken heartbeat', () => {
        const observed = createRoomAuthority(120_000, 20_000);
        expect(observeGroupStateSnapshot(observed)).toBe('inserted');
        expect(setGroupStateSnapshot(withCausalRevision(observed, 2))).toBe(true);
        vi.setSystemTime(Date.now() + BROWSER_STATE_CACHE_TTL_MS + 1);

        adoptGroupSnapshotsFromHeartbeat([observed], [createRoomAuthority(140_000, 30_000)]);

        expect(readRtcRoomAuthority()).toBeUndefined();
    });

    it('reports the leases of an overtaken heartbeat as a renewal, which starts no RTC or room work', async () => {
        const observed = createRoomAuthority(120_000, 20_000);
        expect(observeGroupStateSnapshot(observed)).toBe('inserted');
        expect(setGroupStateSnapshot(withCausalRevision(observed, 2))).toBe(true);
        await waitForGroupStateSnapshotChangesIdle();
        const renewals: boolean[] = [];
        const unsubscribe = onGroupStateSnapshotChange((change) => {
            renewals.push(
                change.previous !== undefined && change.snapshot !== undefined &&
                    isGroupHeartbeatSnapshotRenewal(change.previous, change.snapshot)
            );
        });

        try {
            adoptGroupSnapshotsFromHeartbeat([observed], [createRoomAuthority(140_000, 30_000)]);
            await waitForGroupStateSnapshotChangesIdle();

            expect(renewals).toEqual([true]);
        }
        finally {
            unsubscribe();
        }
    });

    it('expires room authority without a renewed observation while retaining the accepted overlay', () => {
        const current = createRoomAuthority(180_000, 1_000);
        const overlay = createAcceptedOverlay();
        const message = createRoomMessage();
        expect(observeGroupStateSnapshot(current)).toBe('inserted');
        expect(setCurrentAcceptedServerOverlayById(overlayId, overlay)).toBe('initial-set');

        vi.setSystemTime(61_001);
        const readableAuthority = readRtcRoomAuthority();
        const acceptedOverlay = readableAcceptedOverlayCache().read(overlayId);
        const admission = computeRtcRoomSnapshotAdmission({
            message,
            snapshot: readableAuthority,
            overlay: acceptedOverlay,
            selfPeerId: 'receiver',
            fromPeerId: 'origin',
            recipientPeerId: undefined,
            ingressHopVerdict: 'judged',
            layoutChanges: { transitions: [], replacedLayoutOverlapMs: 15_000, planned: null },
            nowMs: Date.now()
        });

        expect(readableAuthority).toBeUndefined();
        expect(acceptedOverlay).toEqual(overlay);
        expect(admission).toEqual({
            kind: 'pending',
            reason: 'Awaiting a room authority observation'
        });
    });

    it('does not renew room authority from a generic duplicate replay', () => {
        const current = createRoomAuthority(180_000, 1_000);
        expect(observeGroupStateSnapshot(current)).toBe('inserted');

        vi.setSystemTime(50_000);
        expect(observeGroupStateSnapshot(current)).toBe('duplicate');
        vi.setSystemTime(70_001);

        expect(readRtcRoomAuthority()).toBeUndefined();
    });

    it('keeps ordinary newer-causal heartbeat adoption on the canonical path', () => {
        const current = createRoomAuthority(120_000, 20_000);
        const advanced = withCausalRevision(
            createRoomAuthority(140_000, 30_000),
            2
        );
        expect(observeGroupStateSnapshot(current)).toBe('inserted');

        adoptGroupSnapshotsFromHeartbeat([current], [advanced]);

        expect(readRtcRoomAuthority()).toBe(advanced);
    });

    it('does not emit an extra change for exact or lease-only causal duplicates', async () => {
        const changes: string[] = [];
        const unsubscribe = onGroupStateSnapshotChange((change) => {
            changes.push(change.kind);
        });
        const current = createRoomAuthority(40_000, 1_000);
        const renewed = createRoomAuthority(120_000, 20_000);

        try {
            expect(observeGroupStateSnapshot(current)).toBe('inserted');
            expect(observeGroupStateSnapshot(current)).toBe('duplicate');
            expect(observeGroupStateSnapshot(renewed)).toBe('duplicate');
            await waitForGroupStateSnapshotChangesIdle();

            expect(changes).toEqual(['created']);
        }
        finally {
            unsubscribe();
        }
    });
});

function createRoomAuthority(
    sessionExpiresAtEpochMs: number,
    lastHeartbeatAtEpochMs: number
): GroupSnapshot {
    const snapshot = createGroupSnapshot({
        ...roomRef,
        sessionIds: ['origin', 'receiver'],
        snapshotVersion: 1
    });
    return {
        ...snapshot,
        group: {
            ...snapshot.group,
            expiresAtEpochMs: 180_000
        },
        activeSessions: snapshot.activeSessions.map((session) => ({
            ...session,
            lastHeartbeatAtEpochMs,
            expiresAtEpochMs: sessionExpiresAtEpochMs
        }))
    };
}

async function runSuccessfulHeartbeat(group: GroupSnapshot): Promise<string[]> {
    const fetchUrls: string[] = [];
    vi.stubGlobal(
        'fetch',
        vi.fn((input: RequestInfo | URL) => {
            const url = String(input);
            fetchUrls.push(url);
            if (url.includes('/clients/receiver/')) {
                return jsonResponse(createHeartbeatClientSnapshot());
            }
            if (url.includes('/groups/room-1/')) {
                return jsonResponse(group);
            }
            return new Response('Unexpected heartbeat request', { status: 500 });
        })
    );

    const heartbeatAtEpochMs = Date.now();
    const firstRenewalMs = BROWSER_STATE_CACHE_TTL_MS - SESSION_HEARTBEAT_RENEWAL_MARGIN_MS;
    vi.setSystemTime(heartbeatAtEpochMs - firstRenewalMs);
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const heartbeat = await initHeartbeat(clientData, {
        creationEpochMs: Date.now,
        expiryEpochMs: Date.now,
        publicationKey: null,
        authSession,
        scope: {
            applicationId: roomRef.applicationId,
            workspaceId: roomRef.workspaceId
        },
        policies: { command: { maxAttempts: 1 } }
    });
    await vi.advanceTimersByTimeAsync(firstRenewalMs);
    expect(
        clientStateSnapshotsRepository.findClientStateSnapshotByPrincipalId(
            clientData.clientId
        )
    ).toBeDefined();
    heartbeat.stop();
    await waitForGroupStateSnapshotChangesIdle();
    return fetchUrls;
}

function createHeartbeatClientSnapshot(): ClientSnapshot {
    const snapshot = createClientSnapshotFixture({
        applicationId: roomRef.applicationId,
        workspaceId: roomRef.workspaceId,
        principalId: clientData.clientId
    });
    return {
        ...snapshot,
        principal: { ...snapshot.principal, snapshotVersion: 2 },
        instances: [createActiveClientInstanceFixture({
            applicationId: roomRef.applicationId,
            workspaceId: roomRef.workspaceId,
            principalId: clientData.clientId,
            clientInstanceId: clientData.clientId
        })],
        activeSessions: [createActiveClientSessionFixture({
            applicationId: roomRef.applicationId,
            workspaceId: roomRef.workspaceId,
            principalId: clientData.clientId,
            clientInstanceId: clientData.clientId,
            sessionId: clientData.sessionId
        })],
        isOnline: true,
        activeSessionCount: 1
    };
}

function jsonResponse(body: ClientSnapshot | GroupSnapshot): Response {
    return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' }
    });
}

function createAcceptedOverlay(): OverlayInfo {
    return {
        sourceGroupStateCausalRevision: {
            groupRevision: 1,
            presenceRevision: 1
        },
        provenance: 'server',
        state: 'active',
        overlayId,
        groupRef: roomRef,
        topology: 'tree',
        name: roomRef.groupId,
        createdByClientId: 'server',
        createdAtEpochMs: 1,
        nextHopSessionIds: ['origin'],
        nextHopsBySessionId: undefined,
        degreeLimit: 2,
        overlayVersion: 1,
        updatedAtEpochMs: 1
    };
}

function withLeasePairs(
    snapshot: GroupSnapshot,
    pairs: readonly (readonly [number, number])[]
): GroupSnapshot {
    return {
        ...snapshot,
        activeSessions: snapshot.activeSessions.map((session, index) => ({
            ...session,
            lastHeartbeatAtEpochMs: pairs[index]?.[0] ?? session.lastHeartbeatAtEpochMs,
            expiresAtEpochMs: pairs[index]?.[1] ?? session.expiresAtEpochMs
        }))
    };
}

function withActiveSessions(
    snapshot: GroupSnapshot,
    activeSessions: GroupSnapshot['activeSessions']
): GroupSnapshot {
    return {
        ...snapshot,
        activeSessions,
        onlineMemberCount: new Set(activeSessions.map((session) => session.principalId)).size
    };
}

function withCausalRevision(
    snapshot: GroupSnapshot,
    revision: number
): GroupSnapshot {
    return {
        ...snapshot,
        causalRevision: {
            groupRevision: revision,
            presenceRevision: revision
        },
        group: {
            ...snapshot.group,
            snapshotVersion: revision,
            presenceVersion: revision
        }
    };
}

function createRoomMessage() {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'origin',
            route: newALEventRoute('room.chat', roomRef.groupId, 'message-1'),
            groupRef: roomRef,
            typeId: 'chat.v1',
            resource: {},
            options: { ttlMs: 240_000 }
        }
    );
}

function readRtcRoomAuthority(): GroupSnapshot | undefined {
    return readableGroupStateSnapshotCache().readAllValues()
        .find((snapshot) => isSameGroupRef(snapshot.group, roomRef));
}
