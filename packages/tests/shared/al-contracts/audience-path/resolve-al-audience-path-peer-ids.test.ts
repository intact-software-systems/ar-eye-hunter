import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import {
    AL_EDGE_CONFIRMATION_TYPE_ID,
    AL_EDGE_COPY_TYPE_ID,
    AL_EDGE_EVERY_WAY_COPY_TYPE_ID,
    AL_EDGE_OTHER_WAY_CONFIRMATION_TYPE_ID
} from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import { resolveALOwnedChildPeerIds } from '@shared/al-contracts/resolve-al-owned-child-peer-ids.ts';

type NextHops = Readonly<Record<string, readonly string[]>>;

/** Two equal ways from `o` to `x`, and a longer one over `c`: 8 sessions. */
const MESH: NextHops = {
    o: ['a', 'b', 'c'],
    a: ['o', 'x', 'b'],
    b: ['o', 'x', 'a'],
    c: ['o', 'd'],
    d: ['c', 'x'],
    x: ['a', 'b', 'd', 'y'],
    y: ['x', 'z'],
    z: ['y']
};

/**
 * The part of a recorded mesh of 16 where a browser room lost every copy from `p1` to `p16` while the link of `p12` and
 * `p16` was closed: `p3` and `p10` are neighbours of `p1` as well.
 */
const TRACED_MESH: NextHops = {
    p1: ['p3', 'p10', 'p12'],
    p3: ['p1', 'p10', 'p12'],
    p10: ['p1', 'p3', 'p13'],
    p12: ['p1', 'p3', 'p16'],
    p13: ['p10', 'p16'],
    p16: ['p12', 'p13']
};

describe('the children a peer owns for an edge delivery frame to a small part of its room', () => {
    it('sends the origin\'s copy to one neighbour, though three lead to the recipient', () => {
        expect(resolveChildren({ self: 'o', recipients: ['x'] })).toEqual(['a']);
    });

    it('passes a relay\'s copy on to the one next hop', () => {
        expect(resolveChildren({ self: 'a', from: 'o', recipients: ['x'] })).toEqual(['x']);
    });

    it('leaves a recipient that another branch serves to that branch', () => {
        expect(resolveChildren({ self: 'o', recipients: ['x', 'd'] })).toEqual(['a', 'c']);
        expect(resolveChildren({ self: 'a', from: 'o', visited: ['o', 'a', 'c'], recipients: ['x', 'd'] })).toEqual(['x']);
        expect(resolveChildren({ self: 'x', from: 'a', visited: ['o', 'a', 'c', 'x'], recipients: ['x', 'd'] })).toEqual([]);
    });

    it('takes another way when the next hop has no open link', () => {
        expect(resolveChildren({ self: 'o', recipients: ['x'], connected: ['b', 'c'] })).toEqual(['b']);
    });

    it('keeps a relay\'s next hop whose link is closed when no other way leads to the recipient', () => {
        expect(resolveChildren({ self: 'x', from: 'a', visited: ['o', 'a', 'x'], recipients: ['y', 'd'], connected: ['a', 'b', 'd'] }))
            .toEqual(['d', 'y']);
    });

    it('sends to nobody when no neighbour with an open link leads to a recipient', () => {
        const layout: NextHops = { o: ['a', 'b'], a: ['o', 'x'], b: ['o', 'y'], x: ['a'], y: ['b'] };

        expect(resolveChildren({ layout, self: 'o', recipients: ['x'], connected: ['b'] })).toEqual([]);
        expect(resolveChildren({ layout, self: 'a', from: 'o', visited: ['o', 'a'], recipients: ['x'], connected: ['o'] })).toEqual([]);
    });

    it('sends the first copy to half of the room or more to every neighbour that leads to somebody, open or not', () => {
        const layout: NextHops = { o: ['a', 'b'], a: ['o', 'x'], b: ['o', 'y'], x: ['a'], y: ['b'] };

        expect(resolveChildren({ layout, self: 'o', recipients: ['a', 'b', 'x', 'y'], connected: ['b'] })).toEqual(['a', 'b']);
    });

    it('carries a copy on that reached it another way', () => {
        expect(resolveChildren({ self: 'b', from: 'o', visited: ['o', 'b'], recipients: ['y'] })).toEqual(['x']);
        expect(resolveChildren({ self: 'x', from: 'b', visited: ['o', 'b', 'x'], recipients: ['y'] })).toEqual(['y']);
    });

    it('carries a copy on that came around a closed link through neighbours of its origin', () => {
        const message = createMulticast(['p16'], AL_EDGE_COPY_TYPE_ID, 'p1');

        expect(resolveALOwnedChildPeerIds({ ...message, diagnostics: { visitedPeerIds: ['p1', 'p12', 'p3', 'p10', 'p13'] } }, {
            nowMs: 0,
            selfPeerId: 'p13',
            fromPeerId: 'p10',
            connectedPeerIds: TRACED_MESH.p13,
            overlayNeighborPeerIds: TRACED_MESH.p13,
            overlayNextHopsBySessionId: TRACED_MESH
        })).toEqual(['p16']);
    });

    it('carries a copy on that a closed link brought sooner than the one of the page\'s own predecessor', () => {
        // `c` sends around its closed link to `r`, and its copy is at `x` before the one of `a`.
        const layout: NextHops = { o: ['a', 'c'], a: ['x', 'o'], c: ['r', 'x', 'o'], x: ['a', 'c', 'r'], r: ['c', 'x'] };

        expect(resolveChildren({ layout, self: 'x', from: 'c', visited: ['o', 'a', 'c'], recipients: ['r', 'x'] })).toEqual(['r']);
    });

    it('carries a copy on that its own predecessor sent and that crossed from the branch of another recipient', () => {
        // `d` sends around its closed link to `r`, over `b` and `x`.
        const layout: NextHops = {
            o: ['a', 'c'],
            a: ['b', 'o'],
            b: ['x', 'a', 'd'],
            c: ['o', 'd'],
            d: ['c', 'r', 'b'],
            x: ['r', 'b'],
            r: ['x', 'd']
        };

        expect(resolveChildren({ layout, self: 'x', from: 'b', visited: ['o', 'a', 'c', 'd', 'b'], recipients: ['r', 'x'] })).toEqual(['r']);
    });

    it('keeps every neighbour with a route to a recipient of any other multicast, which the rule leaves as it was', () => {
        expect(resolveChildren({ self: 'o', recipients: ['x'], typeId: 'chat.v1' })).toEqual(['a', 'b', 'c']);
    });

    it('keeps every neighbour with a route to a recipient when half of the room is named', () => {
        expect(resolveChildren({ self: 'o', recipients: ['x', 'y', 'z', 'd'] })).toEqual(['a', 'b', 'c']);
    });

    // Traced in a room of seven whose relay `gone` had left: three recipients are half of the six that stay, but fewer
    // than half of the seven of the replaced layout, whose path to `far` led through `gone`.
    it.each([
        ['an edge delivery copy', AL_EDGE_COPY_TYPE_ID],
        ['any other multicast', 'none']
    ])('keeps for %s the way of the accepted layout to a recipient that only the replaced one reaches through a session that left', (_name, typeId) => {
        const accepted: NextHops = {
            hub: ['origin', 'far', 'near', 'sub'],
            origin: ['hub'],
            far: ['hub'],
            near: ['hub'],
            sub: ['leaf', 'hub'],
            leaf: ['sub']
        };
        const replaced: NextHops = {
            ...accepted,
            hub: ['gone', 'origin', 'near', 'sub'],
            gone: ['far', 'hub'],
            far: ['gone']
        };
        const message = createMulticast(['sub', 'far', 'near'], typeId, 'origin');

        expect(
            resolveALOwnedChildPeerIds({ ...message, diagnostics: { visitedPeerIds: ['origin', 'hub'] } }, {
                nowMs: 0,
                selfPeerId: 'hub',
                fromPeerId: 'origin',
                connectedPeerIds: ['near', 'sub', 'origin', 'far'],
                overlayNeighborPeerIds: accepted.hub,
                overlayNextHopsBySessionId: accepted,
                previousOverlayLayout: { neighborPeerIds: ['near', 'sub'], nextHopsBySessionId: replaced }
            }).toSorted()
        ).toEqual(['far', 'near', 'sub']);
    });

    it('takes a copy sent over both layouts in force for no detour', () => {
        const accepted: NextHops = { o: ['a', 'b'], a: ['o', 'x'], b: ['o'], c: [], x: ['a'] };
        const replaced: NextHops = { o: ['a', 'b'], a: ['o', 'c'], b: ['o', 'x'], c: ['a', 'x'], x: ['b', 'c'] };
        const message = createMulticast(['x'], AL_EDGE_COPY_TYPE_ID);

        expect(resolveALOwnedChildPeerIds({ ...message, diagnostics: { visitedPeerIds: ['o', 'a', 'b'] } }, {
            nowMs: 0,
            selfPeerId: 'a',
            fromPeerId: 'o',
            connectedPeerIds: ['o', 'x', 'c'],
            overlayNeighborPeerIds: accepted.a,
            overlayNextHopsBySessionId: accepted,
            previousOverlayLayout: { neighborPeerIds: replaced.a!, nextHopsBySessionId: replaced }
        })).toEqual(['x']);
    });

    it('takes the path of the replaced layout when the accepted one does not place the recipient', () => {
        const accepted: NextHops = { o: ['a', 'b'], a: ['o', 'b'], b: ['o', 'a'] };

        expect(resolveALOwnedChildPeerIds(createMulticast(['x'], AL_EDGE_COPY_TYPE_ID), {
            nowMs: 0,
            selfPeerId: 'o',
            overlayNeighborPeerIds: accepted.o,
            overlayNextHopsBySessionId: accepted,
            previousOverlayLayout: { neighborPeerIds: MESH.o!, nextHopsBySessionId: MESH }
        })).toEqual(['a']);
    });
});

describe('an unreceipted multicast carried through a mesh of 30', () => {
    const sessionIds = Array.from({ length: 30 }, (_, index) => `s${index}`);
    const mesh = createRingMesh(sessionIds);

    it('reaches each single recipient over a shortest path and sends nothing else', () => {
        for (const recipient of sessionIds.slice(1)) {
            const carried = carry({ origin: 's0', recipients: [recipient], layoutOf: () => mesh, closed: [] });

            expect(carried.reached.has(recipient)).toBe(true);
            expect(carried.frames).toBe(computeDistance(mesh, 's0', recipient));
        }
    });

    it('sends no session a second copy when it names several recipients', () => {
        const recipients = ['s4', 's11', 's17', 's23', 's29'];
        const carried = carry({ origin: 's0', recipients, layoutOf: () => mesh, closed: [] });

        expect(recipients.every((peerId) => carried.reached.has(peerId))).toBe(true);
        expect(carried.frames).toBe(carried.reached.size - 1);
    });

    it.each([7, 15, 29])('carries a confirmation that names %i senders over paths alone', (count) => {
        const recipients = sessionIds.slice(1, count + 1);
        const carried = carry({ origin: 's0', recipients, layoutOf: () => mesh, closed: [], typeId: AL_EDGE_CONFIRMATION_TYPE_ID });

        expect(recipients.every((peerId) => carried.reached.has(peerId))).toBe(true);
        expect(carried.frames).toBe(carried.reached.size - 1);
    });

    it('carries the copy for a repair that one way did not bring on every way, as any other message', () => {
        const input = { origin: 's0', recipients: ['s11'], layoutOf: () => mesh, closed: [] };
        const carried = carry({ ...input, typeId: AL_EDGE_EVERY_WAY_COPY_TYPE_ID });

        expect(carried).toEqual(carry({ ...input, typeId: 'chat.v1' }));
        expect(carried.frames).toBeGreaterThan(carry(input).frames);
    });

    it('carries the answer to it on two ways, past any one link that is open and loses everything and any such page', () => {
        for (const author of sessionIds.slice(1)) {
            const input = { origin: author, recipients: ['s0'], layoutOf: () => mesh, closed: [], typeId: AL_EDGE_OTHER_WAY_CONFIRMATION_TYPE_ID };
            const answer = carry(input);
            expect(answer.frames).toBeLessThanOrEqual(2 * computeDistance(mesh, author, 's0') + 4);

            const isLost = (loses: (link: string) => boolean) => !carry({ ...input, loses }).reached.has('s0');
            expect(answer.links.filter((lost) => isLost((link) => link === lost))).toEqual([]);
            const relays = [...answer.reached].filter((peerId) => peerId !== author && peerId !== 's0');
            expect(relays.filter((relay) => isLost((link) => link.startsWith(`${relay}>`)))).toEqual([]);
        }
    });

    it('carries an answer that names several senders to each of them past any one such link', () => {
        const input = {
            origin: 's0',
            recipients: ['s3', 's11', 's16', 's25'],
            layoutOf: () => mesh,
            closed: [],
            typeId: AL_EDGE_OTHER_WAY_CONFIRMATION_TYPE_ID
        };
        const missed = carry(input).links.flatMap((lost) => {
            const { reached } = carry({ ...input, loses: (link) => link === lost });
            return input.recipients.filter((peerId) => !reached.has(peerId)).map((peerId) => `${peerId} without ${lost}`);
        });

        expect(missed).toEqual([]);
    });

    describe('while two layouts are in force', () => {
        const older = createRingMesh(sessionIds.map((_, index) => `s${index * 11 % 30}`));
        /** Confirms from `s0` to each other page; of every four pages, `knowOlderAlone` have not heard of the accepted layout. */
        const confirmToEach = (knowOlderAlone: number) =>
            sessionIds.slice(1).map((recipient) => {
                const isBehind = (peerId: string) => Number(peerId.slice(1)) % 4 < knowOlderAlone;
                const { reached, frames } = carry({
                    origin: 's0',
                    recipients: [recipient],
                    layoutOf: (peerId) => isBehind(peerId) ? older : mesh,
                    previousLayoutOf: (peerId) => isBehind(peerId) ? undefined : older,
                    closed: [],
                    typeId: AL_EDGE_CONFIRMATION_TYPE_ID
                });
                return { isReached: reached.has(recipient), frames, distance: computeDistance(mesh, 's0', recipient) };
            });

        it('takes the shortest way of the accepted one alone', () => {
            expect(confirmToEach(0).filter(({ isReached, frames, distance }) => !isReached || frames !== distance)).toEqual([]);
        });

        it.each([[AL_EDGE_CONFIRMATION_TYPE_ID], [AL_EDGE_COPY_TYPE_ID]])('follows the accepted one alone also to several recipients (%s)', (typeId) => {
            const input = { origin: 's0', recipients: ['s4', 's11', 's17', 's22', 's27'], layoutOf: () => mesh, closed: [], typeId };
            const alone = carry(input);
            const both = carry({ ...input, previousLayoutOf: () => older });

            expect(both.links).toEqual(alone.links);
        });

        it('brings the answer on two ways to everybody while the links that the accepted one adds are not open yet', () => {
            const swapped = [1, 4, 8, 12, 16, 19, 23, 26].reduce((layout, index) => swapRingLinks(layout, index, (index + 13) % 30), mesh);
            const closed = sessionIds.flatMap((peerId) =>
                swapped[peerId]!.filter((next) => !mesh[peerId]!.includes(next)).map((next) => [peerId, next] as const)
            );
            const recipients = ['s5', 's10', 's14', 's21'];
            const missed = sessionIds.filter((origin) => !recipients.includes(origin)).flatMap((origin) => {
                const { reached } = carry({
                    origin,
                    recipients,
                    layoutOf: () => swapped,
                    previousLayoutOf: () => mesh,
                    closed,
                    typeId: AL_EDGE_OTHER_WAY_CONFIRMATION_TYPE_ID
                });
                return recipients.filter((peerId) => !reached.has(peerId)).map((peerId) => `${origin}>${peerId}`);
            });

            expect(closed.length).toBeGreaterThan(0);
            expect(missed).toEqual([]);
        });

        it.each([1, 2, 3])('still takes few links when %i of 4 pages know only the older one', (knowOlderAlone) => {
            const confirmed = confirmToEach(knowOlderAlone);

            expect(confirmed.filter(({ isReached }) => !isReached).length).toBeLessThanOrEqual(1);
            expect(confirmed.reduce((sum, { frames }) => sum + frames, 0) / confirmed.length).toBeLessThan(8);
        });
    });

    it.each([AL_EDGE_COPY_TYPE_ID, AL_EDGE_CONFIRMATION_TYPE_ID, AL_EDGE_OTHER_WAY_CONFIRMATION_TYPE_ID])(
        'carries what a newcomer sends (%s) on one way through pages whose layout does not place it yet',
        (typeId) => {
            const older = Object.fromEntries(
                sessionIds.slice(0, -1).map((peerId) => [peerId, mesh[peerId]!.filter((next) => next !== 's29')])
            );
            const layoutOf = (peerId: string) => peerId === 's29' ? mesh : older;
            const carried = carry({ origin: 's29', recipients: ['s11'], layoutOf, closed: [], typeId });

            expect(carried.links.at(-1)).toMatch(/>s11$/);
            expect(carried.frames).toBeLessThanOrEqual(computeDistance(mesh, 's29', 's11') + 4);
        }
    );

    it('answers on the first way where there is no other', () => {
        const line: NextHops = { a: ['b'], b: ['a', 'c'], c: ['b'] };

        expect(carry({ origin: 'c', recipients: ['a'], layoutOf: () => line, closed: [], typeId: AL_EDGE_OTHER_WAY_CONFIRMATION_TYPE_ID }).links)
            .toEqual(['c>b', 'b>a']);
    });

    it('reaches each recipient around any one closed link', () => {
        const links = sessionIds.flatMap((left) => mesh[left]!.map((right) => [left, right] as const));
        const missed = links.flatMap((link) =>
            sessionIds.slice(1)
                .filter((recipient) =>
                    !carry({ origin: 's0', recipients: [recipient], layoutOf: () => mesh, closed: [link] }).reached
                        .has(recipient)
                )
                .map((recipient) => `${link.join('-')}: ${recipient}`)
        );

        expect(missed).toEqual([]);
    });

    it('reaches several recipients around any one closed link', () => {
        const recipients = ['s4', 's11', 's17', 's23', 's29'];
        const links = sessionIds.flatMap((left) => mesh[left]!.map((right) => [left, right] as const));
        const missed = links.flatMap((link) => {
            const { reached } = carry({ origin: 's0', recipients, layoutOf: () => mesh, closed: [link] });
            return recipients.filter((peerId) => !reached.has(peerId)).map((peerId) => `${link.join('-')}: ${peerId}`);
        });

        expect(missed).toEqual([]);
    });

    it('reaches each recipient while half of the room still holds another layout', () => {
        const other = createRingMesh([...sessionIds].reverse());
        const layoutOf = (peerId: string) => Number(peerId.slice(1)) % 2 === 0 ? mesh : other;
        const missed = sessionIds.slice(1).filter((recipient) =>
            !carry({ origin: 's0', recipients: [recipient], layoutOf, closed: [] }).reached.has(recipient)
        );

        expect(missed).toEqual([]);
    });
});

describe('an unreceipted multicast carried around a closed link of a small mesh', () => {
    it('misses a single recipient only where the copy would have to turn back', () => {
        const sessionIds = Object.keys(TRACED_MESH);
        const links = sessionIds.flatMap((left) => TRACED_MESH[left]!.filter((right) => left < right).map((right) => [left, right] as const));
        const missed = links.flatMap((link) =>
            sessionIds.flatMap((origin) =>
                sessionIds.filter((recipient) =>
                    !carry({ origin, recipients: [recipient], layoutOf: () => TRACED_MESH, closed: [link] }).reached.has(recipient)
                ).map((recipient) => `${origin} to ${recipient}, closed ${link.join('-')}`)
            )
        );

        // `p13` and `p16` have two links each, so a copy that found the other one closed can only go back.
        expect(missed.toSorted()).toEqual([
            'p10 to p16, closed p13-p16',
            'p12 to p13, closed p13-p16',
            'p13 to p12, closed p12-p16',
            'p16 to p10, closed p10-p13'
        ]);
    });
});

describe('an unreceipted multicast carried through a tree of 15', () => {
    const sessionIds = Array.from({ length: 15 }, (_, index) => `s${index}`);
    const tree: NextHops = Object.fromEntries(sessionIds.map((peerId, index) => [
        peerId,
        sessionIds.filter((_, other) => other !== index && (toParent(other) === index || toParent(index) === other))
    ]));

    it('crosses the same links as one that asks for a receipt', () => {
        for (const origin of sessionIds) {
            for (const recipient of sessionIds.filter((peerId) => peerId !== origin)) {
                const input = { origin, recipients: [recipient, 's7', 's13'], layoutOf: () => tree, closed: [] };

                expect(carry(input), `${origin} to ${recipient}`).toEqual(carry({ ...input, typeId: 'chat.v1' }));
            }
        }
    });
});

/** The parent's index in a tree whose sessions have two children each; -1 for the first. */
function toParent(index: number): number {
    return index === 0 ? -1 : Math.floor((index - 1) / 2);
}

interface ChildrenCase {
    /** `MESH` when absent. */
    readonly layout?: NextHops;
    readonly self: string;
    readonly from?: string;
    readonly visited?: readonly string[];
    readonly recipients: readonly string[];
    readonly connected?: readonly string[];
    readonly typeId?: string;
}

function resolveChildren({ layout = MESH, self, from, visited, recipients, connected, typeId }: ChildrenCase): readonly string[] {
    const message = createMulticast(recipients, typeId ?? AL_EDGE_COPY_TYPE_ID);
    return resolveALOwnedChildPeerIds({ ...message, diagnostics: { visitedPeerIds: visited ?? [] } }, {
        nowMs: 0,
        selfPeerId: self,
        fromPeerId: from,
        connectedPeerIds: connected ?? layout[self],
        overlayNeighborPeerIds: layout[self],
        overlayNextHopsBySessionId: layout
    });
}

interface CarryInput {
    readonly origin: string;
    readonly recipients: readonly string[];
    readonly layoutOf: (peerId: string) => NextHops;
    readonly previousLayoutOf?: (peerId: string) => NextHops | undefined;
    readonly closed: readonly (readonly [string, string])[];
    /** The links, as `from>to`, that are open and lose what is sent. */
    readonly loses?: (link: string) => boolean;
    readonly typeId?: string;
}

/** Carries one message until no page owns a further child. As on the wire, a page forwards its first copy only. */
function carry({ origin, recipients, layoutOf, previousLayoutOf, closed, loses, typeId }: CarryInput) {
    const isOpen = (left: string, right: string) => !closed.some(([one, other]) => (one === left && other === right) || (one === right && other === left));
    const message = createMulticast(recipients, typeId ?? AL_EDGE_COPY_TYPE_ID, origin);
    const reached = new Set([origin]);
    const pending = [{ self: origin, from: undefined as string | undefined, visited: [] as readonly string[] }];
    const links: string[] = [];
    for (let copy = pending.shift(); copy !== undefined; copy = pending.shift()) {
        const { self, from } = copy;
        const layout = layoutOf(self);
        const previous = previousLayoutOf?.(self);
        const neighbourPeerIds = [...new Set([...layout[self]!, ...previous?.[self] ?? []])];
        const connectedPeerIds = neighbourPeerIds.filter((peerId) => isOpen(self, peerId));
        const children = resolveALOwnedChildPeerIds(
            { ...message, diagnostics: { visitedPeerIds: copy.visited } },
            {
                nowMs: 0,
                selfPeerId: self,
                fromPeerId: from,
                connectedPeerIds,
                overlayNeighborPeerIds: layout[self],
                overlayNextHopsBySessionId: layout,
                previousOverlayLayout: previous && { neighborPeerIds: previous[self]!, nextHopsBySessionId: previous }
            }
        ).filter((peerId) => connectedPeerIds.includes(peerId));
        const visited = [...copy.visited, self, ...children];
        links.push(...children.map((child) => `${self}>${child}`));
        for (const child of children.filter((peerId) => !reached.has(peerId) && !loses?.(`${self}>${peerId}`))) {
            reached.add(child);
            pending.push({ self: child, from: self, visited });
        }
    }
    return { reached, links, frames: links.length };
}

/** Each session linked to the next one and to the one seven further, so four links each. */
function createRingMesh(sessionIds: readonly string[]): NextHops {
    const at = (index: number) => sessionIds[(index + sessionIds.length) % sessionIds.length]!;
    return Object.fromEntries(
        sessionIds.map((peerId, index) => [peerId, [at(index + 1), at(index - 1), at(index + 7), at(index - 7)]])
    );
}

/** Links `left` and `right` across instead of each to the next one, as a planner that moves two links. */
function swapRingLinks(layout: NextHops, left: number, right: number): NextHops {
    const [a, b, c, d] = [left, left + 1, right, right + 1].map((index) => `s${index % 30}`) as [string, string, string, string];
    const replace = (peerId: string, gone: string, added: string) => [...layout[peerId]!.filter((next) => next !== gone), added];
    return { ...layout, [a]: replace(a, b, c), [b]: replace(b, a, d), [c]: replace(c, d, a), [d]: replace(d, c, b) };
}

function computeDistance(layout: NextHops, from: string, to: string): number {
    let reached = new Set([from]);
    let steps = 0;
    while (!reached.has(to)) {
        reached = new Set([...reached].flatMap((peerId) => [peerId, ...layout[peerId]!]));
        steps += 1;
    }
    return steps;
}

function createMulticast(recipientPeerIds: readonly string[], typeId: string, senderId = 'o'): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: 0,
        senderId,
        route: { topicId: 'chat', resourceId: 'shot', contextId: 'room' },
        groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
        typeId,
        resource: {},
        options: { ack: 'none' }
    });
    return toALFrozenMulticastMessage(message, { recipientPeerIds, snapshotVersion: 1 });
}
