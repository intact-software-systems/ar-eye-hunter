import { isApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import { matchesFleetRoom } from '../mixed-rtc/decode-fleet-formation-diagnostic.ts';
import type { SendPair } from './decode-send-pair.ts';

interface DirectedCounts {
    readonly desiredEdges: number;
    readonly sentEdges: number;
    readonly receivedEdges: number;
}

export interface ClosingDelivery extends DirectedCounts {
    readonly allReceivedMs: number | null;
}

export interface ClosingControl extends DirectedCounts {
    readonly readyAtSendAgents: number;
    readonly unknownReadinessAgents: number;
    readonly allReceivedAfterFirstReleaseMs: number | null;
}

interface ClosingEvidence {
    readonly closingControl: ClosingControl;
    readonly delivery: ClosingDelivery;
}

export function computeClosingDelivery(pairs: readonly SendPair[], promoted: number | null): ClosingEvidence {
    const received: number[] = [];
    const afterPromotion: number[] = [];
    const owners = indexSessions(pairs);
    let firstRelease = Infinity;
    let readyAtSendAgents = 0;
    let unknownReadinessAgents = 0;
    let desiredEdges = 0;
    let sentEdges = 0;
    for (const pair of pairs) {
        const [sender] = pair.agent.sessions;
        if (pair.closing.readyAtSend === null) {
            unknownReadinessAgents++;
        }
        else if (pair.closing.readyAtSend) {
            readyAtSendAgents++;
        }
        const release = pair.agent.closingLayout ?? Infinity;
        firstRelease = Math.min(firstRelease, release);
        for (const peer of pair.closing.desired) {
            desiredEdges++;
            if (!pair.closing.sent?.has(peer)) {
                continue;
            }
            sentEdges++;
            const receiver = owners.get(peer);
            if (!receiver || receiver === pair || owners.get(sender) !== pair) {
                continue;
            }
            const first = computeFirstReceipts(receiver, sender, { release, promoted });
            if (first.closing !== undefined) {
                received.push(first.closing);
            }
            if (first.promoted !== undefined) {
                afterPromotion.push(first.promoted);
            }
        }
    }
    const closingControl: ClosingControl = {
        desiredEdges,
        sentEdges,
        receivedEdges: received.length,
        readyAtSendAgents,
        unknownReadinessAgents,
        allReceivedAfterFirstReleaseMs: computeCompletionMs(received, desiredEdges, firstRelease)
    };
    const delivery: ClosingDelivery = {
        desiredEdges,
        sentEdges,
        receivedEdges: afterPromotion.length,
        allReceivedMs: promoted === null ? null : computeCompletionMs(afterPromotion, desiredEdges, promoted)
    };
    return { closingControl, delivery };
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
    readonly release: number;
    readonly promoted: number | null;
}

interface FirstReceipts {
    readonly closing: number | undefined;
    readonly promoted: number | undefined;
}

// A receiver can observe a message before the sender records send completion.
function computeFirstReceipts(receiver: SendPair, sender: string, window: ReceiptWindow): FirstReceipts {
    let closing: number | undefined;
    let promoted: number | undefined;
    for (const { at, payload } of receiver.agent.receipts) {
        if (
            at >= window.release && at < (receiver.agent.cleanup ?? Infinity) &&
            payload.remotePeerId === sender && isApiJsonObject(payload.roomRef) &&
            matchesFleetRoom(payload, receiver.closing.room)
        ) {
            closing = Math.min(closing ?? at, at);
            if (window.promoted !== null && at >= window.promoted) {
                promoted = Math.min(promoted ?? at, at);
            }
        }
    }
    return { closing, promoted };
}
