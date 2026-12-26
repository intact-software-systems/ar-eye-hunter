import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { resolveALOwnedChildPeerIds } from '@shared/al-contracts/owned-children/resolve-al-owned-child-peer-ids.ts';

/** Each session's neighbours, as an accepted layout names them. */
export type EdgeTrialLayout = Readonly<Record<string, readonly string[]>>;
export type EdgeTrialLink = readonly [string, string];
/** `dead-end` is the link that leaves the most pairs no way, though its two ends know that it is closed. */
export type EdgeTrialLinkChoice = 'dead-end' | 'busiest';

export interface EdgeTrialPair {
    readonly from: string;
    readonly to: string;
}

export interface NarrowSendPathInput extends EdgeTrialPair {
    readonly layout: EdgeTrialLayout;
    /** A link whose two ends know that it is closed; undefined when every link is open. */
    readonly closedLink: EdgeTrialLink | undefined;
}

export interface NarrowSendPath {
    readonly arrives: boolean;
    /** The links that a copy crossed. */
    readonly hops: readonly EdgeTrialLink[];
}

export interface ClosedLinkEffect {
    readonly link: EdgeTrialLink;
    /** The pairs whose one path crosses the link while it is open. */
    readonly pathPairs: readonly EdgeTrialPair[];
    /** Of those, the pairs a send no longer reaches once both ends know that the link is closed. */
    readonly deadEndPairs: readonly EdgeTrialPair[];
}

interface CarriedCopy {
    readonly at: string;
    readonly from: string | undefined;
    readonly visitedPeerIds: readonly string[];
}

/**
 * Carries an unreceipted send to one recipient from page to page with the platform's own rule for the next hop. As on
 * the wire, a page passes on the first copy it gets.
 */
export function computeNarrowSendPath({ layout, from, to, closedLink }: NarrowSendPathInput): NarrowSendPath {
    const message = createNarrowSend(from, to);
    const reached = new Set([from]);
    const hops: EdgeTrialLink[] = [];
    const copies: CarriedCopy[] = [{ at: from, from: undefined, visitedPeerIds: [] }];
    for (const copy of copies) {
        const openPeerIds = layout[copy.at]!.filter((peerId) => !isSameLink([copy.at, peerId], closedLink));
        const nextPeerIds = resolveALOwnedChildPeerIds(
            { ...message, diagnostics: { visitedPeerIds: copy.visitedPeerIds } },
            {
                nowMs: 0,
                selfPeerId: copy.at,
                fromPeerId: copy.from,
                connectedPeerIds: openPeerIds,
                overlayNeighborPeerIds: layout[copy.at],
                overlayNextHopsBySessionId: layout
            }
        ).filter((peerId) => openPeerIds.includes(peerId));
        const visitedPeerIds = [...copy.visitedPeerIds, copy.at, ...nextPeerIds];
        for (const nextPeerId of nextPeerIds.filter((peerId) => !reached.has(peerId))) {
            reached.add(nextPeerId);
            hops.push([copy.at, nextPeerId]);
            copies.push({ at: nextPeerId, from: copy.at, visitedPeerIds });
        }
    }
    return { arrives: reached.has(to), hops };
}

export function computeClosedLinkEffect(layout: EdgeTrialLayout, link: EdgeTrialLink): ClosedLinkEffect {
    const pathPairs = toPairs(layout).filter((pair) => crossesLink(layout, pair, link));
    return {
        link,
        pathPairs,
        deadEndPairs: pathPairs.filter((pair) => !computeNarrowSendPath({ layout, ...pair, closedLink: link }).arrives)
    };
}

/** Undefined when no link of the layout has the wanted effect. */
export function selectLinkToClose(layout: EdgeTrialLayout, choice: EdgeTrialLinkChoice): ClosedLinkEffect | undefined {
    const affectedPairs = (effect: ClosedLinkEffect) => choice === 'dead-end' ? effect.deadEndPairs : effect.pathPairs;
    const [most] = toLinks(layout).map((link) => computeClosedLinkEffect(layout, link))
        .toSorted((left, right) => affectedPairs(right).length - affectedPairs(left).length);
    return most !== undefined && affectedPairs(most).length > 0 ? most : undefined;
}

/** A pair of which neither end is on the link, where there is one: such a sender cannot know that the link is closed. */
export function selectProbePair(
    { link, deadEndPairs, pathPairs }: ClosedLinkEffect,
    choice: EdgeTrialLinkChoice
): EdgeTrialPair {
    const pairs = (choice === 'dead-end' ? deadEndPairs : pathPairs).filter(({ from, to }) =>
        !isSameLink([from, to], link)
    );
    return pairs.find(({ from, to }) => !link.includes(from) && !link.includes(to)) ??
        pairs.find(({ from }) => !link.includes(from)) ?? pairs[0] ?? { from: link[0], to: link[1] };
}

export function isSameLink([left, right]: EdgeTrialLink, link: EdgeTrialLink | undefined): boolean {
    return link !== undefined && link.includes(left) && link.includes(right);
}

function crossesLink(layout: EdgeTrialLayout, pair: EdgeTrialPair, link: EdgeTrialLink): boolean {
    return computeNarrowSendPath({ layout, ...pair, closedLink: undefined }).hops.some((hop) => isSameLink(hop, link));
}

function toLinks(layout: EdgeTrialLayout): readonly EdgeTrialLink[] {
    return Object.entries(layout).flatMap(([left, rights]) =>
        rights.filter((right) => left < right).map((right): EdgeTrialLink => [left, right])
    );
}

function toPairs(layout: EdgeTrialLayout): readonly EdgeTrialPair[] {
    const sessionIds = Object.keys(layout);
    return sessionIds.flatMap((from) => sessionIds.filter((to) => to !== from).map((to) => ({ from, to })));
}

function createNarrowSend(senderId: string, recipientPeerId: string): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: 0,
        senderId,
        route: { topicId: 'room.edge', resourceId: 'path', contextId: 'room' },
        groupRef: { applicationId: 'edge-trial', workspaceId: 'default', groupId: 'trial' },
        typeId: 'edge.trial.path.v1',
        resource: {},
        options: { ack: 'none' }
    });
    return toALFrozenMulticastMessage(message, { recipientPeerIds: [recipientPeerId], snapshotVersion: 1 });
}
