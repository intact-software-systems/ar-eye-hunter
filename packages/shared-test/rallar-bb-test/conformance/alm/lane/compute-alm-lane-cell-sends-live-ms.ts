import { isRallarBlackBoxTestResult } from '../../../composite-results.ts';
import type { ControlResultEnvelope } from '../../../control-protocol.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestResult
} from '../../../rallar-black-box-test-contracts.ts';
import { isJsonRecordValue } from '../../../schema/json-schema-validation.ts';
import { computeAlmRecipeLongestSendLifetimeMs } from './compute-alm-recipe-longest-send-lifetime-ms.ts';

/** One role's recipe in a cell and the envelope its root recorded, if the run holds one. */
export interface AlmLaneCellRoleRun {
    readonly recipe: RallarBlackBoxTestRecipe;
    readonly result: ControlResultEnvelope | undefined;
}

export interface ComputeAlmLaneCellSendsLiveMsInput {
    readonly roleRuns: readonly AlmLaneCellRoleRun[];
    /** Now, on the clock the pages stamp their results with. */
    readonly nowEpochMs: number;
}

/** A top-level command of a recipe and the result it recorded. */
interface AlmLaneRecordedCommand {
    readonly command: RallarBlackBoxTestCommand;
    readonly result: RallarBlackBoxTestResult;
}

/** The commands a root recorded, in order from the first, and whether its recipe stopped at a deadline or a cancel. */
interface AlmLaneRecordedRoot {
    readonly recorded: readonly AlmLaneRecordedCommand[];
    readonly cutOff: boolean;
}

/**
 * How long, from now, a cell's sends may still live: until the last of them expires. A message lives its lifetime
 * (`computeAlmRecipeLongestSendLifetimeMs`) from its creation. A command that passed created its messages before its
 * recorded end. One that did not pass, cut off by its timeout or a cancel, may still create one after it, as may the
 * command after a root's last recorded one when the root stopped at its deadline or was cancelled, so both count from
 * now. A recipe runs its commands in order and records each it starts, so a failed root's later commands sent nothing.
 * A root the run holds no result for, and, defensively, one whose results are not its commands in order from the
 * first, count every send from now.
 */
export function computeAlmLaneCellSendsLiveMs(input: ComputeAlmLaneCellSendsLiveMsInput): number {
    const expiries = input.roleRuns.map((roleRun) => computeRoleSendsExpireAtEpochMs(roleRun, input.nowEpochMs));
    return Math.max(0, ...expiries.map((expiresAtEpochMs) => expiresAtEpochMs - input.nowEpochMs));
}

function computeRoleSendsExpireAtEpochMs(roleRun: AlmLaneCellRoleRun, nowEpochMs: number): number {
    const root = roleRun.result === undefined ? undefined : toRecordedRoot(roleRun.recipe, roleRun.result);
    if (root === undefined) {
        return nowEpochMs + computeAlmRecipeLongestSendLifetimeMs(roleRun.recipe.commands);
    }
    const next = root.cutOff ? roleRun.recipe.commands.slice(root.recorded.length, root.recorded.length + 1) : [];
    return Math.max(
        nowEpochMs + computeAlmRecipeLongestSendLifetimeMs(next),
        ...root.recorded.map(({ command, result }) =>
            (result.ok ? result.endedAtEpochMs : nowEpochMs) + computeAlmRecipeLongestSendLifetimeMs([command])
        )
    );
}

/** The root's recorded commands in order from the first; undefined when its results are not those. */
function toRecordedRoot(
    recipe: RallarBlackBoxTestRecipe,
    envelope: ControlResultEnvelope
): AlmLaneRecordedRoot | undefined {
    const value = envelope.result?.value;
    if (!isJsonRecordValue(value) || value.recipeId !== recipe.recipeId || !Array.isArray(value.results)) {
        return undefined;
    }
    const recorded = value.results.filter(isRallarBlackBoxTestResult).flatMap((result, index) => {
        const command = recipe.commands[index];
        return command?.commandId === result.commandId ? [{ command, result }] : [];
    });
    const cutOff = value.timedOut === true || value.cancelled === true || envelope.result?.status === 'cancelled';
    return recorded.length === value.results.length ? { recorded, cutOff } : undefined;
}
