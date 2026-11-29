import type { RallarBlackBoxTestCommand } from '../../../rallar-black-box-test-contracts.ts';

import { RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS } from '../../../barrier/rallar-black-box-barrier-resolution-grace-ms.ts';
import type { AlmCellResettle, AlmConformanceStepInput } from '../alm-conformance-scenario-definition.ts';
import { toCommandId } from '../alm-conformance-step-identities.ts';
import { computeCommandsTimeoutMs } from './compute-commands-timeout-ms.ts';
import { toAlmCellSettleCommand } from './to-alm-cell-authored-commands.ts';
import type { AlmCellResettlePhase } from './to-alm-cell-barrier.ts';
import { toFormationSettledPollCommand, type AlmCellSettleStepInput } from './to-alm-cell-settle.ts';
import { toAppliedHeadWaitCommands } from './to-applied-head-wait-commands.ts';
import { toCellHistoryMarkedCommands } from './to-cell-history-marked-commands.ts';

/** A settle role's step, with where its cell's body re-settles the room. */
export interface AlmCellResettleStepInput extends AlmCellSettleStepInput {
    /** The cell's mid-body re-settles in body order; empty when its body changes the room before no admission. */
    readonly resettles: readonly AlmCellResettle[];
}

/** What a role runs before it arrives at one barrier of a re-settle, and that barrier. */
export interface AlmCellResettleStage {
    readonly commands: readonly RallarBlackBoxTestCommand[];
    readonly phase: AlmCellResettlePhase;
}

/** A role's body after its `armed` barrier, split at its cell's re-settles. */
export interface AlmCellResettledRest {
    /** One stage per barrier of each re-settle, in order; the same phases for every settle role of the cell. */
    readonly stages: readonly AlmCellResettleStage[];
    /** What the role runs after its last re-settle, or its whole rest when the cell declares none. */
    readonly tail: readonly RallarBlackBoxTestCommand[];
}

/**
 * The role's rest split at each of its cell's re-settles (`AlmCellResettle`): its body up to the step the re-settle
 * names for it, then the re-settle's own commands between its barriers. The room's owner runs the formation poll after
 * a re-plan; every page reads the room's head and waits until it applied it, from its own cell's history. Every
 * command the re-settle adds is declared one of the settle, so a role's authored commands leave it out.
 */
export function toAlmCellResettledRest(
    step: AlmCellResettleStepInput,
    rest: readonly RallarBlackBoxTestCommand[]
): AlmCellResettledRest {
    const split = step.resettles.reduce<{ stages: readonly AlmCellResettleStage[]; end: number; }>(
        (done, resettle) => {
            const end = done.end + computeArrivalOffset(step, resettle, rest.slice(done.end));
            return { stages: [...done.stages, ...toResettleStages(step, resettle, rest.slice(done.end, end))], end };
        },
        { stages: [], end: 0 }
    );
    return { stages: split.stages, tail: rest.slice(split.end) };
}

/**
 * The longest a re-settle holds the role that arrives last at `<name>-changed`, as the role that made the change does
 * once every other role waits there: its own arrival's verdict; after a re-plan the owner's formation poll and that
 * barrier's verdict; then a page's head read and applied wait, the same budget on every page, and the last verdict. A
 * cell whose timing must outlast that role's re-settle adds this to it.
 */
export function computeAlmCellResettleBudgetMs(step: AlmConformanceStepInput, resettle: AlmCellResettle): number {
    const coveredBy = `the ${resettle.name} re-settle's budget`;
    const settledMs = resettle.change === 'replan'
        ? computeCommandsTimeoutMs([toResettlePoll({ ...step, role: 'receiver' }, resettle)], coveredBy) +
            RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS
        : 0;
    return RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS + settledMs +
        computeCommandsTimeoutMs(toResettleHead(step, resettle), coveredBy) +
        RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS;
}

/**
 * How many of the role's remaining commands it runs before it arrives at the re-settle: through the step the re-settle
 * names for it, or none when it names none.
 */
function computeArrivalOffset(
    step: AlmCellResettleStepInput,
    resettle: AlmCellResettle,
    remaining: readonly RallarBlackBoxTestCommand[]
): number {
    const name = resettle.after[step.role];
    if (name === undefined) {
        return 0;
    }
    const commandId = toCommandId(step, name);
    const index = remaining.findIndex((command) => command.commandId === commandId);
    if (index < 0) {
        throw new Error(
            `${step.scenarioKey}'s ${resettle.name} re-settle follows ${commandId}, which the ${step.role}'s body does ` +
                'not run after its previous barrier.'
        );
    }
    return index + 1;
}

function toResettleStages(
    step: AlmCellResettleStepInput,
    resettle: AlmCellResettle,
    beforeChanged: readonly RallarBlackBoxTestCommand[]
): readonly AlmCellResettleStage[] {
    const toMarked = (commands: readonly RallarBlackBoxTestCommand[]) =>
        toCellHistoryMarkedCommands(step, commands).map(toAlmCellSettleCommand);
    const owner = step.role === 'receiver';
    return [
        { commands: beforeChanged, phase: `${resettle.name}-changed` },
        ...(resettle.change === 'replan'
            ? [{
                commands: owner ? toMarked([toResettlePoll(step, resettle)]) : [],
                phase: `${resettle.name}-settled` as const
            }]
            : []),
        { commands: toMarked(toResettleHead(step, resettle)), phase: `${resettle.name}-applied` }
    ];
}

function toResettlePoll(owner: AlmConformanceStepInput, resettle: AlmCellResettle): RallarBlackBoxTestCommand {
    return toFormationSettledPollCommand(owner, `${resettle.name}-formation-poll`);
}

function toResettleHead(
    step: AlmConformanceStepInput,
    resettle: AlmCellResettle
): readonly RallarBlackBoxTestCommand[] {
    return toAppliedHeadWaitCommands({
        step,
        name: `${resettle.name}-head`,
        purpose: `Read the room head this page must apply once the cell's ${resettle.name} changed the room.`,
        historyFrom: 'cell'
    });
}
