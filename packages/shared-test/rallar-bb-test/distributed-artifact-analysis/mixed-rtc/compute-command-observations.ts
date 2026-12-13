import type { JsonComparisonObject } from '../../../json-compare/compare-json-values.ts';

import { decodeTargets, type FleetEvidence, type FleetIndex } from './compute-participants.ts';
import {
    decodeCommand,
    decodeConnection,
    decodeReceipt,
    isJsonObject,
    toMixedStartCommandId
} from './decode-mixed-rtc-evidence.ts';

export interface CommandObservation {
    readonly agentId: string;
    readonly sent: number;
    readonly outboundReceipts: number;
    readonly inboundReceipts: number;
}

interface CommandIdentity {
    readonly agentId: string;
    readonly session: string;
    readonly client: string;
    readonly sent: ReadonlySet<string>;
}

// Only final results can qualify a participant. Commands can explain a missing result.
export function computeCommandObservations(
    evidence: FleetEvidence,
    index: FleetIndex,
    unavailableAgents: readonly string[]
): CommandObservation[] {
    const candidates: CommandIdentity[] = [];
    for (const agentId of unavailableAgents) {
        const commandId = toMixedStartCommandId(evidence.runId, agentId);
        if (evidence.rows.some((row) => isJsonObject(row) && row.commandId === commandId)) {
            continue;
        }
        const candidate = decodeCommands(evidence, agentId);
        if (candidate) {
            candidates.push(candidate);
        }
    }
    const observations: CommandObservation[] = [];
    const clients = new Set([...index.byId.values()].map((agent) => agent.client));
    for (const candidate of candidates) {
        const ambiguous = candidates.some((other) =>
            other !== candidate && (other.session === candidate.session || other.client === candidate.client)
        );
        if (ambiguous || clients.has(candidate.client) || index.bySession.has(candidate.session)) {
            continue;
        }
        observations.push(matchMessages(evidence, index, candidate));
    }
    return observations;
}

function decodeCommands(evidence: FleetEvidence, agentId: string): CommandIdentity | undefined {
    const commands: JsonComparisonObject[] = [];
    for (const row of evidence.events) {
        if (
            !isJsonObject(row) || row.agentId !== agentId || !isJsonObject(row.value) || row.value.kind !== 'result' ||
            row.value.topic !== 'rallar.bb.command.result'
        ) {
            continue;
        }
        if (row.commandId !== 'rtc-absence-connect' && row.commandId !== 'rtc-absence-send-control') {
            continue;
        }
        const payload = row.value.payload;
        if (
            !isJsonObject(payload) || payload.commandId !== row.commandId || row.replayed === true ||
            row.value.replayed === true || payload.replayed === true
        ) {
            return undefined;
        }
        commands.push(payload);
    }
    const connection = decodeConnection(evidence.runId, commands);
    const send = decodeCommand(commands, 'rtc-absence-send-control');
    if (!connection || !send?.ok) {
        return undefined;
    }
    const targets = decodeTargets(send.value, connection.clientId, evidence.runId);
    if (!targets.valid || targets.sent.has(connection.sessionId)) {
        return undefined;
    }
    return { agentId, session: connection.sessionId, client: connection.clientId, sent: targets.sent };
}

function matchMessages(evidence: FleetEvidence, index: FleetIndex, candidate: CommandIdentity): CommandObservation {
    const outbound = new Set<string>();
    const inbound = new Set<string>();
    for (const row of evidence.events) {
        if (!isJsonObject(row) || row.replayed === true) {
            continue;
        }
        const receipt = decodeReceipt(evidence.runId, row.value);
        if (!receipt) {
            continue;
        }
        const { peerId, remotePeerId, actor } = receipt;
        const sender = index.bySession.get(remotePeerId);
        const receiver = index.bySession.get(peerId);
        if (
            receiver && receiver.id === row.agentId && remotePeerId === candidate.session &&
            actor === candidate.client && candidate.sent.has(peerId)
        ) {
            outbound.add(peerId);
        }
        if (
            sender && sender.client === actor && row.agentId === candidate.agentId && peerId === candidate.session &&
            sender.sent.has(peerId)
        ) {
            inbound.add(remotePeerId);
        }
    }
    return {
        agentId: candidate.agentId,
        sent: candidate.sent.size,
        outboundReceipts: outbound.size,
        inboundReceipts: inbound.size
    };
}
