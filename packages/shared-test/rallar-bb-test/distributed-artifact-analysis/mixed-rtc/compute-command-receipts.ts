import type { JsonComparisonObject } from '../../../json-compare/compare-json-values.ts';

import type { FleetEvidence, FleetIndex } from './compute-participants.ts';
import { matchesIfRecorded, type FleetChildScope } from './decode-fleet-command-envelope.ts';
import { decodeReceipt, isJsonObject, toMixedStartCommandId } from './decode-mixed-rtc-evidence.ts';

export interface CommandPeer {
    readonly agentId: string;
    readonly session: string;
    readonly client: string;
    readonly runtime: FleetChildScope['runtime'];
    readonly sent: ReadonlySet<string> | undefined;
}

export interface CommandReceipts {
    readonly outboundReceipts: number;
    readonly inboundReceipts: number;
    readonly commandPeerReceipts: { readonly outbound: number; readonly inbound: number; };
}

interface Delivery {
    readonly sender: CommandPeer;
    readonly receiver: CommandPeer;
}

// The diagnostic index is separate so a command identity cannot complete a delivery proof.
export function computeCommandReceipts(
    evidence: FleetEvidence,
    index: FleetIndex,
    commands: readonly CommandPeer[]
): Map<string, CommandReceipts> {
    if (!commands.length) {
        return new Map();
    }
    const peers = new Map(commands.map((peer) => [peer.session, peer]));
    for (const agent of index.byId.values()) {
        const ambiguous = index.connections.some((other) =>
            other !== agent && (other.session === agent.session || other.client === agent.client)
        );
        if (agent.scopedConnection && !ambiguous) {
            peers.set(agent.session, {
                agentId: agent.id,
                session: agent.session,
                client: agent.client,
                runtime: agent.scopedConnection.runtime,
                sent: agent.verifiedSend ? agent.sent : undefined
            });
        }
    }
    const deliveries = new Map<string, Delivery | undefined>();
    for (const row of evidence.events) {
        if (!isJsonObject(row)) {
            continue;
        }
        const receipt = decodeReceipt(evidence.runId, row.value, row);
        if (!receipt) {
            continue;
        }
        const sender = peers.get(receipt.remotePeerId);
        const receiver = peers.get(receipt.peerId);
        if (
            !sender || !receiver || sender === receiver ||
            (index.byId.has(sender.agentId) && index.byId.has(receiver.agentId)) ||
            sender.client !== receipt.actor || !sender.sent?.has(receiver.session) ||
            !matchesReceiver(row, receiver, evidence.runId)
        ) {
            continue;
        }
        const key = sender.agentId + '>' + receiver.agentId;
        deliveries.set(key, deliveries.has(key) ? undefined : { sender, receiver });
    }
    const counts = new Map<string, CommandReceipts>();
    for (const peer of commands) {
        const outbound = [...deliveries.values()].filter((edge) => edge?.sender === peer);
        const inbound = [...deliveries.values()].filter((edge) => edge?.receiver === peer);
        counts.set(peer.agentId, {
            outboundReceipts: outbound.length,
            inboundReceipts: inbound.length,
            commandPeerReceipts: {
                outbound: outbound.filter((edge) => edge && !index.byId.has(edge.receiver.agentId)).length,
                inbound: inbound.filter((edge) => edge && !index.byId.has(edge.sender.agentId)).length
            }
        });
    }
    return counts;
}

function matchesReceiver(row: JsonComparisonObject, receiver: CommandPeer, runId: string): boolean {
    const event = row.value;
    if (row.agentId !== receiver.agentId || !isJsonObject(event) || !isJsonObject(event.payload)) {
        return false;
    }
    const rootCommandId = toMixedStartCommandId(runId, receiver.agentId);
    for (const record of [row, event, event.payload]) {
        if (
            !matchesIfRecorded(record.runId, runId) || !matchesIfRecorded(record.agentId, receiver.agentId) ||
            !matchesIfRecorded(record.rootCommandId, rootCommandId)
        ) {
            return false;
        }
    }
    const { control, history } = event;
    if (
        control !== undefined &&
        (!isJsonObject(control) || control.runId !== runId || control.agentId !== receiver.agentId ||
            control.rootCommandId !== rootCommandId)
    ) {
        return false;
    }
    return !receiver.runtime || history === undefined ||
        (isJsonObject(history) && history.runtimeId === receiver.runtime.runtimeId &&
            history.generation === receiver.runtime.generation);
}
