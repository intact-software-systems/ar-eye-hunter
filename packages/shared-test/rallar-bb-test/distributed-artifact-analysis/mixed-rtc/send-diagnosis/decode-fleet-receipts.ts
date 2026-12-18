import { Either } from '../../../../../shared/resilience/Either.ts';

import type { JsonComparisonObject, JsonValue } from '../../../../json-compare/compare-json-values.ts';
import {
    isClosedRecord,
    isNonnegativeInteger
} from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import { computeMixedFleet } from '../compute-mixed-fleet.ts';
import { isJsonObject } from '../decode-mixed-rtc-evidence.ts';
import { validateMixedRtcRunId } from '../mixed-rtc-pair.ts';
import {
    computeFleetDiagnosis,
    type FleetAgentOutcomes,
    type FleetDiagnosis
} from './compute-fleet-diagnosis.ts';
import { toFleetSelectionRoom, type FleetSelectionEvidence } from './compute-fleet-selection.ts';

export function decodeFleetReceipts(artifact: JsonValue): Either<string, FleetDiagnosis> {
    if (
        !isJsonObject(artifact) || typeof artifact.runId !== 'string' || validateMixedRtcRunId(artifact.runId).length ||
        !Array.isArray(artifact.agents) || !Array.isArray(artifact.unavailableAgents) ||
        artifact.ready !== artifact.agents.length ||
        artifact.planned !== artifact.ready + artifact.unavailableAgents.length
    ) {
        return Either.ofLeft('Invalid fleet receipts');
    }

    const agents: FleetAgentOutcomes[] = [];
    const labels = [...artifact.unavailableAgents];
    for (const agent of artifact.agents) {
        if (!isJsonObject(agent) || typeof agent.agentId !== 'string') {
            return Either.ofLeft('Invalid fleet agent');
        }
        const outcomes = decodeAgentOutcomes(agent);
        if (!outcomes) {
            return Either.ofLeft('Invalid fleet agent outcomes');
        }
        agents.push(outcomes);
        labels.push(agent.agentId);
    }

    const github = labels.filter((label) => typeof label === 'string' && label.startsWith('github-')).length;
    const fleet = computeMixedFleet(String(github), String(labels.length - github));
    if (!fleet || ![...fleet.roster.github, ...fleet.roster.cloudflare].every((id) => labels.includes(id))) {
        return Either.ofLeft('Invalid fleet roster');
    }
    return Either.ofRight(computeFleetDiagnosis(agents, labels.length));
}

function decodeAgentOutcomes(agent: JsonComparisonObject): FleetAgentOutcomes | undefined {
    const { targets, withoutResult, notSent, sentWithoutReceipt, noPeers } = agent;
    if (
        !isNonnegativeInteger(targets) || !isNonnegativeInteger(withoutResult) ||
        !isNonnegativeInteger(notSent) || !isNonnegativeInteger(sentWithoutReceipt) ||
        typeof noPeers !== 'boolean' || (noPeers && withoutResult !== targets) ||
        withoutResult + notSent + sentWithoutReceipt > targets
    ) {
        return undefined;
    }
    const formation = decodeFormationAgreement(agent.formation, targets, withoutResult);
    if (!formation) {
        return undefined;
    }
    const evidence = decodeSelectionEvidence(agent, targets, withoutResult);
    return evidence
        ? { noPeers, targets, withoutResult, notSent, sentWithoutReceipt, formation, ...evidence }
        : undefined;
}

function decodeSelectionEvidence(
    agent: JsonComparisonObject,
    targets: number,
    withoutResult: number
): FleetSelectionEvidence | undefined {
    const coverage = targets - withoutResult;
    if (agent.selection === undefined && agent.selectedResults === undefined) {
        return {
            selectedResults: coverage,
            selection: {
                status: 'missing',
                room: undefined,
                omissions: { ready: 0, desiredNotReady: 0, outsideDesired: 0, unknownSelection: withoutResult }
            }
        };
    }
    const { selectedResults } = agent;
    const selection = decodeSelectionSummary(agent.selection, withoutResult, targets);
    if (selection?.status === 'observed' && agent.noPeers !== (coverage === 0)) {
        return undefined;
    }
    if (!selection || (selectedResults === null ? selection.status !== 'invalid' : selectedResults !== coverage)) {
        return undefined;
    }
    return { selectedResults: selectedResults === null ? null : coverage, selection };
}

function decodeSelectionSummary(
    value: JsonValue | undefined,
    withoutResult: number,
    targets: number
): FleetSelectionEvidence['selection'] | undefined {
    if (!isJsonObject(value) || !isJsonObject(value.omissions)) {
        return undefined;
    }
    const { status } = value;
    const { ready, desiredNotReady, outsideDesired, unknownSelection } = value.omissions;
    if (
        (status !== 'observed' && status !== 'missing' && status !== 'invalid') ||
        !isNonnegativeInteger(ready) || !isNonnegativeInteger(desiredNotReady) ||
        !isNonnegativeInteger(outsideDesired) || !isNonnegativeInteger(unknownSelection) ||
        ready + desiredNotReady + outsideDesired + unknownSelection !== withoutResult ||
        unknownSelection !== (status === 'observed' ? 0 : withoutResult)
    ) {
        return undefined;
    }
    const omissions = { ready, desiredNotReady, outsideDesired, unknownSelection };
    const snapshot = value.room;
    if (snapshot === undefined) {
        return { status, room: undefined, omissions };
    }
    if (
        status !== 'observed' || !isJsonObject(snapshot) ||
        !isClosedRecord(snapshot, [
            'source',
            'state',
            'desiredPeers',
            'readyPeers',
            'readiness',
            'acceptedLayoutIdentity'
        ])
    ) {
        return undefined;
    }
    const room = toFleetSelectionRoom({
        source: snapshot.source,
        targets,
        state: snapshot.state,
        acceptedLayoutIdentity: snapshot.acceptedLayoutIdentity,
        desiredPeers: snapshot.desiredPeers,
        readyPeers: snapshot.readyPeers
    });
    if (
        !room || room.readiness !== snapshot.readiness ||
        ready > room.readyPeers || desiredNotReady > room.desiredPeers - room.readyPeers
    ) {
        return undefined;
    }
    return { status, room, omissions };
}

function decodeFormationAgreement(
    value: JsonValue | undefined,
    targets: number,
    withoutResult: number
): FleetAgentOutcomes['formation'] | undefined {
    if (!isJsonObject(value)) {
        return undefined;
    }
    if (value.status === 'unknown') {
        return { status: 'unknown' };
    }
    const {
        observationAgeMs,
        withoutResultOutsideDesired,
        withoutResultInDesired,
        declaredOutsideDesired,
        omissionsMatchOutsideDesired
    } = value;
    if (
        value.status !== 'observed' || !isNonnegativeInteger(observationAgeMs) ||
        !isNonnegativeInteger(withoutResultOutsideDesired) || !isNonnegativeInteger(withoutResultInDesired) ||
        !isNonnegativeInteger(declaredOutsideDesired) || withoutResultOutsideDesired > declaredOutsideDesired ||
        withoutResultInDesired > targets - declaredOutsideDesired ||
        withoutResultInDesired + withoutResultOutsideDesired !== withoutResult ||
        omissionsMatchOutsideDesired !==
            (withoutResultInDesired === 0 && withoutResultOutsideDesired === declaredOutsideDesired)
    ) {
        return undefined;
    }
    return { status: 'observed', observationAgeMs, withoutResultOutsideDesired, omissionsMatchOutsideDesired };
}
