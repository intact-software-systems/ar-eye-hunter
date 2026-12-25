import type { Frame } from '@playwright/test';

import type { AlmConformanceRole } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import { toAlmReloadCheckpoints } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-reload-pair.ts';
import {
    toAlmConformanceRoleRecipe,
    type AlmConformanceScenario
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { hasAlmIdentityEvidence } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-conformance-identity.ts';
import type { RallarBlackBoxTestRecipe } from '../../../../packages/shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { runRecipesOnAgents, type AgentRun } from '../full-stack-agent-run.ts';
import {
    runRecipePairOnTwoAgents,
    type RecipePairOutcome,
    type RecipeRunOutcome,
    type TwoAgentRun,
    type TwoAgentRunParticipant
} from '../full-stack-helpers.ts';
import type { CellRoleRoot } from '../wait-out-failed-cell-sends.ts';
import {
    checkScenarioEvidence,
    checkScenarioIdentity,
    type AlmLaneCellCheck
} from './check-alm-lane-cell-evidence.ts';

/** A recipe's outcome under the name a scenario's failure message gives it: its role, or its role's continuation. */
interface LabelledRecipeRunOutcome {
    readonly label: string;
    readonly outcome: RecipeRunOutcome;
}

/** The cell's two roots, which a failed cell's wait reads. */
export async function runAlmLanePairCell(
    run: TwoAgentRun,
    scenario: AlmConformanceScenario,
    check: AlmLaneCellCheck
): Promise<readonly CellRoleRoot[]> {
    const outcome = await runPairWatchingReloads(run, scenario, check);
    checkRecipeRunsPassed(scenario, [
        { label: 'receiver', outcome: outcome.receiver },
        { label: 'sender', outcome: outcome.sender }
    ], check);
    if (hasAlmIdentityEvidence(scenario.sender)) {
        await checkScenarioIdentity(run, scenario, {
            evidence: [
                { role: 'sender', agent: run.sender, outcome: outcome.sender },
                { role: 'receiver', agent: run.receiver, outcome: outcome.receiver }
            ],
            check
        });
    }
    return [
        { recipe: scenario.sender, commandId: outcome.sender.commandId },
        { recipe: scenario.receiver, commandId: outcome.receiver.commandId }
    ];
}

/** A reload cell replaces the sender's main-frame document once and leaves the receiver's. */
async function runPairWatchingReloads(
    run: TwoAgentRun,
    scenario: AlmConformanceScenario,
    check: AlmLaneCellCheck
): Promise<RecipePairOutcome> {
    if (toAlmReloadCheckpoints(scenario.sender.metadata?.almReloadCheckpoints) === undefined) {
        return await runRecipePairOnTwoAgents(run, scenario);
    }
    let senderNavigations = 0;
    let receiverNavigations = 0;
    const onSenderNavigation = (frame: Frame): void => {
        if (frame === run.sender.page.mainFrame()) {
            senderNavigations += 1;
        }
    };
    const onReceiverNavigation = (frame: Frame): void => {
        if (frame === run.receiver.page.mainFrame()) {
            receiverNavigations += 1;
        }
    };
    run.sender.page.on('framenavigated', onSenderNavigation);
    run.receiver.page.on('framenavigated', onReceiverNavigation);
    let outcome: RecipePairOutcome;
    try {
        outcome = await runRecipePairOnTwoAgents(run, scenario);
    }
    finally {
        run.sender.page.off('framenavigated', onSenderNavigation);
        run.receiver.page.off('framenavigated', onReceiverNavigation);
    }
    check({
        claim: 'reload replaces the actual sender main-frame document once',
        actual: senderNavigations,
        expected: 1
    });
    check({
        claim: 'receiver retains its document and subscriptions',
        actual: receiverNavigations,
        expected: 0
    });
    return outcome;
}

/** Every role's root and the continuation's, which a failed cell's wait reads. */
export async function runAlmLaneAgentCell(
    run: AgentRun,
    scenario: AlmConformanceScenario,
    check: AlmLaneCellCheck
): Promise<readonly CellRoleRoot[]> {
    const recipes = new Map(scenario.roles.map((role) => [role, requireRoleRecipe(scenario, role)] as const));
    const outcomes = await runRecipesOnAgents(run, recipes, scenario.continuation);
    const evidence = scenario.roles.map((role) => ({
        role,
        agent: requireRoleAgent(run, role),
        outcome: requireRoleOutcome(outcomes.roles, role)
    }));
    checkRecipeRunsPassed(scenario, [
        ...evidence.map(({ role, outcome }) => ({ label: role, outcome })),
        ...(outcomes.continuation === undefined
            ? []
            : [{ label: `${scenario.continuation?.role} continuation`, outcome: outcomes.continuation }])
    ], check);
    await checkScenarioEvidence(run, scenario, { evidence, check });
    return [
        ...evidence.map(({ role, outcome }) => ({
            recipe: requireRoleRecipe(scenario, role),
            commandId: outcome.commandId
        })),
        ...(scenario.continuation === undefined || outcomes.continuation === undefined
            ? []
            : [{ recipe: scenario.continuation.recipe, commandId: outcomes.continuation.commandId }])
    ];
}

/**
 * A recipe cancelled after a peer's failure reports after the recipes that ended on their own, so the scenario's first
 * failure is the one that caused the others.
 */
export function checkRecipeRunsPassed(
    scenario: AlmConformanceScenario,
    runs: readonly LabelledRecipeRunOutcome[],
    check: AlmLaneCellCheck
): void {
    const cancelledLast = [
        ...runs.filter(({ outcome }) => outcome.cancelledAfter === undefined),
        ...runs.filter(({ outcome }) => outcome.cancelledAfter !== undefined)
    ];
    for (const { label, outcome } of cancelledLast) {
        const cause = outcome.cancelledAfter === undefined ? '' : ` (after ${outcome.cancelledAfter} ended not ok)`;
        check({
            claim: `${scenario.scenarioKey} ${label}: ${outcome.summary}${cause}`,
            actual: outcome.ok,
            expected: true
        });
    }
}

function requireRoleRecipe(scenario: AlmConformanceScenario, role: AlmConformanceRole): RallarBlackBoxTestRecipe {
    const recipe = toAlmConformanceRoleRecipe(scenario, role);
    if (recipe === undefined) {
        throw new Error(`${scenario.scenarioKey} declares ${role} without its recipe.`);
    }
    return recipe;
}

function requireRoleAgent(run: AgentRun, role: AlmConformanceRole): TwoAgentRunParticipant {
    const agent = run.agents.get(role);
    if (agent === undefined) {
        throw new Error(`The run opened no agent for ${role}.`);
    }
    return agent;
}

function requireRoleOutcome(
    outcomes: ReadonlyMap<AlmConformanceRole, RecipeRunOutcome>,
    role: AlmConformanceRole
): RecipeRunOutcome {
    const outcome = outcomes.get(role);
    if (outcome === undefined) {
        throw new Error(`The run reported no outcome for ${role}.`);
    }
    return outcome;
}
