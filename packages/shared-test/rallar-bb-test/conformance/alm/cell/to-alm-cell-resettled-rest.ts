import type { RallarBlackBoxTestCommand } from '../../../rallar-black-box-test-contracts.ts';

import { RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS } from '../../../barrier/rallar-black-box-barrier-resolution-grace-ms.ts';
import type { AlmConformanceRole } from '../alm-conformance-roles.ts';
import type { AlmCellResettle, AlmConformanceStepInput } from '../alm-conformance-scenario-definition.ts';
import { toCommandId } from '../alm-conformance-step-identities.ts';
import { computeCommandsTimeoutMs } from './compute-commands-timeout-ms.ts';
import { toAlmCellSettleCommand } from './to-alm-cell-authored-commands.ts';
import type { AlmCellResettlePhase } from './to-alm-cell-barrier.ts';
import {
    isAlmCellSettleRole,
    toFormationSettledPollCommand,
    type AlmCellSettleStepInput
} from './to-alm-cell-settle.ts';
import { toAppliedHeadWaitCommands } from './to-applied-head-wait-commands.ts';
import { toCellHistoryMarkedCommands, type AlmWaitHistory } from './to-cell-history-marked-commands.ts';

/** A settle role's step, with where its cell's body re-settles the room. */
export interface AlmCellResettleStepInput extends AlmCellSettleStepInput {
    /** The cell's mid-body re-settles in body order; empty when its body changes the room before no admission. */
    readonly resettles: readonly AlmCellResettle[];
}

/** What a role runs before it arrives at one barrier of a re-settle, that barrier, and the roles that meet there. */
export interface AlmCellResettleStage {
    readonly commands: readonly RallarBlackBoxTestCommand[];
    readonly phase: AlmCellResettlePhase;
    /** The cell's settle roles but the one that departed with the change. */
    readonly participants: readonly AlmConformanceRole[];
}

/** A role's body after its `armed` barrier, split at its cell's re-settles. */
export interface AlmCellResettledRest {
    /**
     * One stage per barrier of each re-settle the role takes part in, in order: every settle role of the cell has the
     * same phases, but for those of a re-settle it departed with.
     */
    readonly stages: readonly AlmCellResettleStage[];
    /** What the role runs after its last re-settle, or its whole rest when the cell declares none. */
    readonly tail: readonly RallarBlackBoxTestCommand[];
}

/** One re-settle of a role, with what the role ran before it. */
interface ResettleStagesInput {
    readonly step: AlmCellResettleStepInput;
    readonly resettle: AlmCellResettle;
    /** The role's commands since its previous barrier. */
    readonly beforeChanged: readonly RallarBlackBoxTestCommand[];
    readonly headHistory: AlmWaitHistory;
}

/**
 * The role's rest split at each of its cell's re-settles (`AlmCellResettle`): its body up to the step the re-settle
 * names for it, then the re-settle's own commands between its barriers. The room's owner runs the formation poll after
 * a re-plan; every page reads the room's head and waits until it applied it, over the history `resolveHeadHistory`
 * names. Every command the re-settle adds is declared one of the settle, so a role's authored commands leave it out.
 * The role that departed with a re-settle's change runs none of it; a departed role the cell cannot leave out is a
 * programmer error.
 * The settled body checks that the ids the re-settles add are the role's own (`toAlmCellSettledBody`).
 */
export function toAlmCellResettledRest(
    step: AlmCellResettleStepInput,
    rest: readonly RallarBlackBoxTestCommand[]
): AlmCellResettledRest {
    step.resettles.forEach((resettle) => assertDepartedRoleLeavable(step, resettle));
    const split = step.resettles.reduce<{ stages: readonly AlmCellResettleStage[]; end: number; }>(
        (done, resettle) => {
            const end = done.end + computeArrivalOffset(step, resettle, rest.slice(done.end));
            const stages = toResettleStages({
                step,
                resettle,
                beforeChanged: rest.slice(done.end, end),
                headHistory: resolveHeadHistory(rest.slice(0, end))
            });
            return { stages: [...done.stages, ...stages], end };
        },
        { stages: [], end: 0 }
    );
    return { stages: split.stages, tail: rest.slice(split.end) };
}

/**
 * The longest a re-settle holds the role that arrives last at `<name>-changed`, as the role that made the change does
 * once every other role waits there: its own arrival's verdict; after a re-plan the owner's formation poll and that
 * barrier's verdict; then a page's head read and applied wait, the same budget on every page, and the last verdict. A
 * cell whose timing must outlast that role's re-settle adds this to it, and every role's recipe runs this much longer
 * per re-settle (`computeAlmCellResettlesBudgetMs`).
 */
export function computeAlmCellResettleBudgetMs(step: AlmConformanceStepInput, resettle: AlmCellResettle): number {
    const coveredBy = `the ${resettle.name} re-settle's budget`;
    const settledMs = resettle.change === 'replan'
        ? computeCommandsTimeoutMs([toResettlePoll({ ...step, role: 'receiver' }, resettle)], coveredBy) +
            RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS
        : 0;
    return RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS + settledMs +
        computeCommandsTimeoutMs(toResettleHead(step, resettle, 'cell'), coveredBy) +
        RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS;
}

/**
 * What a barriered cell's re-settles add to each role's recipe run: the budget of every re-settle, which no command of
 * the role's body accounts for. A departed role's counts too: it runs none of the re-settle, but a recipe that goes on
 * after its departure, as one whose socket reopens does, still waits through it, and one rule for every role costs only
 * a higher ceiling. A cell created without a barriered settle runs none of them.
 */
export function computeAlmCellResettlesBudgetMs(
    step: AlmConformanceStepInput,
    resettles: readonly AlmCellResettle[]
): number {
    return step.input.cellSettle === undefined
        ? 0
        : resettles.reduce((sum, resettle) => sum + computeAlmCellResettleBudgetMs(step, resettle), 0);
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
    assertArrivalStepRemains(resettle, commandId, index);
    return index + 1;
}

/** A re-settle names a step its role runs after its previous barrier, or the cell's recipes cannot be built. */
function assertArrivalStepRemains(resettle: AlmCellResettle, commandId: string, index: number): void {
    if (index < 0) {
        throw new Error(
            `The ${resettle.name} re-settle follows ${commandId}, which its role's body does not run after its ` +
                'previous barrier.'
        );
    }
}

/**
 * A departed role is a settle role of the cell, so a barrier could otherwise name it, and not the room's owner, which
 * runs the formation poll; it names no step of its own, since it arrives nowhere.
 */
function assertDepartedRoleLeavable(step: AlmCellResettleStepInput, resettle: AlmCellResettle): void {
    const departed = resettle.departed;
    if (
        departed !== undefined &&
        (!step.roles.includes(departed) || !isAlmCellSettleRole(departed) || departed === 'receiver' ||
            resettle.after[departed] !== undefined)
    ) {
        throw new Error(
            `${step.scenarioKey}'s ${resettle.name} re-settle departs ${departed}, which is not a settle role of the ` +
                'cell other than its room\'s owner that names no step.'
        );
    }
}

/**
 * A page the cell reloaded can apply the head while its reconnect still runs, before that command's first event opens
 * the cell's mark, so its head wait reads the page's whole history: a new document's, with no earlier cell's event. The
 * wait itself leaves out another room's event and a revision below the head. A page that kept its document opened the
 * mark in its prologue, before any change of the body, so the head it must apply follows the mark; its history still
 * holds earlier cells' events, which the mark leaves out.
 */
function resolveHeadHistory(ranSinceArmed: readonly RallarBlackBoxTestCommand[]): AlmWaitHistory {
    return ranSinceArmed.some((command) => command.kind === 'agent.reload') ? 'page' : 'cell';
}

function toResettleStages(
    { step, resettle, beforeChanged, headHistory }: ResettleStagesInput
): readonly AlmCellResettleStage[] {
    if (resettle.departed === step.role) {
        return [];
    }
    const toMarked = (commands: readonly RallarBlackBoxTestCommand[]) =>
        toCellHistoryMarkedCommands(step, commands).map(toAlmCellSettleCommand);
    const participants = step.roles.filter((role) => isAlmCellSettleRole(role) && role !== resettle.departed);
    const owner = step.role === 'receiver';
    return [
        { commands: beforeChanged, phase: `${resettle.name}-changed`, participants },
        ...(resettle.change === 'replan'
            ? [{
                commands: owner ? toMarked([toResettlePoll(step, resettle)]) : [],
                phase: `${resettle.name}-settled` as const,
                participants
            }]
            : []),
        {
            commands: toMarked(toResettleHead(step, resettle, headHistory)),
            phase: `${resettle.name}-applied`,
            participants
        }
    ];
}

function toResettlePoll(owner: AlmConformanceStepInput, resettle: AlmCellResettle): RallarBlackBoxTestCommand {
    return toFormationSettledPollCommand(owner, `${resettle.name}-formation-poll`);
}

function toResettleHead(
    step: AlmConformanceStepInput,
    resettle: AlmCellResettle,
    historyFrom: AlmWaitHistory
): readonly RallarBlackBoxTestCommand[] {
    return toAppliedHeadWaitCommands({
        step,
        name: `${resettle.name}-head`,
        purpose: `Read the room head this page must apply once the cell's ${resettle.name} changed the room.`,
        historyFrom
    });
}
