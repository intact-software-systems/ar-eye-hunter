import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { toRtcServedRecipientPeerIds } from '@shared/multicast/dispatch-plan/to-rtc-served-recipient-peer-ids.ts';

/** The origin `a` with first hops `b` and `c`; `b` relays to `d`. */
const RELAY_TREE = { a: ['b', 'c'], b: ['a', 'd'], c: ['a'], d: ['b'] };

/** The same members after a re-plan that hangs `d` below `c`. */
const PROMOTED_TREE = { a: ['b', 'c'], b: ['a'], c: ['a', 'd'], d: ['c'] };

describe('the recipients each first-hop copy of a frozen multicast serves', () => {
    it('reads each first hop and the recipients it relays to over the accepted layout', () => {
        expect(toRtcServedRecipientPeerIds({
            msg: createFrozenMulticast(['b', 'c', 'd']),
            selfPeerId: 'a',
            nextHopPeerIds: ['b', 'c'],
            layouts: { overlayNextHopsBySessionId: RELAY_TREE, replacedOverlayLayouts: [] }
        })).toEqual([['b', 'd'], ['c']]);
    });

    it('reads none for a first hop whose subtree holds no recipient', () => {
        expect(toRtcServedRecipientPeerIds({
            msg: createFrozenMulticast(['d']),
            selfPeerId: 'a',
            nextHopPeerIds: ['b', 'c'],
            layouts: { overlayNextHopsBySessionId: RELAY_TREE, replacedOverlayLayouts: [] }
        })).toEqual([['d'], []]);
    });

    it('reads a recipient below either first hop while the replaced layout is in force: a relay routes over both', () => {
        expect(toRtcServedRecipientPeerIds({
            msg: createFrozenMulticast(['b', 'c', 'd']),
            selfPeerId: 'a',
            nextHopPeerIds: ['b', 'c'],
            layouts: {
                overlayNextHopsBySessionId: PROMOTED_TREE,
                replacedOverlayLayouts: [{ neighborPeerIds: ['b', 'c'], nextHopsBySessionId: RELAY_TREE }]
            }
        })).toEqual([['b', 'd'], ['c', 'd']]);
    });

    it('reads each replaced layout in force on its own: no copy serves a recipient only a mix of their edges leads to', () => {
        // `d` is below `b` over the oldest layout alone, and `e` below `d` over the one after it alone.
        expect(toRtcServedRecipientPeerIds({
            msg: createFrozenMulticast(['d', 'e']),
            selfPeerId: 'a',
            nextHopPeerIds: ['b', 'c'],
            layouts: {
                overlayNextHopsBySessionId: { a: ['b', 'c'], b: ['a'], c: ['a', 'd', 'e'], d: ['c'], e: ['c'] },
                replacedOverlayLayouts: [
                    { neighborPeerIds: ['b', 'c'], nextHopsBySessionId: { a: ['b', 'c'], b: ['a'], c: ['a', 'd'], d: ['c', 'e'], e: ['d'] } },
                    { neighborPeerIds: ['b'], nextHopsBySessionId: { a: ['b'], b: ['a', 'd'], d: ['b'] } }
                ]
            }
        })).toEqual([['d'], ['d', 'e']]);
    });

    it('makes no copy serve a recipient its layout does not place (F1)', () => {
        expect(toRtcServedRecipientPeerIds({
            msg: createFrozenMulticast(['b', 'c', 'x']),
            selfPeerId: 'a',
            nextHopPeerIds: ['b', 'c'],
            layouts: { overlayNextHopsBySessionId: RELAY_TREE, replacedOverlayLayouts: [] }
        })).toEqual([['b'], ['c']]);
    });

    it('makes each copy serve every recipient over a layout without an adjacency', () => {
        expect(toRtcServedRecipientPeerIds({
            msg: createFrozenMulticast(['b', 'c']),
            selfPeerId: 'a',
            nextHopPeerIds: ['b', 'c'],
            layouts: { replacedOverlayLayouts: [] }
        })).toEqual([['b', 'c'], ['b', 'c']]);
    });

    it('states nothing for a multicast with no frozen audience', () => {
        expect(toRtcServedRecipientPeerIds({
            msg: createMulticast(),
            selfPeerId: 'a',
            nextHopPeerIds: ['b'],
            layouts: { overlayNextHopsBySessionId: RELAY_TREE, replacedOverlayLayouts: [] }
        })).toBeUndefined();
    });
});

function createFrozenMulticast(recipientPeerIds: readonly string[]): ALMessage {
    return toALFrozenMulticastMessage(createMulticast(), { recipientPeerIds, snapshotVersion: 1 });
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
