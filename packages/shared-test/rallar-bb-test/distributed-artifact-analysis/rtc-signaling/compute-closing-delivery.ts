import { isApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import { matchesFleetRoom } from '../mixed-rtc/decode-fleet-formation-diagnostic.ts';
import type { SendPair } from './compute-rtc-layout-report.ts';

export interface ClosingDelivery {
    readonly desiredEdges: number;
    readonly sentEdges: number;
    readonly receivedEdges: number;
    readonly allReceivedMs: number | null;
}

export function computeClosingDelivery(pairs: readonly SendPair[], promoted: number): ClosingDelivery {
    const received: number[] = [];
    const owners = indexSessions(pairs);
    let desiredEdges = 0;
    let sentEdges = 0;
    for (const pair of pairs) {
        const [sender] = pair.agent.sessions;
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
            const at = firstReceipt(receiver, sender, pair.agent.closingLayout, promoted);
            if (at !== undefined) {
                received.push(at);
            }
        }
    }
    return {
        desiredEdges,
        sentEdges,
        receivedEdges: received.length,
        allReceivedMs: desiredEdges > 0 && received.length === desiredEdges ? Math.max(...received) - promoted : null
    };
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

// A receiver can observe a message before the sender records send completion.
function firstReceipt(receiver: SendPair, sender: string, release: number | undefined, promoted: number) {
    if (release === undefined) {
        return undefined;
    }
    let earliest: number | undefined;
    for (const { at, payload } of receiver.agent.receipts) {
        if (
            at >= Math.max(release, promoted) && at < (receiver.agent.cleanup ?? Infinity) &&
            payload.remotePeerId === sender && isApiJsonObject(payload.roomRef) &&
            matchesFleetRoom(payload, receiver.closing.room)
        ) {
            earliest = Math.min(earliest ?? at, at);
        }
    }
    return earliest;
}
