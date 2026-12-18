import { isApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import { matchesFleetRoom } from '../mixed-rtc/decode-fleet-formation-diagnostic.ts';
import { computeReachableCount } from '../mixed-rtc/qualification/compute-layout-agreement.ts';
import type { SendPair } from './decode-send-pair.ts';

interface DirectedCounts {
    readonly desiredEdges: number;
    readonly sentEdges: number;
    readonly receivedEdges: number;
}

export interface ClosingDelivery extends DirectedCounts {
    readonly allReceivedMs: number | null;
}

export interface ControlDelivery extends DirectedCounts {
    readonly reciprocal: boolean;
    readonly connected: boolean;
    readonly readyAtSendAgents: number;
    readonly unknownReadinessAgents: number;
    readonly allReceivedAfterFirstReleaseMs: number | null;
}

interface ControlEvidence {
    readonly control: ControlDelivery;
    readonly delivery: ClosingDelivery;
}

export function computeControlDelivery(
    pairs: readonly SendPair[],
    phase: 'opening' | 'closing',
    promoted: number | null
): ControlEvidence {
    const received: number[] = [];
    const afterPromotion: number[] = [];
    const owners = indexSessions(pairs);
    const neighbors = new Map<string, readonly string[]>();
    let firstRelease = Infinity;
    let reciprocal = true;
    let desiredEdges = 0;
    let sentEdges = 0;
    for (const pair of pairs) {
        const [sender] = pair.agent.sessions;
        if (owners.get(sender) === pair) {
            neighbors.set(sender, [...pair[phase].desired]);
        }
        const release = (phase === 'closing' ? pair.agent.closingLayout : pair.agent.openingLayout) ?? Infinity;
        firstRelease = Math.min(firstRelease, release);
        for (const peer of pair[phase].desired) {
            desiredEdges++;
            const receiver = owners.get(peer);
            reciprocal &&= !!receiver?.[phase].desired.has(sender);
            if (!pair[phase].sent?.has(peer)) {
                continue;
            }
            sentEdges++;
            if (!receiver || receiver === pair || owners.get(sender) !== pair) {
                continue;
            }
            const first = computeFirstReceipts(receiver, sender, { release, promoted, phase });
            if (first.control !== undefined) {
                received.push(first.control);
            }
            if (first.promoted !== undefined) {
                afterPromotion.push(first.promoted);
            }
        }
    }
    const control: ControlDelivery = {
        desiredEdges,
        sentEdges,
        receivedEdges: received.length,
        reciprocal,
        connected: reciprocal && computeReachableCount(neighbors) === pairs.length,
        readyAtSendAgents: pairs.filter((pair) => pair[phase].readyAtSend).length,
        unknownReadinessAgents: pairs.filter((pair) => pair[phase].readyAtSend === null).length,
        allReceivedAfterFirstReleaseMs: computeCompletionMs(received, desiredEdges, firstRelease)
    };
    const delivery: ClosingDelivery = {
        desiredEdges,
        sentEdges,
        receivedEdges: afterPromotion.length,
        allReceivedMs: promoted === null ? null : computeCompletionMs(afterPromotion, desiredEdges, promoted)
    };
    return { control, delivery };
}

function computeCompletionMs(receipts: number[], desired: number, start: number): number | null {
    return desired > 0 && receipts.length === desired ? Math.max(...receipts) - start : null;
}

function indexSessions(pairs: readonly SendPair[]) {
    const owners = new Map<string, SendPair | null>();
    for (const pair of pairs) {
        for (const session of pair.agent.sessions) {
            owners.set(session, owners.has(session) || pair.agent.sessions.size !== 1 ? null : pair);
        }
    }
    return owners;
}

interface ReceiptWindow {
    readonly phase: 'opening' | 'closing';
    readonly release: number;
    readonly promoted: number | null;
}

interface FirstReceipts {
    readonly control: number | undefined;
    readonly promoted: number | undefined;
}

// A receiver can observe a message before the sender records send completion.
function computeFirstReceipts(receiver: SendPair, sender: string, window: ReceiptWindow): FirstReceipts {
    let control: number | undefined;
    let promoted: number | undefined;
    const { agent } = receiver;
    const opening = window.phase === 'opening';
    const receipts = opening ? agent.openingReceipts : agent.receipts;
    const end = Math.min(agent.cleanup ?? Infinity, opening ? agent.closingLayout ?? Infinity : Infinity);
    for (const { at, payload } of receipts) {
        if (
            at >= window.release && at < end && at <= (agent.outcome ?? Infinity) &&
            payload.remotePeerId === sender && isApiJsonObject(payload.roomRef) &&
            matchesFleetRoom(payload, receiver[window.phase].room)
        ) {
            control = Math.min(control ?? at, at);
            if (window.promoted !== null && at >= window.promoted) {
                promoted = Math.min(promoted ?? at, at);
            }
        }
    }
    return { control, promoted };
}
