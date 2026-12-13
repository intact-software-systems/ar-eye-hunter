import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';

import { decodeTargets, type FleetEvidence, type FleetIndex } from './compute-participants.ts';
import {
    decodeFleetCommands,
    FLEET_COMMANDS,
    type FleetCommandId,
    type FleetCommandResult
} from './decode-fleet-commands.ts';
import { matchesFleetRoom } from './decode-fleet-formation-diagnostic.ts';
import { decodeConnection, decodeReceipt, isJsonObject, toMixedStartCommandId } from './decode-mixed-rtc-evidence.ts';
import { mixedRtcRoomScope } from './mixed-rtc-pair.ts';

export interface CommandObservation {
    readonly agentId: string;
    readonly steps: readonly CommandStep[];
    readonly sent: number;
    readonly outboundReceipts: number;
    readonly inboundReceipts: number;
}

interface CommandStep {
    readonly commandId: FleetCommandId;
    readonly status: FleetCommandResult['status'] | 'missing';
}

interface CommandCandidate {
    readonly agentId: string;
    readonly results: ReadonlyMap<FleetCommandId, FleetCommandResult>;
    readonly connection: ReturnType<typeof decodeConnection>;
}

interface CommandIdentity {
    readonly runId: string;
    readonly agentId: string;
    readonly session: string;
    readonly client: string;
    readonly sent: ReadonlySet<string>;
}

// Only final results can qualify a participant. Commands describe an absent start, never replace an invalid one.
export function computeCommandObservations(
    evidence: FleetEvidence,
    index: FleetIndex,
    unavailableAgents: readonly string[]
): CommandObservation[] {
    const candidates: CommandCandidate[] = [];
    for (const agentId of unavailableAgents) {
        const commandId = toMixedStartCommandId(evidence.runId, agentId);
        if (evidence.rows.some((row) => isJsonObject(row) && row.commandId === commandId)) {
            continue;
        }
        const results = decodeFleetCommands(evidence, agentId);
        const connect = results.get('rtc-absence-connect');
        const connection = connect?.status === 'success'
            ? decodeConnection(evidence.runId, [connect.payload])
            : undefined;
        candidates.push({ agentId, results, connection });
    }
    const observations: CommandObservation[] = [];
    const clients = new Set([...index.byId.values()].map((agent) => agent.client));
    for (const candidate of candidates) {
        const { connection } = candidate;
        const ambiguous = connection &&
            (clients.has(connection.clientId) || index.bySession.has(connection.sessionId) ||
                candidates.some((other) =>
                    other !== candidate && (other.connection?.sessionId === connection.sessionId ||
                        other.connection?.clientId === connection.clientId)
                ));
        observations.push(
            computeObservation(evidence, index, ambiguous ? { ...candidate, connection: undefined } : candidate)
        );
    }
    return observations;
}

function computeObservation(
    evidence: FleetEvidence,
    index: FleetIndex,
    candidate: CommandCandidate
): CommandObservation {
    const { agentId, results, connection } = candidate;
    const send = results.get('rtc-absence-send-control');
    const targets = connection && send?.status === 'success'
        ? decodeTargets(send.value, connection.clientId, evidence.runId)
        : undefined;
    const sent = connection && targets?.valid && targets.consistent && !targets.sent.has(connection.sessionId)
        ? targets.sent
        : new Set<string>();
    const identity = connection
        ? { agentId, runId: evidence.runId, session: connection.sessionId, client: connection.clientId, sent }
        : undefined;
    const steps = FLEET_COMMANDS.map(({ commandId }) => ({
        commandId,
        status: computeStepStatus(commandId, results.get(commandId), identity)
    }));
    const receipts = identity ? matchMessages(evidence, index, identity) : { outboundReceipts: 0, inboundReceipts: 0 };
    return { agentId, steps, sent: sent.size, ...receipts };
}

function computeStepStatus(
    commandId: FleetCommandId,
    result: FleetCommandResult | undefined,
    identity: CommandIdentity | undefined
): CommandStep['status'] {
    if (!result) {
        return 'missing';
    }
    if (!identity) {
        return commandId === 'rtc-absence-connect' && result.status === 'failed' ? 'failed' : 'ambiguous';
    }
    if (result.status !== 'success') {
        return result.status;
    }
    return matchesSuccessfulStep(commandId, result.value, identity) ? 'success' : 'ambiguous';
}

function matchesSuccessfulStep(
    commandId: FleetCommandId,
    value: JsonComparisonObject,
    identity: CommandIdentity
): boolean {
    switch (commandId) {
        case 'rtc-absence-connect':
            return true;
        case 'mixed-settle':
            return value.commandId === commandId && value.iterations === 11 && value.childResultCount === 11 &&
                value.passed === 11 && value.failed === 0 && value.cancelled === false;
        case 'rtc-absence-send-control':
            return identity.sent.size > 0;
        case 'rtc-absence-positive-control': {
            const receipt = decodeCommandReceipt(identity.runId, value.event);
            return value.matched === true && value.absent === undefined && receipt?.peerId === identity.session &&
                receipt.remotePeerId !== identity.session && receipt.actor !== identity.client &&
                receipt.actor.trim().length > 0;
        }
        case 'rtc-absence-no-leak-probe':
        case 'rtc-absence-no-send-failures':
            return value.matched === false && value.absent === true && value.event === undefined;
        case 'rtc-absence-stats':
            return Number.isSafeInteger(value.atEpochMs) && isJsonObject(value.counters) &&
                Number.isSafeInteger(value.counters.commands);
    }
}

function decodeCommandReceipt(runId: string, event: JsonValue | undefined) {
    const roomRef = { ...mixedRtcRoomScope, groupId: runId };
    if (
        !isJsonObject(event) || !isJsonObject(event.payload) || event.replayed === true ||
        event.payload.replayed === true ||
        !matchesFleetRoom(event, roomRef) || !matchesFleetRoom(event.payload, roomRef)
    ) {
        return undefined;
    }
    return decodeReceipt(runId, event);
}

function matchMessages(
    evidence: FleetEvidence,
    index: FleetIndex,
    candidate: CommandIdentity
): Pick<CommandObservation, 'outboundReceipts' | 'inboundReceipts'> {
    const outbound = new Set<string>();
    const inbound = new Set<string>();
    for (const row of evidence.events) {
        if (!isJsonObject(row) || row.replayed === true) {
            continue;
        }
        const receipt = decodeCommandReceipt(evidence.runId, row.value);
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
        outboundReceipts: outbound.size,
        inboundReceipts: inbound.size
    };
}
