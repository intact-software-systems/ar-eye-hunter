import type { EnduranceObservation } from './compute-convergence.ts';

export interface ProbeResult {
    readonly observer: EnduranceObservation;
    readonly sent: boolean;
    readonly receipts: readonly string[] | undefined;
}

interface ProbeDelivery {
    readonly expected: number;
    readonly received: number;
    readonly missing: number;
    readonly missingLinks: readonly { from: string | null; to: string; }[];
    readonly duplicates: number;
    readonly unexpected: number;
    readonly unreadable: readonly string[];
    readonly failedSenders: readonly string[];
    readonly mismatchedReceivers: readonly string[];
    readonly passed: boolean;
}

// The layout gate established reciprocity before this round. Every desired neighbour
// must therefore appear exactly once as a sender at this receiver.
export function computeProbeDelivery(results: readonly ProbeResult[]): ProbeDelivery {
    let expected = 0;
    let received = 0;
    let duplicates = 0;
    let unexpected = 0;
    const failedSenders: string[] = [];
    const mismatchedReceivers: string[] = [];
    const unreadable: string[] = [];
    const missingLinks: { from: string | null; to: string; }[] = [];
    const labels = new Map(results.map(({ observer }) => [observer.sessionId, observer.agentId]));
    for (const { observer, sent, receipts } of results) {
        const { agentId, desiredPeerIds } = observer;
        if (!sent) {
            failedSenders.push(agentId);
        }
        if (!receipts) {
            unreadable.push(agentId);
        }
        const pending = new Set(desiredPeerIds);
        expected += desiredPeerIds.length;
        const seen = new Set<string>();
        for (const sender of receipts ?? []) {
            if (seen.has(sender)) {
                duplicates++;
            }
            else if (pending.delete(sender)) {
                received++;
            }
            else {
                unexpected++;
            }
            seen.add(sender);
        }
        if (pending.size || receipts?.length !== desiredPeerIds.length) {
            mismatchedReceivers.push(agentId);
        }
        for (const session of pending) {
            missingLinks.push({ from: labels.get(session) ?? null, to: agentId });
        }
    }
    return {
        expected,
        received,
        missing: missingLinks.length,
        missingLinks,
        duplicates,
        unexpected,
        unreadable,
        failedSenders,
        mismatchedReceivers,
        passed: expected > 0 && !failedSenders.length && !mismatchedReceivers.length
    };
}
