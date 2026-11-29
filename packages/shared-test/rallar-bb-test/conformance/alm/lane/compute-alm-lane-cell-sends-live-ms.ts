import { isRallarBlackBoxTestMessagesSendCommand } from '../../../alm/is-rallar-black-box-test-messages-send-command.ts';
import { isRallarBlackBoxTestResult } from '../../../composite-results.ts';
import type { ControlResultEnvelope } from '../../../control-protocol.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestResult
} from '../../../rallar-black-box-test-contracts.ts';
import { toNestedRecipeCommands } from '../../../recipe/to-nested-recipe-commands.ts';
import { isJsonRecordValue } from '../../../schema/json-schema-validation.ts';
import { NON_EXPIRING_TTL_MS } from '../alm-conformance-budgets.ts';

/** One role's recipe in a cell and the envelope its root recorded; none when the root never started. */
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

/**
 * How long, from now, a cell's sends may still live: until the last of them expires. A send's message is created while
 * its command runs and lives its stated `ttlMs`, or the browser's default, so it expires no later than that lifetime
 * after the end of the top-level command that sent it, a loop or a parallel group included. A recipe runs its commands in
 * order and records each it started, so the commands past its recorded results sent nothing, and a root that recorded
 * no envelope never started. A recorded result that is not the recipe's commands in order from the first (a reload
 * segment, a compacted result) is read as if every send of the recipe were sent now.
 */
export function computeAlmLaneCellSendsLiveMs(input: ComputeAlmLaneCellSendsLiveMsInput): number {
    const expiries = input.roleRuns.map((roleRun) => computeRoleSendsExpireAtEpochMs(roleRun, input.nowEpochMs));
    return Math.max(0, ...expiries.map((expiresAtEpochMs) => expiresAtEpochMs - input.nowEpochMs));
}

function computeRoleSendsExpireAtEpochMs(roleRun: AlmLaneCellRoleRun, nowEpochMs: number): number {
    if (roleRun.result === undefined) {
        return nowEpochMs;
    }
    const recorded = toRecordedCommands(roleRun.recipe, roleRun.result);
    if (recorded === undefined) {
        return nowEpochMs + Math.max(0, ...roleRun.recipe.commands.map(computeLongestSendLifetimeMs));
    }
    return Math.max(
        nowEpochMs,
        ...recorded.map(({ command, result }) => result.endedAtEpochMs + computeLongestSendLifetimeMs(command))
    );
}

/** The recipe's commands its root recorded, in order from the first; undefined when the results are not those. */
function toRecordedCommands(
    recipe: RallarBlackBoxTestRecipe,
    envelope: ControlResultEnvelope
): readonly AlmLaneRecordedCommand[] | undefined {
    const value = envelope.result?.value;
    if (!isJsonRecordValue(value) || value.recipeId !== recipe.recipeId || !Array.isArray(value.results)) {
        return undefined;
    }
    const results = value.results.filter(isRallarBlackBoxTestResult);
    const commands = recipe.commands.slice(0, results.length);
    const inOrder = results.length === value.results.length && commands.length === results.length &&
        commands.every((command, index) => command.commandId === results[index]?.commandId);
    return inOrder ? commands.map((command, index) => ({ command, result: results[index]! })) : undefined;
}

/** The longest lifetime of a send the command makes, itself or nested; 0 for a command that sends nothing. */
function computeLongestSendLifetimeMs(command: RallarBlackBoxTestCommand): number {
    if (isRallarBlackBoxTestMessagesSendCommand(command)) {
        return command.ttlMs ?? NON_EXPIRING_TTL_MS;
    }
    return Math.max(0, ...toNestedRecipeCommands(command).map(computeLongestSendLifetimeMs));
}
