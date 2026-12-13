import type { JsonComparisonObject } from '../../../json-compare/compare-json-values.ts';
import { isNonnegativeInteger } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import {
    decodeFleetCommandEnvelope,
    FLEET_COMMANDS,
    resolveFleetCommands,
    type FleetCommandEnvelope
} from './decode-fleet-command-envelope.ts';
import { matchesFleetCommandRuntime } from './decode-fleet-command-runtime.ts';
import type { FleetCommands } from './decode-fleet-commands.ts';
import { isJsonObject, MIXED_RECIPE_ID, toMixedStartCommandId } from './decode-mixed-rtc-evidence.ts';

export type FleetRecipeObservation =
    | { readonly status: 'missing' | 'ambiguous'; }
    | FleetRecipeCounts;

interface FleetRecipeCounts {
    readonly status: 'success' | 'failed';
    readonly childResultCount: number;
    readonly passed: number;
    readonly failed: number;
}

// The prepared fleet first ensures the group and membership. The settling loop counts once.
const SETUP_COMMANDS = 2;

export function selectFleetCommandEvent(
    row: JsonComparisonObject,
    event: JsonComparisonObject,
    runId: string
): JsonComparisonObject | undefined {
    const { agentId } = row;
    if (typeof agentId !== 'string') {
        return undefined;
    }
    const rootCommandId = toMixedStartCommandId(runId, agentId);
    const [command] = resolveFleetCommands(row, event, rootCommandId);
    if (command?.kind !== 'recipe.run') {
        return command ? row : undefined;
    }
    const envelope = decodeFleetCommandEnvelope(row, command, { runId, agentId, rootCommandId });
    const { kind, topic, commandId, atEpochMs } = event;
    if (!envelope || !envelope.value || !decodeRecipeCounts(envelope)) {
        // Keep evidence of an invalid root without retaining its body or allowing a duplicate to mask it.
        return { agentId, commandId: rootCommandId, value: { kind, topic } };
    }
    const { payload, value, runtime } = envelope;
    const { runtimeId, generation, eventOrdinal, eventId } = runtime;
    const { status, ok, startedAtEpochMs, endedAtEpochMs, durationMs, capture } = payload;
    const { recipeId, childResultCount, passed, failed, timedOut, cancelled } = value;
    return {
        agentId,
        commandId,
        value: {
            kind,
            topic,
            commandId,
            atEpochMs,
            eventId,
            history: { runtimeId, generation, ordinal: eventOrdinal },
            payload: {
                commandId,
                kind: payload.kind,
                status,
                ok,
                startedAtEpochMs,
                endedAtEpochMs,
                durationMs,
                capture: isJsonObject(capture)
                    ? { runtimeId, generation, assignment: runtime.assignment, ordinal: capture.ordinal, rootCommandId }
                    : undefined,
                value: { recipeId, childResultCount, passed, failed, timedOut, cancelled }
            }
        }
    };
}

export function decodeFleetRecipe(
    recipe: FleetCommandEnvelope | 'ambiguous' | undefined,
    results: FleetCommands['results'],
    sequenceCounts: ReadonlyMap<string, number>
): FleetRecipeObservation {
    if (!recipe || recipe === 'ambiguous') {
        return { status: recipe ?? 'missing' };
    }
    const observation = decodeRecipeCounts(recipe);
    const { runtime } = recipe;
    if (!observation || runtime.sequenceKeys.some((key) => sequenceCounts.has(key))) {
        return { status: 'ambiguous' };
    }
    // Missing children are independent. An observed child cannot follow the root or a terminal failure.
    for (const [index, command] of FLEET_COMMANDS.entries()) {
        const step = results.get(command.commandId);
        if (!step || step.status === 'ambiguous') {
            continue;
        }
        const position = SETUP_COMMANDS + index + 1;
        if (
            !matchesFleetCommandRuntime(runtime, step.runtime) ||
            step.runtime.eventId === runtime.eventId || step.runtime.eventOrdinal >= runtime.eventOrdinal ||
            position > observation.childResultCount || (step.status === 'failed') !== (position > observation.passed)
        ) {
            return { status: 'ambiguous' };
        }
    }
    return observation;
}

function decodeRecipeCounts(envelope: FleetCommandEnvelope): FleetRecipeCounts | undefined {
    const { payload, value } = envelope;
    if (
        !value || value.recipeId !== MIXED_RECIPE_ID || value.results !== undefined || value.groups !== undefined ||
        (value.invocation !== undefined && (!isJsonObject(value.invocation) || value.invocation.segment !== undefined))
    ) {
        return undefined;
    }
    const { childResultCount, passed, failed } = value;
    const total = SETUP_COMMANDS + FLEET_COMMANDS.length;
    if (
        !isNonnegativeInteger(childResultCount) || !isNonnegativeInteger(passed) || !isNonnegativeInteger(failed) ||
        childResultCount > total || passed + failed !== childResultCount || failed > 1 ||
        !matchesRecipeOutcome(payload, value, childResultCount === total)
    ) {
        return undefined;
    }
    return { status: payload.ok ? 'success' : 'failed', childResultCount, passed, failed };
}

function matchesRecipeOutcome(payload: JsonComparisonObject, value: JsonComparisonObject, complete: boolean): boolean {
    const { timedOut = false, cancelled = false, failed } = value;
    switch (payload.status) {
        case 'ok':
            return complete && failed === 0 && timedOut === false && cancelled === false;
        case 'cancelled':
            return cancelled === true && timedOut === false;
        case 'failed':
            return cancelled === false &&
                (timedOut === true ? !complete && failed === 0 : timedOut === false && failed === 1);
        default:
            return false;
    }
}
