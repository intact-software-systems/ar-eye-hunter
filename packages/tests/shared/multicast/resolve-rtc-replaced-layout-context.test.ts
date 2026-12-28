import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDurabilityAlgo, ALQosInputProvider } from '@shared/al-contracts/al-policy.ts';
import {
    computeRtcOutboundCarrierAvailability,
    type RtcCarrierGapAdmission
} from '@shared/multicast/compute-rtc-outbound-carrier-availability.ts';
import type { RtcOutboundObservation } from '@shared/multicast/read-rtc-outbound-observation.ts';
import { resolveRtcReplacedLayoutContext } from '@shared/multicast/room-authority/resolve-rtc-replaced-layout-context.ts';
import type { OverlayLayoutTransition } from '@shared/repository/overlay-layout-transition.ts';

import { createOriginOverlay, createOriginSnapshot, ORIGIN_ROOM } from './rtc-origin-overlay-fixture.ts';

const REPLACED_AT_MS = 1_000_000;
const OVERLAP_MS = 15_000;

const replaced = { ...createOriginOverlay(['b', 'c']), overlayVersion: 2 };
const newest = toTransition(replaced, 3);
const older = toTransition(createOriginOverlay(['d']), 2);

describe('resolveRtcReplacedLayoutContext', () => {
    it('gives the observed room, the layout replaced last, and the ones replaced before it as its history', () => {
        const observation = createObservation();

        expect(resolveRtcReplacedLayoutContext(observation)).toEqual({
            overlayId: 'room',
            room: observation.room,
            overlay: replaced,
            layoutChanges: { transitions: [older], replacedLayoutOverlapMs: OVERLAP_MS, planned: null },
            nowMs: REPLACED_AT_MS
        });
    });

    it('holds for the forwarding half of the overlap only', () => {
        expect(resolveRtcReplacedLayoutContext(createObservation({ nowMs: REPLACED_AT_MS + 7_499 }))).toBeDefined();
        expect(resolveRtcReplacedLayoutContext(createObservation({ nowMs: REPLACED_AT_MS + 7_500 }))).toBeUndefined();
        expect(resolveRtcReplacedLayoutContext(createObservation({ nowMs: REPLACED_AT_MS - 1 }))).toBeUndefined();
    });

    it.each<readonly [string, Partial<RtcOutboundObservation>]>([
        ['the slot holds a layout', { overlay: replaced }],
        ['no room is observed', { room: undefined }],
        ['nothing was replaced', { layoutChanges: toLayoutChanges([]) }],
        ['the room names another layout than the replacer', { layoutChanges: toLayoutChanges([toTransition(replaced, 4)]) }],
        ['the replaced layout is another room\'s', {
            layoutChanges: toLayoutChanges([toTransition({ ...replaced, groupRef: { ...ORIGIN_ROOM, groupId: 'other' } }, 3)])
        }]
    ])('gives none when %s', (_case, change) => {
        expect(resolveRtcReplacedLayoutContext(createObservation(change))).toBeUndefined();
    });
});

describe('computeRtcOutboundCarrierAvailability over the layout just replaced', () => {
    it('makes the own fanout of a leg that holds available over it', () => {
        expect(availabilityOf(createFanout('a'))).toMatchObject({
            kind: 'available',
            admission: { kind: 'authorized', forwardingPeerIds: ['b', 'c'] },
            context: { overlay: { overlayVersion: 2 } }
        });
    });

    it.each<readonly [string, ALMessage, RtcCarrierGapAdmission]>([
        ['a leg with a fallback carrier', createFanout('a'), 'hand-over'],
        ['another session\'s copy', createFanout('b'), 'hold'],
        ['a peer-addressed send', createUnicast(), 'hold'],
        ['an own send kept in the outbox', createFanout('a', 'local-outbox'), 'hold'],
        ['an own send checkpointed to storage', createFanout('a', 'local-checkpoint'), 'hold']
    ])('keeps %s in the carrier gap', (_case, message, carrierGap) => {
        expect(availabilityOf(message, carrierGap)).toMatchObject({
            kind: 'unavailable',
            reason: 'RTC room has no cached overlay that is its exact accepted layout'
        });
    });

    it('keeps an own send that only the session\'s defaults make durable in the carrier gap', () => {
        const durableDefaults: ALQosInputProvider = {
            defaultsForMessage: () => ({ durability: { algo: 'local-outbox', opts: {} } })
        };

        expect(availabilityOf(createFanout('a'), 'hold', createObservation(), durableDefaults).kind).toBe('unavailable');
    });

    it('keeps the own send in the carrier gap while no authorized neighbour of the replaced layout is connected', () => {
        expect(availabilityOf(createFanout('a'), 'hold', createObservation({ connectedPeerIds: ['d'] })).kind).toBe('unavailable');
    });
});

function availabilityOf(
    message: ALMessage,
    carrierGap: RtcCarrierGapAdmission = 'hold',
    observation: RtcOutboundObservation = createObservation(),
    qosProvider: ALQosInputProvider = {}
) {
    return computeRtcOutboundCarrierAvailability({
        message,
        observation,
        selfPeerId: 'a',
        selfPrincipalId: 'a',
        carrierGap,
        qosProvider
    });
}

/** The page `a` whose room names layout 3 accepted, which has not arrived; it replaced layout 2, and 1 before that. */
function createObservation(change: Partial<RtcOutboundObservation> = {}): RtcOutboundObservation {
    const snapshot = createOriginSnapshot(['a', 'b', 'c', 'd'], 4);
    return {
        overlayId: 'room',
        room: {
            ...snapshot,
            group: {
                ...snapshot.group,
                acceptedLayoutIdentity: { groupRevision: 1, presenceRevision: 1, version: 3, state: 'active' }
            }
        },
        overlay: undefined,
        layoutChanges: toLayoutChanges([newest, older]),
        connectedPeerIds: ['b', 'c'],
        nowMs: REPLACED_AT_MS,
        ...change
    };
}

function toLayoutChanges(transitions: readonly OverlayLayoutTransition[]): RtcOutboundObservation['layoutChanges'] {
    return { transitions, replacedLayoutOverlapMs: OVERLAP_MS, planned: null };
}

function toTransition(layout: OverlayLayoutTransition['replaced'], replacedByVersion: number): OverlayLayoutTransition {
    return {
        replaced: layout,
        replacedBy: { groupRevision: 1, presenceRevision: 1, version: replacedByVersion, state: 'active' },
        replacedAtEpochMs: REPLACED_AT_MS
    };
}

function createFanout(senderId: string, durability?: ALDurabilityAlgo): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: REPLACED_AT_MS,
        senderId,
        route: { topicId: 'position', resourceId: 'fanout', contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'position.frame.v1',
        resource: {},
        options: durability && { qos: { durability: { algo: durability } } }
    });
}

function createUnicast(): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: REPLACED_AT_MS,
        senderId: 'a',
        route: { topicId: 'chat', resourceId: 'peer', contextId: 'room' },
        toPeerId: 'b',
        typeId: 'chat.message.v1',
        resource: {},
        options: { groupRef: ORIGIN_ROOM }
    });
}
