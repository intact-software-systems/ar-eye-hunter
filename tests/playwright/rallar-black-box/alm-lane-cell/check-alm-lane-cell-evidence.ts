import type { AlmConformanceRole } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import {
    toAlmConformanceRoleRecipe,
    type AlmConformanceScenario
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import {
    assessAlmConformanceIdentity,
    hasAlmIdentityEvidence,
    type AlmConformanceIdentityParticipant
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-conformance-identity.ts';
import { assessAlmLayoutHeld } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-layout-held.ts';
import {
    assessAlmUnconfirmedReceiptRole,
    toAlmUnconfirmedReceiptRole
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-unconfirmed-receipt-role.ts';
import { parseControlClientMessage } from '../../../../packages/shared-test/rallar-bb-test/control-protocol.ts';
import type { ControlRunSnapshot } from '../../../../packages/shared-test/rallar-bb-test/control-snapshots.ts';
import type { AgentRun } from '../full-stack-agent-run.ts';
import type { RecipeRunOutcome, TwoAgentRun, TwoAgentRunParticipant } from '../full-stack-helpers.ts';

/** One thing a cell claims of its run once its recipes ended: it holds where `actual` equals `expected`. */
export interface AlmLaneCellClaim {
    readonly claim: string;
    readonly actual: boolean | number | readonly string[];
    readonly expected: boolean | number | readonly string[];
}

/** Takes each claim of a cell, held or not: the lane asserts it softly, a caller that only records keeps it. */
export type AlmLaneCellCheck = (claim: AlmLaneCellClaim) => void;

export interface ScenarioRoleEvidence {
    readonly role: AlmConformanceRole;
    readonly agent: TwoAgentRunParticipant;
    readonly outcome: RecipeRunOutcome;
}

export interface CheckedScenarioEvidence {
    readonly evidence: readonly ScenarioRoleEvidence[];
    readonly check: AlmLaneCellCheck;
}

/** The identity rules and the unconfirmed-role receipt check, each selected by the sender recipe's metadata. */
export async function checkScenarioEvidence(
    run: AgentRun,
    scenario: AlmConformanceScenario,
    { evidence, check }: CheckedScenarioEvidence
): Promise<void> {
    if (hasAlmIdentityEvidence(scenario.sender)) {
        await checkScenarioIdentity(run, scenario, { evidence, check });
    }
    const unconfirmedRole = toAlmUnconfirmedReceiptRole(scenario.sender);
    if (unconfirmedRole !== undefined) {
        await checkUnconfirmedReceiptRole(run, scenario, { evidence, check, unconfirmedRole });
    }
}

/** No receipt of the cell may confirm the role its sender's recipe names. */
async function checkUnconfirmedReceiptRole(
    run: AgentRun,
    scenario: AlmConformanceScenario,
    unconfirmed: CheckedScenarioEvidence & Readonly<{ unconfirmedRole: AlmConformanceRole; }>
): Promise<void> {
    const participants = toIdentityParticipants(await run.readSnapshot(), scenario, unconfirmed.evidence);
    const issues = assessAlmUnconfirmedReceiptRole({
        runId: run.runId,
        sender: requireRoleParticipant(participants, 'sender'),
        unconfirmed: requireRoleParticipant(participants, unconfirmed.unconfirmedRole)
    });
    unconfirmed.check({
        claim: `${scenario.scenarioKey}: no receipt confirms the ${unconfirmed.unconfirmedRole}`,
        actual: issues,
        expected: []
    });
}

function requireRoleParticipant(
    participants: readonly AlmConformanceIdentityParticipant[],
    role: AlmConformanceRole
): AlmConformanceIdentityParticipant {
    const participant = participants.find((candidate) => candidate.role === role);
    if (participant === undefined) {
        throw new Error(`The run recorded no participant for ${role}.`);
    }
    return participant;
}

export async function checkScenarioIdentity(
    run: TwoAgentRun,
    scenario: AlmConformanceScenario,
    { evidence, check }: CheckedScenarioEvidence
): Promise<void> {
    const participants = toIdentityParticipants(await run.readSnapshot(), scenario, evidence);
    const issues = [
        ...assessAlmConformanceIdentity({ runId: run.runId, roles: scenario.roles, participants }),
        ...assessAlmLayoutHeld(participants)
    ];
    check({ claim: 'ALM actual identity evidence for every declared role', actual: issues, expected: [] });
}

/** Each declared role's recipe joined to the result envelope its run recorded in the control snapshot. */
function toIdentityParticipants(
    snapshot: ControlRunSnapshot,
    scenario: AlmConformanceScenario,
    evidence: readonly ScenarioRoleEvidence[]
): readonly AlmConformanceIdentityParticipant[] {
    return evidence.flatMap(({ role, agent, outcome }) => {
        const recipe = toAlmConformanceRoleRecipe(scenario, role);
        const recorded = snapshot.results.find((result) => result.commandId === outcome.commandId);
        const decoded = parseControlClientMessage(recorded);
        return recipe === undefined ? [] : [{
            role,
            agentId: agent.agentId,
            recipe,
            commandId: outcome.commandId,
            result: decoded.ok && decoded.envelope.kind === 'result' ? decoded.envelope : undefined
        }];
    });
}
