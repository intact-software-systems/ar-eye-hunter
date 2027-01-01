import type { AlmConformanceCarrier } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import type {
    AlmConformanceLaneFamily,
    CreateAlmConformanceRecipesInput
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-scenario-definition.ts';
import {
    createAlmConformanceRecipes,
    type AlmConformanceScenario
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { toAgentRunPrincipalIds, type AgentRun } from '../full-stack-agent-run.ts';
import type { TwoAgentRun } from '../full-stack-helpers.ts';

export interface AlmLaneScenarioSelection
    extends
        Pick<
            CreateAlmConformanceRecipesInput,
            'group' | 'senderConnection' | 'receiverConnection' | 'principalIdsByRole' | 'cellSettle' | 'edgeDelivery'
        > {}

const CONFORMANCE_TYPE_ID = 'alm.conformance';
const CONFORMANCE_DEADLINE_MS = 18_000;

/** The lane's scenarios of the family over the carrier, with the figures and recorders every lane run gives them. */
export function createAlmLaneScenarios(
    selection: AlmLaneScenarioSelection,
    carrier: AlmConformanceCarrier,
    family: AlmConformanceLaneFamily
): readonly AlmConformanceScenario[] {
    return createAlmConformanceRecipes({
        ...selection,
        carrier,
        typeId: CONFORMANCE_TYPE_ID,
        deadlineMs: CONFORMANCE_DEADLINE_MS,
        laneFamilies: [family],
        recoveryOwner: 'record',
        trackBreakListener: 'record'
    });
}

/** A same-context successor is the sender's own principal on a second page of its context. */
export function toAlmLaneRunSelection(run: TwoAgentRun | AgentRun): AlmLaneScenarioSelection {
    return {
        group: run.group,
        senderConnection: run.sender.connection,
        receiverConnection: run.receiver.connection,
        principalIdsByRole: 'agents' in run ? toAgentRunPrincipalIds(run) : {
            sender: run.sender.principalId,
            successor: run.sender.principalId,
            receiver: run.receiver.principalId
        }
    };
}
