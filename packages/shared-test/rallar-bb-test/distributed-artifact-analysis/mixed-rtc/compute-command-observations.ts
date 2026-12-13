import type { JsonComparisonObject } from '../../../json-compare/compare-json-values.ts';

import { computeCommandReceipts, type CommandPeer, type CommandReceipts } from './compute-command-receipts.ts';
import { decodeTargets, type FleetEvidence, type FleetIndex } from './compute-participants.ts';
import { FLEET_COMMANDS, type FleetCommandId } from './decode-fleet-command-envelope.ts';
import {
    decodeFleetCommands,
    type FleetCommandResult,
    type FleetCommands
} from './decode-fleet-commands.ts';
import { decodeConnection, decodeReceipt, isJsonObject, toMixedStartCommandId } from './decode-mixed-rtc-evidence.ts';
import { computeFleetSelection, type FleetSelectionEvidence } from './send-diagnosis/compute-fleet-selection.ts';

export interface CommandObservation extends CommandReceipts {
    readonly agentId: string;
    readonly recipe: FleetCommands['recipe'];
    readonly steps: readonly CommandStep[];
    readonly sent: number;
    readonly send: CommandSend | undefined;
}

interface CommandSend extends FleetSelectionEvidence {
    readonly targets: number;
    readonly withoutResult: number;
    readonly notSent: number;
    readonly noPeers: boolean;
}

interface CommandStep {
    readonly commandId: FleetCommandId;
    readonly status: FleetCommandResult['status'] | 'missing';
}

interface CommandCandidate extends FleetCommands {
    readonly agentId: string;
    readonly identity: CommandIdentity | undefined;
}

interface CommandIdentity extends CommandPeer {
    readonly runId: string;
    readonly send: CommandSend | undefined;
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
        const { results, recipe } = decodeFleetCommands(evidence, agentId);
        candidates.push({ agentId, results, recipe, identity: decodeIdentity(evidence.runId, agentId, results) });
    }
    const identities = candidates.flatMap((candidate) => candidate.identity ? [candidate.identity] : []);
    const trusted = identities.filter((identity) =>
        !index.connections.some((agent) => agent.client === identity.client || agent.session === identity.session) &&
        !identities.some((other) =>
            other !== identity && (other.client === identity.client || other.session === identity.session)
        )
    );
    const receipts = computeCommandReceipts(evidence, index, trusted);
    return candidates.map(({ agentId, recipe, results, identity }) => {
        const peer = identity && trusted.includes(identity) ? identity : undefined;
        const steps = FLEET_COMMANDS.map(({ commandId }) => ({
            commandId,
            status: computeStepStatus(commandId, results.get(commandId), peer)
        }));
        const counts = receipts.get(agentId) ??
            { outboundReceipts: 0, inboundReceipts: 0, commandPeerReceipts: { outbound: 0, inbound: 0 } };
        return { agentId, recipe, steps, sent: peer?.sent?.size ?? 0, send: peer?.send, ...counts };
    });
}

function decodeIdentity(
    runId: string,
    agentId: string,
    results: FleetCommands['results']
): CommandIdentity | undefined {
    const connect = results.get('rtc-absence-connect');
    if (connect?.status !== 'success') {
        return undefined;
    }
    const connection = decodeConnection(runId, [connect.payload]);
    if (!connection?.scoped) {
        return undefined;
    }
    const { sessionId: session, clientId: client } = connection;
    const identity = { runId, agentId, session, client, runtime: connect.runtime, sent: undefined, send: undefined };
    const result = results.get('rtc-absence-send-control');
    if (!result || result.status === 'ambiguous' || !result.value) {
        return identity;
    }
    const targets = decodeTargets(result.value, client, runId);
    const ok = result.status === 'success';
    if (!targets.consistent || targets.commandSucceeded !== ok || targets.peers.includes(session)) {
        return identity;
    }
    const selection = computeFleetSelection({
        runId,
        agentId,
        session,
        targets,
        scoped: true,
        send: { record: result.payload, ok, value: result.value }
    });
    if (!ok && selection.selectedResults === null) {
        return identity;
    }
    const send = {
        ...selection,
        targets: targets.peers.length,
        withoutResult: targets.peers.length - targets.reported.size,
        notSent: targets.notSent,
        noPeers: targets.noPeers
    };
    return { ...identity, sent: ok ? targets.sent : undefined, send };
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
        case 'rtc-absence-stats':
            return true;
        case 'mixed-settle':
            return value.commandId === commandId && value.iterations === 11 && value.childResultCount === 11 &&
                value.passed === 11 && value.failed === 0 && value.cancelled === false;
        case 'rtc-absence-send-control':
            return identity.sent !== undefined;
        case 'rtc-absence-positive-control': {
            const receipt = decodeReceipt(identity.runId, value.event);
            return value.matched === true && value.absent === undefined && receipt?.peerId === identity.session &&
                receipt.remotePeerId !== identity.session && receipt.actor !== identity.client &&
                receipt.actor.trim().length > 0;
        }
        case 'rtc-absence-no-leak-probe':
        case 'rtc-absence-no-send-failures':
            return value.matched === false && value.absent === true && value.event === undefined;
    }
}
