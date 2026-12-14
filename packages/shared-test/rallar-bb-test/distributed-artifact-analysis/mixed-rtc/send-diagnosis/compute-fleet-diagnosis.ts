import type { FleetFormationAgreement } from '../compute-fleet-formation.ts';
import { computeSendLayouts, type SendLayouts } from '../qualification/compute-layout-agreement.ts';
import type { FleetSelectionEvidence, FleetSelectionRoom } from './compute-fleet-selection.ts';

export interface FleetAgentOutcomes extends FleetSelectionEvidence {
    readonly noPeers: boolean;
    readonly targets: number;
    readonly withoutResult: number;
    readonly notSent: number;
    readonly sentWithoutReceipt: number;
    readonly formation: FleetFormationAgreement | { readonly status: 'unknown'; };
}

type ReadinessCounts = Readonly<Record<FleetSelectionRoom['readiness'] | 'unknown-room', number>>;

export interface FleetDiagnosis {
    readonly sendLayouts: SendLayouts;
    readonly sendReadiness: ReadinessCounts;
    readonly noPeersReadiness: ReadinessCounts;
    readonly targets: number;
    readonly selectedResults: number;
    readonly invalidResultAgents: number;
    readonly withoutResult: number;
    readonly notSent: number;
    readonly sentWithoutReceipt: number;
    readonly affectedAgents: number;
    readonly selectionAgents: Readonly<Record<FleetSelectionEvidence['selection']['status'], number>>;
    readonly omissions: FleetSelectionEvidence['selection']['omissions'];
    readonly formation: {
        readonly observedAgents: number;
        readonly matchingAgents: number;
        readonly withoutResultOutsideDesired: number;
        readonly minAgeMs: number | null;
        readonly maxAgeMs: number | null;
    };
    readonly fleetFormationAgeMs: { readonly min: number; readonly max: number; } | null;
}

export function computeFleetDiagnosis(agents: readonly FleetAgentOutcomes[], planned = agents.length): FleetDiagnosis {
    const affected = agents.filter((agent) => agent.withoutResult > 0);
    const selectionAgents = { observed: 0, missing: 0, invalid: 0 };
    const omissions = { ready: 0, desiredNotReady: 0, outsideDesired: 0, unknownSelection: 0 };
    const ages: number[] = [];
    for (const { selection, formation } of agents) {
        selectionAgents[selection.status]++;
        omissions.ready += selection.omissions.ready;
        omissions.desiredNotReady += selection.omissions.desiredNotReady;
        omissions.outsideDesired += selection.omissions.outsideDesired;
        omissions.unknownSelection += selection.omissions.unknownSelection;
        if (formation.status === 'observed') {
            ages.push(formation.observationAgeMs);
        }
    }
    const identities = agents.map(({ selection }) => selection.room?.acceptedLayoutIdentity);
    return {
        sendLayouts: computeSendLayouts(identities, planned),
        targets: agents.reduce((total, agent) => total + agent.targets, 0),
        selectedResults: agents.reduce((total, agent) => total + (agent.selectedResults ?? 0), 0),
        invalidResultAgents: agents.filter((agent) => agent.selectedResults === null).length,
        withoutResult: agents.reduce((total, agent) => total + agent.withoutResult, 0),
        notSent: agents.reduce((total, agent) => total + agent.notSent, 0),
        sentWithoutReceipt: agents.reduce((total, agent) => total + agent.sentWithoutReceipt, 0),
        affectedAgents: affected.length,
        selectionAgents,
        sendReadiness: computeReadinessCounts(agents),
        noPeersReadiness: computeReadinessCounts(agents.filter((agent) => agent.noPeers)),
        omissions,
        formation: computeAffectedFormation(affected),
        fleetFormationAgeMs: ages.length ? { min: Math.min(...ages), max: Math.max(...ages) } : null
    };
}

function computeReadinessCounts(agents: readonly FleetAgentOutcomes[]): ReadinessCounts {
    const counts = { 'empty-desired': 0, 'none-ready': 0, 'partially-ready': 0, 'fully-ready': 0, 'unknown-room': 0 };
    for (const { selection } of agents) {
        counts[selection.room?.readiness ?? 'unknown-room']++;
    }
    return counts;
}

function computeAffectedFormation(affected: readonly FleetAgentOutcomes[]): FleetDiagnosis['formation'] {
    const snapshots = affected.flatMap(({ formation }) => formation.status === 'observed' ? [formation] : []);
    const ages = snapshots.map((snapshot) => snapshot.observationAgeMs);
    return {
        observedAgents: snapshots.length,
        matchingAgents: snapshots.filter((snapshot) => snapshot.omissionsMatchOutsideDesired).length,
        withoutResultOutsideDesired: snapshots.reduce((sum, snapshot) => sum + snapshot.withoutResultOutsideDesired, 0),
        minAgeMs: ages.length ? Math.min(...ages) : null,
        maxAgeMs: ages.length ? Math.max(...ages) : null
    };
}
