import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { toRtcCarriedHopPeerIds } from '@shared/multicast/dispatch-plan/to-rtc-carried-hop-peer-ids.ts';
import type { RtcLayoutsInForce } from '@shared/multicast/dispatch-plan/to-rtc-served-recipient-peer-ids.ts';

import type { SessionNextHops } from '../rtc-layout-mesh-fixture.ts';

/** The replaced layout: `y` and the relay `r` leaves of the origin `a`. */
const Y_AND_R_LEAVES: SessionNextHops = { a: ['y', 'r'], y: ['a'], r: ['a'] };

describe('the unsent hops a first-hop copy of a frozen multicast carries on toward a frozen recipient', () => {
    it('reads none over one tree layout, which links every hop of the dispatch to this peer', () => {
        expect(readCarriedHopPeerIds({
            recipientPeerIds: ['y', 'r', 'c'],
            unsentHopPeerIds: ['y'],
            layouts: { overlayNextHopsBySessionId: { a: ['y', 'r'], y: ['a'], r: ['a', 'c'], c: ['r'] } }
        })).toEqual([]);
    });

    it('reads a frozen recipient the replaced layout links to this peer and the accepted one places below the relay', () => {
        expect(readCarriedHopPeerIds({
            recipientPeerIds: ['r', 'c'],
            unsentHopPeerIds: ['c'],
            layouts: toOverlap({ a: ['r'], r: ['a', 'c'], c: ['r'] }, { a: ['c', 'r'], c: ['a'], r: ['a'] })
        })).toEqual(['c']);
    });

    it('reads none for a neighbour a mesh layout links to this peer, though the relay\'s branch reaches it over a cycle', () => {
        expect(readCarriedHopPeerIds({
            recipientPeerIds: ['r', 'x', 'c'],
            unsentHopPeerIds: ['x'],
            layouts: { overlayNextHopsBySessionId: { a: ['r', 'x'], r: ['a', 'x'], x: ['a', 'r', 'c'], c: ['x'] } }
        })).toEqual([]);
    });

    it('reads a hop outside the frozen audience that the relay carries on toward the frozen recipient below it', () => {
        expect(readCarriedHopPeerIds({
            recipientPeerIds: ['r', 'c'],
            unsentHopPeerIds: ['y'],
            layouts: toOverlap({ a: ['r'], r: ['a', 'y'], y: ['r', 'c'], c: ['y'] }, Y_AND_R_LEAVES)
        })).toEqual(['y']);
    });

    it('reads none for a hop outside the frozen audience below the relay when no frozen recipient sits below it', () => {
        expect(readCarriedHopPeerIds({
            recipientPeerIds: ['r', 'c'],
            unsentHopPeerIds: ['y'],
            layouts: toOverlap({ a: ['r'], r: ['a', 'y', 'c'], y: ['r'], c: ['r'] }, Y_AND_R_LEAVES)
        })).toEqual([]);
    });

    it('reads both of two hops outside the frozen audience that each lead the relay on to the one frozen recipient below them', () => {
        expect(readCarriedHopPeerIds({
            recipientPeerIds: ['r', 'c'],
            unsentHopPeerIds: ['h1', 'h2'],
            layouts: toOverlap(
                { a: ['r'], r: ['a', 'h1', 'h2'], h1: ['r', 'c'], h2: ['r', 'c'], c: ['h1', 'h2'] },
                { a: ['h1', 'h2', 'r'], h1: ['a'], h2: ['a'], r: ['a'] }
            )
        })).toEqual(['h1', 'h2']);
    });

    it('proves nothing while a layout in force has no adjacency', () => {
        expect(readCarriedHopPeerIds({
            recipientPeerIds: ['r', 'c'],
            unsentHopPeerIds: ['c'],
            layouts: {
                overlayNextHopsBySessionId: { a: ['r'], r: ['a', 'c'], c: ['r'] },
                previousOverlayLayout: { neighborPeerIds: ['c', 'r'], nextHopsBySessionId: undefined }
            }
        })).toBeUndefined();
    });

    it('proves nothing for a multicast with no frozen audience', () => {
        expect(toRtcCarriedHopPeerIds({
            msg: createMulticast(),
            selfPeerId: 'a',
            nextHopPeerId: 'r',
            unsentHopPeerIds: ['c'],
            layouts: toOverlap({ a: ['r'], r: ['a', 'c'], c: ['r'] }, { a: ['c', 'r'], c: ['a'], r: ['a'] })
        })).toBeUndefined();
    });
});

interface CarriedHopsCase {
    readonly recipientPeerIds: readonly string[];
    readonly unsentHopPeerIds: readonly string[];
    readonly layouts: RtcLayoutsInForce;
}

/** The hops the origin `a`'s copy to the relay `r` carries, sorted; undefined when nothing proves them. */
function readCarriedHopPeerIds(input: CarriedHopsCase): readonly string[] | undefined {
    const carried = toRtcCarriedHopPeerIds({
        msg: toALFrozenMulticastMessage(createMulticast(), { recipientPeerIds: input.recipientPeerIds, snapshotVersion: 1 }),
        selfPeerId: 'a',
        nextHopPeerId: 'r',
        unsentHopPeerIds: input.unsentHopPeerIds,
        layouts: input.layouts
    });
    return carried && [...carried].sort();
}

function toOverlap(accepted: SessionNextHops, replaced: SessionNextHops): RtcLayoutsInForce {
    return {
        overlayNextHopsBySessionId: accepted,
        previousOverlayLayout: { neighborPeerIds: replaced.a!, nextHopsBySessionId: replaced }
    };
}

function createMulticast(): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: 'pose', contextId: 'room' },
        groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
        typeId: 'position.frame.v1',
        resource: {}
    });
}
