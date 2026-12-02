import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { RELAY_DRAIN_PROMOTION_CAP_MS } from '@shared-web/browser/rooms/drain-room-relay.ts';
import { leaveRoom, type LeaveRoomInput } from '@shared-web/browser/rooms/leave-room.ts';
import type { StateCacheChangeListener } from '@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { CommandCancelledError } from '@shared/cache/Command.ts';
import { computeReplacedLayoutForwardingMs } from '@shared/multicast/room-authority/resolve-rtc-room-routing-edges.ts';

import { toDrainingGroupSnapshot } from '../../shared-server/rallar-system/topology/rtc-topology-test-fixtures.ts';
import { createDefaultApiMiddlewareTestDouble, createDefaultTestSession } from '../api-middleware-test-double.ts';
import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';

const ROOM_REF = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const HELD: GroupLayoutIdentity = { groupRevision: 1, presenceRevision: 3, version: 1, state: 'active' };
const WITHOUT_SELF: GroupLayoutIdentity = { groupRevision: 1, presenceRevision: 4, version: 2, state: 'active' };
const OVERLAP_MS = 4_000;
const FORWARDING_MS = computeReplacedLayoutForwardingMs(OVERLAP_MS);

type LeaveStep = 'drain' | 'disconnect' | 'leave';

interface LeaveRoomHarness {
    readonly steps: LeaveStep[];
    readonly input: LeaveRoomInput;
    /** The room snapshot the store holds now names `identity` accepted, and its change listeners hear it. */
    promote(identity: GroupLayoutIdentity): Promise<void>;
}

interface LeaveRoomHarnessInput {
    /** The neighbours the session's accepted layout gives it. */
    readonly neighbourPeerIds: readonly string[];
    /** What the drain answers: the session marked draining, a no-op that leaves it unmarked, or a refusal. */
    readonly drain: 'marked' | 'no-op' | 'refused';
    readonly signal?: AbortSignal;
}

describe('a room leave that drains a relay first', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        configureApiClient({ apiBaseUrl: '' });
        vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() });
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('drains a relay, waits for the room to promote a layout past it and for the forwarding half, then leaves', async () => {
        const harness = createLeaveRoomHarness({ neighbourPeerIds: ['peer-a', 'peer-c'], drain: 'marked' });

        const left = leaveRoom(harness.input);
        await vi.advanceTimersByTimeAsync(0);
        expect(harness.steps).toEqual(['drain']);

        await harness.promote(WITHOUT_SELF);
        await vi.advanceTimersByTimeAsync(FORWARDING_MS - 1);
        expect(harness.steps).toEqual(['drain']);

        await vi.advanceTimersByTimeAsync(1);
        await left;
        expect(harness.steps).toEqual(['drain', 'disconnect', 'leave']);
    });

    it('leaves a session with one neighbour at once, without a drain', async () => {
        const harness = createLeaveRoomHarness({ neighbourPeerIds: ['peer-a'], drain: 'marked' });

        await leaveRoom(harness.input);

        expect(harness.steps).toEqual(['disconnect', 'leave']);
    });

    it('leaves a relay anyway once the promotion has not come within the cap', async () => {
        const harness = createLeaveRoomHarness({ neighbourPeerIds: ['peer-a', 'peer-c'], drain: 'marked' });

        const left = leaveRoom(harness.input);
        await vi.advanceTimersByTimeAsync(RELAY_DRAIN_PROMOTION_CAP_MS - 1);
        expect(harness.steps).toEqual(['drain']);

        await vi.advanceTimersByTimeAsync(1);
        await left;
        expect(harness.steps).toEqual(['drain', 'disconnect', 'leave']);
    });

    it.each(['no-op', 'refused'] as const)('leaves a relay at once when the drain is answered as a %s', async (drain) => {
        const harness = createLeaveRoomHarness({ neighbourPeerIds: ['peer-a', 'peer-c'], drain });

        await leaveRoom(harness.input);

        expect(harness.steps).toEqual(['drain', 'disconnect', 'leave']);
    });

    // The departure runs under the same operation, so the abort answers it as it answers an aborted leave of a leaf.
    it('ends a relay\'s wait at once when the operation is aborted', async () => {
        const abort = new AbortController();
        const harness = createLeaveRoomHarness({ neighbourPeerIds: ['peer-a', 'peer-c'], drain: 'marked', signal: abort.signal });

        const left = leaveRoom(harness.input);
        const settled = left.catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(0);
        abort.abort();

        expect(await settled).toBeInstanceOf(CommandCancelledError);
        expect(harness.steps).toEqual(['drain']);
    });
});

function createLeaveRoomHarness(input: LeaveRoomHarnessInput): LeaveRoomHarness {
    const steps: LeaveStep[] = [];
    const listeners = new Set<StateCacheChangeListener>();
    let snapshot = toRoomSnapshot(HELD);
    stubLeaveFetch(steps, input.drain);
    const context = createDefaultApiMiddlewareTestDouble({
        middleware: { webRtcOverlayMulticastManager: { replacedLayoutOverlapMs: OVERLAP_MS } }
    });
    const accepted = toAcceptedOverlay(input.neighbourPeerIds);
    return {
        steps,
        input: {
            input: { roomRef: ROOM_REF, ...(input.signal === undefined ? {} : { signal: input.signal }) },
            stateStore: {
                findGroupSnapshot: () => snapshot,
                resolveCurrentRoomRef: () => ROOM_REF,
                clearCurrentRoomIfMatches: () => undefined,
                onCacheChange: (listener) => {
                    listeners.add(listener);
                    return () => listeners.delete(listener);
                }
            },
            roomLayoutSlots: { readAccepted: () => accepted },
            connect: async () => context,
            requireSession: createDefaultTestSession,
            resolveOperationOptions: (options) => options,
            resolveOperationScope: (scope) => scope,
            resolveDefaultRoomRef: () => ROOM_REF,
            runAuthAwareOperation: async (operation) => await operation(),
            acceptSnapshots: async () => undefined
        },
        promote: async (identity) => {
            snapshot = toRoomSnapshot(identity);
            for (const listener of listeners) {
                await listener({ clients: [], groups: [snapshot] });
            }
        }
    };
}

function stubLeaveFetch(steps: LeaveStep[], drain: LeaveRoomHarnessInput['drain']): void {
    vi.stubGlobal('fetch', (request: RequestInfo | URL) => {
        const url = String(request);
        const step: LeaveStep = url.includes('/drain/') ? 'drain' : url.includes('/disconnect/') ? 'disconnect' : 'leave';
        steps.push(step);
        if (step === 'drain' && drain === 'refused') {
            return Promise.resolve(new Response(JSON.stringify({ error: 'refused' }), { status: 409 }));
        }
        const answer = step === 'drain' && drain === 'marked'
            ? toDrainingGroupSnapshot(toRoomSnapshot(HELD), 'session-1', 1)
            : toRoomSnapshot(HELD);
        return Promise.resolve(new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } }));
    });
}

function toRoomSnapshot(accepted: GroupLayoutIdentity): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...ROOM_REF, sessionIds: ['session-1', 'peer-a', 'peer-c'] });
    return { ...snapshot, group: { ...snapshot.group, acceptedLayoutIdentity: accepted } };
}

function toAcceptedOverlay(nextHopSessionIds: readonly string[]): OverlayInfo {
    return {
        overlayId: toScopedOverlayId(ROOM_REF),
        groupRef: ROOM_REF,
        provenance: 'server',
        state: 'active',
        topology: 'tree',
        name: 'room',
        sourceGroupStateCausalRevision: { groupRevision: HELD.groupRevision, presenceRevision: HELD.presenceRevision },
        nextHopSessionIds,
        degreeLimit: 3,
        overlayVersion: HELD.version,
        createdByClientId: 'server',
        createdAtEpochMs: 1,
        updatedAtEpochMs: 1,
        nextHopsBySessionId: undefined
    };
}
