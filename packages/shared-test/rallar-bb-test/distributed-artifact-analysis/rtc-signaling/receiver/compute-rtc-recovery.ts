import { computeDurationSummary, type DurationSummary } from '../../mixed-rtc/timing/compute-duration-summary.ts';
import type { AgentObservations } from '../read-rtc-teardown-observations.ts';
import type { BrowserSocketSnapshot } from './compute-socket-closures.ts';

interface RecoveryAgent {
    readonly sockets: readonly BrowserSocketSnapshot[];
    readonly observations: Pick<AgentObservations, 'sessions' | 'openingReceipt' | 'receipts'> | undefined;
}

interface RecoveryInput {
    readonly agents: readonly RecoveryAgent[];
    readonly shutdownAtEpochMs: number | null;
    readonly spawnAtEpochMs: number | null;
    readonly firstCleanupAtEpochMs: number | null;
}

interface RecoveryReport {
    readonly agents: number;
    readonly closed1012: number;
    readonly reopened: number;
    readonly bidirectional: number;
    readonly oneObservedSession: number;
    readonly freshReceipts: number;
    readonly recovered: number;
    readonly closeToOpenMs: DurationSummary;
    readonly openToReceiptMs: DurationSummary;
}

// Browser timestamps and the controller journal share the local fleet clock.
// A surviving data channel can deliver the closing receipt even if the WebSocket never recovers.
export function computeRtcRecovery(input: RecoveryInput): RecoveryReport | null {
    const { agents, shutdownAtEpochMs: shutdown, spawnAtEpochMs: spawn, firstCleanupAtEpochMs: cutoff } = input;
    if (shutdown === null || spawn === null || cutoff === null || !(shutdown <= spawn && spawn < cutoff)) {
        return null;
    }
    const reconnects: number[] = [];
    const receipts: number[] = [];
    let closed1012 = 0;
    let bidirectional = 0;
    let oneObservedSession = 0;
    let recovered = 0;
    for (const { sockets, observations } of agents) {
        const closed = sockets.find((socket) =>
            socket.code === 1012 && socket.wasClean && socket.closeRequestedAtEpochMs === null &&
            socket.openedAtEpochMs !== null && socket.openedAtEpochMs < shutdown &&
            socket.closedAtEpochMs !== null && socket.closedAtEpochMs >= shutdown && socket.closedAtEpochMs < cutoff
        )?.closedAtEpochMs;
        if (closed == null) {
            continue;
        }
        closed1012++;
        const replacement = sockets.find((socket) =>
            socket.createdAtEpochMs >= closed && socket.openedAtEpochMs !== null &&
            socket.openedAtEpochMs >= Math.max(spawn, socket.createdAtEpochMs) && socket.openedAtEpochMs < cutoff &&
            (socket.closedAtEpochMs === null || socket.closedAtEpochMs >= cutoff) &&
            (socket.closeRequestedAtEpochMs === null || socket.closeRequestedAtEpochMs >= cutoff)
        );
        if (!replacement || replacement.openedAtEpochMs === null) {
            continue;
        }
        const opened = replacement.openedAtEpochMs;
        reconnects.push(opened - closed);
        const active = (at: number) => at >= opened && at < cutoff;
        const exchanged = replacement.sent.some(active) && replacement.received.some(active);
        const singleSession = observations?.sessions.size === 1;
        bidirectional += Number(exchanged);
        oneObservedSession += Number(singleSession);
        const receipt = observations?.receipts.find(({ at }) => at > opened && at < cutoff);
        if (receipt) {
            receipts.push(receipt.at - opened);
            if (exchanged && singleSession && observations.openingReceipt) {
                recovered++;
            }
        }
    }
    return {
        agents: agents.length,
        closed1012,
        reopened: reconnects.length,
        bidirectional,
        oneObservedSession,
        freshReceipts: receipts.length,
        recovered,
        closeToOpenMs: computeDurationSummary(reconnects),
        openToReceiptMs: computeDurationSummary(receipts)
    };
}
