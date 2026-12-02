import type { RallarBlackBoxTestCommand } from '../../../rallar-black-box-test-contracts.ts';

import { RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS } from '../../../barrier/rallar-black-box-barrier-resolution-grace-ms.ts';
import { requireAlmCellParts, type AlmCellPartsByRole } from '../alm-conformance-cell-parts.ts';
import type { AlmConformanceRole } from '../alm-conformance-roles.ts';
import type { AlmCellBarrieredSettle } from '../alm-conformance-scenario-definition.ts';
import { computeCommandsTimeoutMs } from './compute-commands-timeout-ms.ts';
import { toAlmCellArming } from './to-alm-cell-arming.ts';
import { toAlmCellSettleCommand } from './to-alm-cell-authored-commands.ts';
import { toAlmCellBarrier, type AlmCellBarrierPhase } from './to-alm-cell-barrier.ts';
import { toAlmCellCommandPrefix } from './to-alm-cell-command-prefix.ts';
import { toAlmCellPlacedBody } from './to-alm-cell-placed-body.ts';
import {
    toAlmCellResettledRest,
    type AlmCellResettledRest,
    type AlmCellResettleStepInput
} from './to-alm-cell-resettled-rest.ts';
import {
    isAlmCellSettleRole,
    toAlmCellSettle,
    type AlmCellSettle,
    type AlmCellSettleStepInput
} from './to-alm-cell-settle.ts';
import { toCellHistoryMarkedCommands } from './to-cell-history-marked-commands.ts';

/** The commands of one role that a barrier waits out. */
type RoleCommandsSelector = (role: AlmConformanceRole) => readonly RallarBlackBoxTestCommand[];

/** One barrier of the cell, the roles that meet there, and the commands of each it waits out. */
interface SettleBarrierInput {
    readonly phase: AlmCellBarrierPhase;
    readonly participants: readonly AlmConformanceRole[];
    readonly toCommands: RoleCommandsSelector;
}

/**
 * What a role runs after its prologue: its body, or in a cell created with a barriered settle a settle role's body after the
 * cell's settle. Every settle role meets at `connected` once every page connected; the receiver writes the cell's
 * start state, which every role's membership lets it write, and polls until the room settled, and every role meets at
 * `formation-settled`; each page then waits until it applied the room's head, runs
 * its arming run, and meets at `armed`, so no role's body sends before every page holds the settled room and every
 * role armed its faults and its cue subscription. Where the body changes the room before another page must admit a
 * frame, the roles meet at that re-settle's barriers too; every id a re-settle adds must be the role's own. The
 * successor connects as a step of the cell and carries no barrier; the settle roles are every other role of the cell.
 */
export function toAlmCellSettledBody(
    step: AlmCellResettleStepInput,
    partsByRole: AlmCellPartsByRole
): readonly RallarBlackBoxTestCommand[] {
    const partsOf = (role: AlmConformanceRole) => requireAlmCellParts(partsByRole, step.scenarioKey, role);
    const settle = step.input.cellSettle;
    if (settle === undefined || !isAlmCellSettleRole(step.role)) {
        return toAlmCellPlacedBody(partsOf(step.role));
    }
    const participants = step.roles.filter(isAlmCellSettleRole);
    const toBarrier = (phase: AlmCellBarrierPhase, toCommands: RoleCommandsSelector) =>
        toSettleBarrier(step, { phase, participants, toCommands });
    const settleOf = (role: AlmConformanceRole) => toMarkedSettle({ ...step, role }, partsOf(role).startState, settle);
    const armingOf = (role: AlmConformanceRole) => toAlmCellArming(partsOf(role).body).arming;
    const resettledOf = (role: AlmConformanceRole) =>
        toAlmCellResettledRest({ ...step, role }, toAlmCellArming(partsOf(role).body).rest);
    const { formation, head } = settleOf(step.role);
    const settled = [
        toBarrier('connected', (role) => partsOf(role).prologue),
        ...formation,
        toBarrier('formation-settled', (role) => settleOf(role).formation),
        ...head,
        ...armingOf(step.role),
        toBarrier('armed', (role) => [...settleOf(role).head, ...armingOf(role)]),
        ...toResettledCommands(step, resettledOf)
    ];
    assertCommandIdsOwn(step, [...partsOf(step.role).prologue, ...settled]);
    return settled;
}

/** The role's rest with each of its re-settles' barriers, each timed over the stage of every role that meets there. */
function toResettledCommands(
    step: AlmCellResettleStepInput,
    resettledOf: (role: AlmConformanceRole) => AlmCellResettledRest
): readonly RallarBlackBoxTestCommand[] {
    const { stages, tail } = resettledOf(step.role);
    return [
        ...stages.flatMap(({ commands, phase, participants }) => [
            ...commands,
            toSettleBarrier(step, {
                phase,
                participants,
                toCommands: (role) => resettledOf(role).stages.find((stage) => stage.phase === phase)!.commands
            })
        ]),
        ...tail
    ];
}

/**
 * No two commands of a role's recipe share an id: a re-settle whose name makes a barrier or a command id the recipe
 * already holds, its start settle's or its body's, or another re-settle's, is a programmer error. A barrier's id is its
 * cell prefix and phase, so its command id being the role's own makes it so too. A loop's children are not compared:
 * their results are keyed under their loop's id and iteration, so two polls may share a child's id.
 */
function assertCommandIdsOwn(step: AlmCellResettleStepInput, commands: readonly RallarBlackBoxTestCommand[]): void {
    const ids = commands.flatMap((command) => command.commandId === undefined ? [] : [command.commandId]);
    const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
    if (repeated.length > 0) {
        throw new Error(
            `${step.scenarioKey}'s ${step.role} recipe holds the command ids ${
                JSON.stringify([...new Set(repeated)])
            }` +
                ' more than once: a re-settle\'s name must make ids no other command of the recipe has.'
        );
    }
}

/** The step's arrival at one of its cell's barriers, timed over the commands of the roles that meet there. */
function toSettleBarrier(
    step: AlmCellResettleStepInput,
    { phase, participants, toCommands }: SettleBarrierInput
): RallarBlackBoxTestCommand {
    return toAlmCellSettleCommand(toAlmCellBarrier({
        cellPrefix: toAlmCellCommandPrefix(step.input.carrier, step.scenarioKey),
        role: step.role,
        phase,
        timeoutMs: computeBarrierTimeoutMs(participants, toCommands),
        participants
    }));
}

/**
 * Each settle command is declared one, so a role's authored commands leave it out, and its waits read its own cell's
 * history, except where a wait declares otherwise.
 */
function toMarkedSettle(
    step: AlmCellSettleStepInput,
    startState: readonly RallarBlackBoxTestCommand[],
    settle: AlmCellBarrieredSettle
): AlmCellSettle {
    const { formation, head } = toAlmCellSettle(step, settle);
    const toMarked = (commands: readonly RallarBlackBoxTestCommand[]) =>
        toCellHistoryMarkedCommands(step, commands).map(toAlmCellSettleCommand);
    return { formation: toMarked([...startState, ...formation]), head: toMarked(head) };
}

/**
 * A barrier's window opens at its first arrival and covers every other role's commands since the barrier before it,
 * or since the start for `connected`, plus the grace a barrier's verdict has to reach an agent, which also covers the
 * skew between pages leaving the barrier before: a role whose commands succeed in their last milliseconds still
 * arrives inside the window. A passing cell pays nothing for it, since a barrier resolves at its last arrival.
 */
function computeBarrierTimeoutMs(settleRoles: readonly AlmConformanceRole[], toCommands: RoleCommandsSelector): number {
    return computeLongestOthersMs(settleRoles, toCommands) + RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS;
}

/**
 * The longest wait of a role that arrives first and waits through every other role's commands in turn. Every arrival
 * must name the same timeout, so the cell's is that longest wait.
 */
function computeLongestOthersMs(
    settleRoles: readonly AlmConformanceRole[],
    toCommands: RoleCommandsSelector
): number {
    const msByRole = settleRoles.map((role) =>
        computeCommandsTimeoutMs(toCommands(role), `the cell's barrier over the ${role}'s commands`)
    );
    const totalMs = msByRole.reduce((sum, ms) => sum + ms, 0);
    return Math.max(...msByRole.map((ms) => totalMs - ms));
}
