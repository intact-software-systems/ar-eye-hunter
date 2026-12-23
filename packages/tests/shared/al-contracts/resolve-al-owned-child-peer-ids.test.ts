import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import {
    resolveALOwnedChildPeerIds,
    resolveALUpstreamPeerId,
    toALOverlayAdjacency
} from '@shared/al-contracts/resolve-al-owned-child-peer-ids.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };

/** `r` is the root; `a`, `b` and `c` each lead to one leaf. */
const TREE: Readonly<Record<string, readonly string[]>> = {
    r: ['a', 'b', 'c'],
    a: ['r', 'a1'],
    a1: ['a'],
    b: ['r', 'b1'],
    b1: ['b'],
    c: ['r', 'c1'],
    c1: ['c']
};

describe('the children a peer owns for a multicast frozen to its recipients', () => {
    it('keeps only the child whose subtree holds a recipient', () => {
        expect(resolveRelayChildren(['b1'])).toEqual(['b']);
    });

    it('keeps none when this peer is the only recipient, since nothing below it is one', () => {
        expect(resolveRelayChildren(['r'])).toEqual([]);
    });

    it('keeps none for an audience frozen to nobody, with or without an accepted layout', () => {
        expect(resolveRelayChildren([])).toEqual([]);
        expect(resolveALOwnedChildPeerIds(createFrozenMulticast([]), {
            nowMs: 0,
            selfPeerId: 'r',
            overlayNeighborPeerIds: TREE.r
        })).toEqual([]);
    });

    it('keeps every child when it is no recipient and its layout puts every recipient behind its sender', () => {
        expect(resolveRelayChildren(['a1'])).toEqual(['b', 'c']);
    });

    it('keeps only the child toward a recipient the layout places when it does not place another (F1)', () => {
        expect(resolveRelayChildren(['b1', 'unplaced'])).toEqual(['b']);
    });

    it('keeps a direct child that is a recipient, and no other, when its layout does not place another (F1)', () => {
        expect(resolveRelayChildren(['b', 'unplaced'])).toEqual(['b']);
    });

    it('keeps none when its layout places none of the recipients (F1)', () => {
        expect(resolveRelayChildren(['unplaced'])).toEqual([]);
    });

    // A row with no edges places its session nowhere: no subtree holds it, so it opens no disagreement fallback.
    it('keeps none at the origin for a recipient whose row in its layout has no edges (F1)', () => {
        const edgeless = { a: ['b', 'c'], b: ['a'], c: ['a'], d: [] };

        expect(resolveALOwnedChildPeerIds(createFrozenMulticast(['d']), {
            nowMs: 0,
            selfPeerId: 'a',
            overlayNeighborPeerIds: edgeless.a,
            overlayNextHopsBySessionId: edgeless
        })).toEqual([]);
    });

    it('keeps every child when a recipient the layout places sits behind its sender, though it does not place another', () => {
        expect(resolveRelayChildren(['a1', 'unplaced'])).toEqual(['b', 'c']);
    });

    it('keeps every child for a recipient a layout without an adjacency cannot place', () => {
        expect(resolveALOwnedChildPeerIds(createFrozenMulticast(['unplaced']), {
            nowMs: 0,
            selfPeerId: 'r',
            fromPeerId: 'a',
            overlayNeighborPeerIds: TREE.r
        })).toEqual(['b', 'c']);
    });

    it('keeps every child when its room lags the path child, and the relay below it then keeps every child too', () => {
        const message = createFrozenMulticast(['b1']);

        const lagging = resolveALOwnedChildPeerIds(message, {
            nowMs: 0,
            selfPeerId: 'r',
            fromPeerId: 'a',
            groupMemberPeerIds: ['r', 'a', 'c', 'c1', 'b1'],
            overlayNeighborPeerIds: TREE.r,
            overlayNextHopsBySessionId: TREE
        });
        const below = resolveALOwnedChildPeerIds(message, {
            nowMs: 0,
            selfPeerId: 'c',
            fromPeerId: 'r',
            overlayNeighborPeerIds: TREE.c,
            overlayNextHopsBySessionId: TREE
        });

        expect(lagging).toEqual(['c']);
        expect(below).toEqual(['c1']);
    });

    it('keeps every child without an accepted layout', () => {
        expect(resolveALOwnedChildPeerIds(createFrozenMulticast(['b1']), {
            nowMs: 0,
            selfPeerId: 'r',
            fromPeerId: 'a',
            overlayNeighborPeerIds: TREE.r
        })).toEqual(['b', 'c']);
    });

    it('ends its walk over a cyclic layout and keeps the child that reaches a recipient only through a sibling', () => {
        const cyclic = { r: ['a', 'b'], a: ['r', 'b'], b: ['r', 'a', 'x'], x: ['b'] };

        expect(resolveALOwnedChildPeerIds(createFrozenMulticast(['x']), {
            nowMs: 0,
            selfPeerId: 'r',
            overlayNeighborPeerIds: cyclic.r,
            overlayNextHopsBySessionId: cyclic
        })).toEqual(['a', 'b']);
    });
});

describe('the children a peer owns while a replaced layout is in force', () => {
    /** The layout `TREE` replaced: `r` led to `a1` and `b1`, and `c` hung below `a1` through `c1`. */
    const REPLACED_TREE: Readonly<Record<string, readonly string[]>> = {
        r: ['a1', 'b1'],
        a1: ['r', 'c1'],
        c1: ['a1', 'c'],
        c: ['c1'],
        b1: ['r', 'b', 'a'],
        b: ['b1'],
        a: ['b1']
    };

    it('owns the replaced layout\'s children beside the accepted layout\'s', () => {
        const message = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'origin',
            route: { topicId: 'chat', resourceId: 'shot', contextId: 'room' },
            groupRef: ROOM,
            typeId: 'chat.v1',
            resource: {}
        });

        expect(resolveALOwnedChildPeerIds(message, {
            nowMs: 0,
            selfPeerId: 'r',
            fromPeerId: 'a',
            overlayNeighborPeerIds: TREE.r,
            overlayNextHopsBySessionId: TREE,
            replacedOverlayLayouts: [{ neighborPeerIds: REPLACED_TREE.r!, nextHopsBySessionId: REPLACED_TREE }]
        })).toEqual(['b', 'c', 'a1', 'b1']);
        // `b` is a neighbour in both layouts and is owned once, so one dispatch sends it one copy.
        expect(resolveALOwnedChildPeerIds(message, {
            nowMs: 0,
            selfPeerId: 'r',
            overlayNeighborPeerIds: ['b'],
            replacedOverlayLayouts: [{ neighborPeerIds: ['b', 'x'], nextHopsBySessionId: undefined }]
        })).toEqual(['b', 'x']);
    });

    it('prunes a frozen multicast toward its recipients over each layout\'s own adjacency', () => {
        // Over the accepted tree only `c` leads to `c`; over the replaced tree only `a1` does. Pruning the replaced
        // layout's children over the accepted adjacency would find no path and keep both `a1` and `b1`.
        expect(resolveALOwnedChildPeerIds(createFrozenMulticast(['c']), {
            nowMs: 0,
            selfPeerId: 'r',
            overlayNeighborPeerIds: TREE.r,
            overlayNextHopsBySessionId: TREE,
            replacedOverlayLayouts: [{ neighborPeerIds: REPLACED_TREE.r!, nextHopsBySessionId: REPLACED_TREE }]
        })).toEqual(['c', 'a1']);
    });

    describe('when the path child toward the recipient is already visited', () => {
        /** `a` sent `c` a copy over the accepted edge and `b` one over the replaced edge; `e`, `f` hold no recipient. */
        const ACCEPTED = { a: ['c'], b: ['c', 'e'], c: ['a', 'b'], e: ['b', 'f'], f: ['e'] };
        const REPLACED = { a: ['b'], b: ['a', 'c', 'e'], c: ['b'], e: ['b', 'f'], f: ['e'] };
        const COPY_TO_B = { ...createFrozenMulticast(['c']), diagnostics: { visitedPeerIds: ['a', 'c', 'b'] } };

        it('owns nothing over either layout while the replaced one is in force', () => {
            expect(resolveALOwnedChildPeerIds(COPY_TO_B, {
                nowMs: 0,
                selfPeerId: 'b',
                fromPeerId: 'a',
                overlayNeighborPeerIds: ACCEPTED.b,
                overlayNextHopsBySessionId: ACCEPTED,
                replacedOverlayLayouts: [{ neighborPeerIds: REPLACED.b, nextHopsBySessionId: REPLACED }]
            })).toEqual([]);
        });

        // F1: a recipient no layout in force places has no path child, and holds no fallback open by itself.
        it('owns nothing over either layout beside a recipient neither layout places', () => {
            const copy = { ...createFrozenMulticast(['c', 'unplaced']), diagnostics: { visitedPeerIds: ['a', 'c', 'b'] } };

            expect(resolveALOwnedChildPeerIds(copy, {
                nowMs: 0,
                selfPeerId: 'b',
                fromPeerId: 'a',
                overlayNeighborPeerIds: ACCEPTED.b,
                overlayNextHopsBySessionId: ACCEPTED,
                replacedOverlayLayouts: [{ neighborPeerIds: REPLACED.b, nextHopsBySessionId: REPLACED }]
            })).toEqual([]);
        });

        // `x` is placed by the replaced layout alone, behind the sender: it needs a path child, finds none, and so
        // keeps the fallback that floods every ownable neighbour; only a recipient no layout in force places is waived.
        it('keeps every ownable neighbour for a recipient only the replaced layout places, behind its sender', () => {
            const replaced = { ...REPLACED, a: ['b', 'x'], x: ['a'] };
            const copy = { ...createFrozenMulticast(['c', 'x']), diagnostics: { visitedPeerIds: ['a', 'c', 'b'] } };

            expect(resolveALOwnedChildPeerIds(copy, {
                nowMs: 0,
                selfPeerId: 'b',
                fromPeerId: 'a',
                overlayNeighborPeerIds: ACCEPTED.b,
                overlayNextHopsBySessionId: ACCEPTED,
                replacedOverlayLayouts: [{ neighborPeerIds: replaced.b, nextHopsBySessionId: replaced }]
            })).toEqual(['e']);
        });

        // `d` has a row in the accepted layout but no edges, so neither layout places it and its waiver holds (F1).
        it('owns nothing over either layout beside a recipient whose accepted row has no edges', () => {
            const accepted = { ...ACCEPTED, d: [] };
            const copy = { ...createFrozenMulticast(['c', 'd']), diagnostics: { visitedPeerIds: ['a', 'c', 'b'] } };

            expect(resolveALOwnedChildPeerIds(copy, {
                nowMs: 0,
                selfPeerId: 'b',
                fromPeerId: 'a',
                overlayNeighborPeerIds: accepted.b,
                overlayNextHopsBySessionId: accepted,
                replacedOverlayLayouts: [{ neighborPeerIds: REPLACED.b, nextHopsBySessionId: REPLACED }]
            })).toEqual([]);
        });

        it('owns nothing when one layout has the recipient visited and the other puts it behind the sender', () => {
            // The promotion kept `a-b` and moved `c` from under `b` to under `a`.
            const accepted = { a: ['b', 'c'], b: ['a', 'e'], c: ['a'], e: ['b', 'f'], f: ['e'] };

            expect(resolveALOwnedChildPeerIds(COPY_TO_B, {
                nowMs: 0,
                selfPeerId: 'b',
                fromPeerId: 'a',
                overlayNeighborPeerIds: accepted.b,
                overlayNextHopsBySessionId: accepted,
                replacedOverlayLayouts: [{ neighborPeerIds: REPLACED.b, nextHopsBySessionId: REPLACED }]
            })).toEqual([]);
        });

        it('keeps every neighbour with one layout in force, as before the overlap', () => {
            expect(resolveALOwnedChildPeerIds(COPY_TO_B, {
                nowMs: 0,
                selfPeerId: 'b',
                fromPeerId: 'a',
                overlayNeighborPeerIds: ACCEPTED.b,
                overlayNextHopsBySessionId: ACCEPTED
            })).toEqual(['e']);
        });

        it('keeps a neighbour that reaches the recipient only over the other layout\'s edges', () => {
            // `b` failed and is named visited; `d` is a neighbour over the replaced layout only, and reaches `c`
            // through `g` over the accepted one.
            const accepted = { a: ['b'], b: ['a', 'g'], c: ['g'], d: ['g'], g: ['b', 'c', 'd'] };
            const replaced = { a: ['b', 'd'], b: ['a', 'c'], c: ['b'], d: ['a', 'g'], g: ['d'] };

            expect(resolveALOwnedChildPeerIds({ ...createFrozenMulticast(['c']), diagnostics: { visitedPeerIds: ['b'] } }, {
                nowMs: 0,
                selfPeerId: 'a',
                overlayNeighborPeerIds: accepted.a,
                overlayNextHopsBySessionId: accepted,
                replacedOverlayLayouts: [{ neighborPeerIds: replaced.a, nextHopsBySessionId: replaced }]
            })).toEqual(['d']);
        });

        it('keeps every neighbour while the replaced one is in force when the recipient is behind its sender', () => {
            expect(resolveALOwnedChildPeerIds(createFrozenMulticast(['a1']), {
                nowMs: 0,
                selfPeerId: 'r',
                fromPeerId: 'a',
                overlayNeighborPeerIds: TREE.r,
                overlayNextHopsBySessionId: TREE,
                replacedOverlayLayouts: [{ neighborPeerIds: ['b'], nextHopsBySessionId: TREE }]
            })).toEqual(['b', 'c']);
        });
    });

    describe('when the replaced layout replaced another one still in force', () => {
        /** The layout before `REPLACED_TREE`: `r` led to `x` and `y`, and `c` hung below `x`. */
        const OLDEST_TREE = { r: ['x', 'y'], x: ['r', 'c'], c: ['x'], y: ['r', 'b'], b: ['y'] };
        const LAYOUTS_IN_FORCE = {
            nowMs: 0,
            selfPeerId: 'r',
            overlayNeighborPeerIds: TREE.r,
            overlayNextHopsBySessionId: TREE,
            replacedOverlayLayouts: [
                { neighborPeerIds: REPLACED_TREE.r!, nextHopsBySessionId: REPLACED_TREE },
                { neighborPeerIds: OLDEST_TREE.r, nextHopsBySessionId: OLDEST_TREE }
            ]
        };

        it('prunes a frozen multicast over each of the three layouts\' own adjacency', () => {
            // `y` leads to `c` over no single layout, but over the edges of all three it does.
            expect(resolveALOwnedChildPeerIds(createFrozenMulticast(['c']), LAYOUTS_IN_FORCE)).toEqual(['c', 'a1', 'x']);
        });

        it('owns the neighbours of all three once each, and none that is visited', () => {
            const copy = {
                ...newALMulticastMessage({
                    createdAtEpochMs: Date.now(),
                    senderId: 'origin',
                    route: { topicId: 'chat', resourceId: 'shot', contextId: 'room' },
                    groupRef: ROOM,
                    typeId: 'chat.v1',
                    resource: {}
                }),
                diagnostics: { visitedPeerIds: ['c', 'b1', 'x'] }
            };

            expect(resolveALOwnedChildPeerIds(copy, LAYOUTS_IN_FORCE)).toEqual(['a', 'b', 'a1', 'y']);
        });

        it('keeps a neighbour that reaches the recipient only over the oldest layout\'s edges', () => {
            // `b` failed and is named visited; `d` is a neighbour over the replaced layout, and reaches `c` through `g`
            // over the oldest one alone.
            const accepted = { a: ['b'], b: ['a', 'c'], c: ['b'] };
            const replaced = { a: ['b', 'd', 'e'], b: ['a', 'c'], c: ['b'], d: ['a'], e: ['a'] };
            const oldest = { a: ['b'], b: ['a', 'g'], g: ['b', 'c', 'd'], c: ['g'], d: ['g'] };

            expect(resolveALOwnedChildPeerIds({ ...createFrozenMulticast(['c']), diagnostics: { visitedPeerIds: ['b'] } }, {
                nowMs: 0,
                selfPeerId: 'a',
                overlayNeighborPeerIds: accepted.a,
                overlayNextHopsBySessionId: accepted,
                replacedOverlayLayouts: [
                    { neighborPeerIds: replaced.a, nextHopsBySessionId: replaced },
                    { neighborPeerIds: oldest.a, nextHopsBySessionId: oldest }
                ]
            })).toEqual(['d']);
        });
    });

    it('owns only the accepted layout\'s children when no replaced layout is given', () => {
        const message = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'origin',
            route: { topicId: 'chat', resourceId: 'shot', contextId: 'room' },
            groupRef: ROOM,
            typeId: 'chat.v1',
            resource: {}
        });

        expect(resolveALOwnedChildPeerIds(message, {
            nowMs: 0,
            selfPeerId: 'r',
            fromPeerId: 'a',
            overlayNeighborPeerIds: TREE.r,
            overlayNextHopsBySessionId: TREE
        })).toEqual(['b', 'c']);
    });
});

describe('the child a peer owns for a unicast', () => {
    it('keeps the unicast\'s immediate peer, whatever the frozen audience rule', () => {
        const unicast = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'origin',
            route: { topicId: 'chat', resourceId: 'shot', contextId: 'room' },
            toPeerId: 'b',
            typeId: 'chat.v1',
            resource: {}
        });

        expect(resolveALOwnedChildPeerIds(unicast, { nowMs: 0, selfPeerId: 'r', overlayNeighborPeerIds: TREE.r })).toEqual(['b']);
    });
});

describe('the upstream peer toward an origin', () => {
    /** The path `a`, `r`, `c`. */
    const PATH: Readonly<Record<string, readonly string[]>> = { a: ['r'], r: ['a', 'c'], c: ['r'] };

    it.each([
        { name: 'a leaf answers its relay', self: 'c', origin: 'a', ready: ['r'], layout: PATH, upstream: 'r' },
        { name: 'a relay with a direct link answers the origin', self: 'r', origin: 'a', ready: ['a', 'c'], layout: PATH, upstream: 'a' },
        { name: 'a leaf whose relay is not ready answers none', self: 'c', origin: 'a', ready: [], layout: PATH, upstream: undefined },
        { name: 'a layout without an adjacency answers none', self: 'c', origin: 'a', ready: ['r'], layout: undefined, upstream: undefined },
        { name: 'an origin the layout does not place answers none', self: 'c', origin: 'x', ready: ['r'], layout: PATH, upstream: undefined }
    ])('$name', ({ self, origin, ready, layout, upstream }) => {
        expect(resolveALUpstreamPeerId(toALOverlayAdjacency(self, layout), origin, ready)).toBe(upstream);
    });
});

/** The children of `r` for a copy relayed from `a` over the accepted tree. */
function resolveRelayChildren(recipientPeerIds: readonly string[]): readonly string[] {
    return resolveALOwnedChildPeerIds(createFrozenMulticast(recipientPeerIds), {
        nowMs: 0,
        selfPeerId: 'r',
        fromPeerId: 'a',
        overlayNeighborPeerIds: TREE.r,
        overlayNextHopsBySessionId: TREE
    });
}

function createFrozenMulticast(recipientPeerIds: readonly string[]): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'origin',
        route: { topicId: 'chat', resourceId: 'shot', contextId: 'room' },
        groupRef: ROOM,
        typeId: 'chat.v1',
        resource: {}
    });
    return toALFrozenMulticastMessage(message, { recipientPeerIds, snapshotVersion: 1 });
}
