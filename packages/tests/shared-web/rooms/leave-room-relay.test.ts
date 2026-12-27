import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { leaveRoom, RELAY_DRAIN_PROMOTION_CAP_MS, type LeaveRoomForGoodInput } from '@shared-web/browser/rooms/leave-room.ts';
import type { StateCacheChangeListener } from '@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { computeReplacedLayoutForwardingMs } from '@shared/multicast/room-authority/resolve-rtc-room-routing-edges.ts';

import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import { toDrainingGroupSnapshot } from '../../shared-server/rallar-system/topology/rtc-topology-test-fixtures.ts';
import { createDefaultApiMiddlewareTestDouble, createDefaultTestSession } from '../api-middleware-test-double.ts';
import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';

const ROOM_REF = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const HELD: GroupLayoutIdentity = { groupRevision: 1, presenceRevision: 3, version: 1, state: 'active' };
/** The presence revision of the snapshot the drain answers, the first that shows the session draining. */
const DRAIN_PRESENCE_REVISION = 4;
/** A presence revision past the first that showed the mark, as the room's current snapshot is on a retried leave. */
const LATER_PRESENCE_REVISION = 6;
/** A re-plan made from the presence before the drain, so it still names the relay. */
const PLANNED_BEFORE_DRAIN: GroupLayoutIdentity = { groupRevision: 1, presenceRevision: 3, version: 2, state: 'active' };
const WITHOUT_SELF: GroupLayoutIdentity = { groupRevision: 1, presenceRevision: DRAIN_PRESENCE_REVISION, version: 3, state: 'active' };
const OVERLAP_MS = 4_000;
/** The session relays between two neighbours that are not neighbours of each other. */
const RELAY_LAYOUT = { 'session-1': ['peer-a', 'peer-c'], 'peer-a': ['session-1'], 'peer-c': ['session-1'] };
const LEAF_LAYOUT = { 'session-1': ['peer-a'], 'peer-a': ['session-1', 'peer-c'], 'peer-c': ['peer-a'] };
/** Every member is every other's neighbour, so nobody forwards through the session. */
const MESH_LAYOUT = {
    'session-1': ['peer-a', 'peer-c'],
    'peer-a': ['session-1', 'peer-c'],
    'peer-c': ['session-1', 'peer-a']
};
const FORWARDING_MS = computeReplacedLayoutForwardingMs(OVERLAP_MS);

type LeaveStep = 'drain' | 'disconnect' | 'leave';

interface LeaveRoomHarness {
    readonly steps: LeaveStep[];
    readonly input: LeaveRoomForGoodInput;
    /** Whether the leave cleared the store's current room. */
    readonly clearedCurrent: boolean;
    /** The room snapshot the store holds now names `identity` accepted, and its change listeners hear it. */
    promote(identity: GroupLayoutIdentity): Promise<void>;
    /** The room snapshot the store holds now shows the session draining, at the drain's presence revision. */
    markDraining(): Promise<void>;
}

interface LeaveRoomHarnessInput {
    /** The session's accepted layout: every session's neighbours. */
    readonly layout: Readonly<Record<string, readonly string[]>>;
    /**
     * What the drain answers: the session marked draining; the session unmarked, as the server answers before its
     * presence summary has run, or for a drain it did not mark; the session marked, at a presence revision past the first
     * that showed it; a refusal; or a server failure.
     */
    readonly drain: 'marked' | 'unmarked' | 'marked-later' | 'refused' | 'failed';
    /** The room store already shows the session draining, as on a leave retried after its departure failed. */
    readonly markedBeforeDrain?: boolean;
    /** The accepted layout the drain's answer names; the layout the session holds unless the room has promoted another. */
    readonly answerAccepted?: GroupLayoutIdentity;
    readonly signal?: AbortSignal;
    /** Runs while the drain request is in flight, before it is answered. */
    readonly onDrain?: () => void;
}

describe('a room leave that drains a relay first', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        configureTestCacheRepositories();
        configureApiClient({ apiBaseUrl: '' });
        vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() });
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('drains a relay, waits for the room to promote a layout past it and for the forwarding half, then leaves', async () => {
        const harness = createLeaveRoomHarness({ layout: RELAY_LAYOUT, drain: 'marked' });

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

    it('keeps waiting through a layout planned before the drain and ends on the first one planned after it', async () => {
        const harness = createLeaveRoomHarness({ layout: RELAY_LAYOUT, drain: 'marked' });

        const left = leaveRoom(harness.input);
        await vi.advanceTimersByTimeAsync(0);
        await harness.promote(PLANNED_BEFORE_DRAIN);
        await vi.advanceTimersByTimeAsync(FORWARDING_MS);
        expect(harness.steps).toEqual(['drain']);

        await harness.promote(WITHOUT_SELF);
        await vi.advanceTimersByTimeAsync(FORWARDING_MS);
        await left;
        expect(harness.steps).toEqual(['drain', 'disconnect', 'leave']);
    });

    it('leaves a session with one neighbour at once, without a drain', async () => {
        const harness = createLeaveRoomHarness({ layout: LEAF_LAYOUT, drain: 'marked' });

        await leaveRoom(harness.input);

        expect(harness.steps).toEqual(['disconnect', 'leave']);
    });

    // Ruling 8 of 2026-12-02: a mesh member has two neighbours, but the layout forwards nothing through it.
    it('leaves a full mesh member at once, without a drain', async () => {
        const harness = createLeaveRoomHarness({ layout: MESH_LAYOUT, drain: 'marked' });

        await leaveRoom(harness.input);

        expect(harness.steps).toEqual(['disconnect', 'leave']);
    });

    it('leaves a relay anyway once the promotion has not come within the cap', async () => {
        const harness = createLeaveRoomHarness({ layout: RELAY_LAYOUT, drain: 'marked' });

        const left = leaveRoom(harness.input);
        await vi.advanceTimersByTimeAsync(RELAY_DRAIN_PROMOTION_CAP_MS - 1);
        expect(harness.steps).toEqual(['drain']);

        await vi.advanceTimersByTimeAsync(1);
        await left;
        expect(harness.steps).toEqual(['drain', 'disconnect', 'leave']);
    });

    it('leaves a relay at once when the drain is refused', async () => {
        const harness = createLeaveRoomHarness({ layout: RELAY_LAYOUT, drain: 'refused' });

        await leaveRoom(harness.input);

        expect(harness.steps).toEqual(['drain', 'disconnect', 'leave']);
    });

    // The drain only improves continuity: a leaf's leave would not have failed, so neither does a relay's.
    it('leaves a relay at once when the drain fails', async () => {
        const harness = createLeaveRoomHarness({ layout: RELAY_LAYOUT, drain: 'failed' });

        await leaveRoom(harness.input);

        expect(harness.steps).toEqual(['drain', 'disconnect', 'leave']);
    });

    // The drain's answer is the room's current snapshot, which shows the mark only once the presence summary has run.
    it('takes the drain\'s presence revision from the room snapshot when the answer precedes the presence summary', async () => {
        const harness = createLeaveRoomHarness({ layout: RELAY_LAYOUT, drain: 'unmarked' });

        const left = leaveRoom(harness.input);
        await vi.advanceTimersByTimeAsync(0);
        await harness.markDraining();
        await harness.promote(PLANNED_BEFORE_DRAIN);
        await vi.advanceTimersByTimeAsync(FORWARDING_MS);
        expect(harness.steps).toEqual(['drain']);

        await harness.promote(WITHOUT_SELF);
        await vi.advanceTimersByTimeAsync(FORWARDING_MS);
        await left;
        expect(harness.steps).toEqual(['drain', 'disconnect', 'leave']);
    });

    // A leave retried after its departure failed: the drain's answer is the room's current snapshot, not the first mark.
    it('takes the mark from the room snapshot that already showed it, not from a later drain answer', async () => {
        const harness = createLeaveRoomHarness({ layout: RELAY_LAYOUT, drain: 'marked-later', markedBeforeDrain: true });

        const left = leaveRoom(harness.input);
        await vi.advanceTimersByTimeAsync(0);
        await harness.promote(WITHOUT_SELF);
        await vi.advanceTimersByTimeAsync(FORWARDING_MS);

        expect(harness.steps).toEqual(['drain', 'disconnect', 'leave']);
        await left;
    });

    // The server judged the drain by its accepted row: a promotion the session has not yet accepted made it a leaf there.
    it('leaves a relay at once when the unmarked answer names an accepted layout other than the one it holds', async () => {
        const harness = createLeaveRoomHarness({ layout: RELAY_LAYOUT, drain: 'unmarked', answerAccepted: PLANNED_BEFORE_DRAIN });

        const left = leaveRoom(harness.input);
        await vi.advanceTimersByTimeAsync(0);

        expect(harness.steps).toEqual(['drain', 'disconnect', 'leave']);
        await left;
    });

    it('leaves a relay at the cap when neither the answer nor the room ever shows the mark', async () => {
        const harness = createLeaveRoomHarness({ layout: RELAY_LAYOUT, drain: 'unmarked' });

        const left = leaveRoom(harness.input);
        await vi.advanceTimersByTimeAsync(RELAY_DRAIN_PROMOTION_CAP_MS - 1);
        expect(harness.steps).toEqual(['drain']);

        await vi.advanceTimersByTimeAsync(1);
        await left;
        expect(harness.steps).toEqual(['drain', 'disconnect', 'leave']);
    });

    // An abort ends the drain, not the leave: the departure is still written, then the leave answers with the abort.
    it.each(
        [
            ['the wait for the promotion', async () => undefined],
            ['the forwarding half', async (harness: LeaveRoomHarness) => await harness.promote(WITHOUT_SELF)]
        ] as const
    )('departs at once and rejects with the abort\'s reason when aborted during %s', async (name, reach) => {
        const abort = new AbortController();
        const reason = new Error(`aborted during ${name}`);
        const harness = createLeaveRoomHarness({ layout: RELAY_LAYOUT, drain: 'marked', signal: abort.signal });

        const aborted = expect(leaveRoom(harness.input)).rejects.toBe(reason);
        await vi.advanceTimersByTimeAsync(0);
        await reach(harness);
        abort.abort(reason);

        await aborted;
        expect(harness.steps).toEqual(['drain', 'disconnect', 'leave']);
        expect(harness.clearedCurrent).toBe(true);
    });

    it('departs and rejects with the abort\'s reason when aborted while the drain is in flight', async () => {
        const abort = new AbortController();
        const reason = new Error('aborted while draining');
        const harness = createLeaveRoomHarness({
            layout: RELAY_LAYOUT,
            drain: 'marked',
            signal: abort.signal,
            onDrain: () => abort.abort(reason)
        });

        await expect(leaveRoom(harness.input)).rejects.toBe(reason);

        expect(harness.steps).toEqual(['drain', 'disconnect', 'leave']);
    });
});

function createLeaveRoomHarness(input: LeaveRoomHarnessInput): LeaveRoomHarness {
    const steps: LeaveStep[] = [];
    const listeners = new Set<StateCacheChangeListener>();
    let accepted = HELD;
    let draining = input.markedBeforeDrain ?? false;
    let snapshot = draining ? toDrainAnswer(HELD) : toRoomSnapshot(HELD);
    let clearedCurrent = false;
    const publish = async (): Promise<void> => {
        snapshot = draining ? toDrainAnswer(accepted) : toRoomSnapshot(accepted);
        for (const listener of listeners) {
            await listener({ clients: [], groups: [snapshot] });
        }
    };
    stubLeaveFetch(steps, input);
    const context = createDefaultApiMiddlewareTestDouble({
        middleware: { webRtcOverlayMulticastManager: { replacedLayoutOverlapMs: OVERLAP_MS } }
    });
    const held = toAcceptedOverlay(input.layout);
    return {
        steps,
        get clearedCurrent() {
            return clearedCurrent;
        },
        input: {
            input: { roomRef: ROOM_REF, ...(input.signal === undefined ? {} : { signal: input.signal }) },
            stateStore: {
                findGroupSnapshot: () => snapshot,
                departureRoom: () => ROOM_REF,
                departRoom: () => false,
                isPresenceEnded: () => false,
                clearCurrentRoomIfMatches: () => {
                    clearedCurrent = true;
                },
                onCacheChange: (listener) => {
                    listeners.add(listener);
                    return () => listeners.delete(listener);
                }
            },
            roomLayoutSlots: { readAccepted: () => held },
            connect: async () => context,
            requireSession: createDefaultTestSession,
            resolveOperationOptions: (options) => options,
            resolveOperationScope: (scope) => scope,
            resolveDefaultRoomRef: () => ROOM_REF,
            runAuthAwareOperation: async (operation) => await operation(),
            runRoomLeave: async (leave) => await leave(),
            acceptSnapshots: async () => undefined,
            withdrawPresence: () => undefined,
            departKeptRoom: () => undefined
        },
        promote: async (identity) => {
            accepted = identity;
            await publish();
        },
        markDraining: async () => {
            draining = true;
            await publish();
        }
    };
}

function stubLeaveFetch(steps: LeaveStep[], input: LeaveRoomHarnessInput): void {
    vi.stubGlobal('fetch', (request: RequestInfo | URL) => {
        const url = String(request);
        const step: LeaveStep = url.includes('/drain/') ? 'drain' : url.includes('/disconnect/') ? 'disconnect' : 'leave';
        steps.push(step);
        if (step === 'drain') {
            input.onDrain?.();
        }
        if (step === 'drain' && input.drain === 'refused') {
            return Promise.resolve(new Response(JSON.stringify({ error: 'refused' }), { status: 409 }));
        }
        if (step === 'drain' && input.drain === 'failed') {
            return Promise.resolve(new Response(JSON.stringify({ error: 'unavailable' }), { status: 503 }));
        }
        const answer = step !== 'drain'
            ? toRoomSnapshot(HELD)
            : input.drain === 'unmarked'
            ? toRoomSnapshot(input.answerAccepted ?? HELD)
            : toDrainAnswer(HELD, input.drain === 'marked-later' ? LATER_PRESENCE_REVISION : DRAIN_PRESENCE_REVISION);
        return Promise.resolve(new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } }));
    });
}

/** The room once its presence summary shows the session draining, by default at the drain's presence revision. */
function toDrainAnswer(accepted: GroupLayoutIdentity, presenceRevision = DRAIN_PRESENCE_REVISION): GroupSnapshot {
    const snapshot = toDrainingGroupSnapshot(toRoomSnapshot(accepted), 'session-1', 1);
    return { ...snapshot, causalRevision: { ...snapshot.causalRevision, presenceRevision } };
}

function toRoomSnapshot(accepted: GroupLayoutIdentity): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...ROOM_REF, sessionIds: ['session-1', 'peer-a', 'peer-c'] });
    return { ...snapshot, group: { ...snapshot.group, acceptedLayoutIdentity: accepted } };
}

function toAcceptedOverlay(nextHopsBySessionId: Readonly<Record<string, readonly string[]>>): OverlayInfo {
    return {
        overlayId: toScopedOverlayId(ROOM_REF),
        groupRef: ROOM_REF,
        provenance: 'server',
        state: 'active',
        topology: 'tree',
        name: 'room',
        sourceGroupStateCausalRevision: { groupRevision: HELD.groupRevision, presenceRevision: HELD.presenceRevision },
        nextHopSessionIds: nextHopsBySessionId['session-1'] ?? [],
        degreeLimit: 3,
        overlayVersion: HELD.version,
        createdByClientId: 'server',
        createdAtEpochMs: 1,
        updatedAtEpochMs: 1,
        nextHopsBySessionId
    };
}
