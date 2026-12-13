import type { JsonComparisonObject } from '../../../json-compare/compare-json-values.ts';
import { isNonnegativeInteger } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import {
    decodeFleetCommandEnvelope,
    FLEET_COMMANDS,
    matchesIfRecorded,
    resolveFleetCommands,
    type FleetCommandEnvelope,
    type FleetCommandId
} from './decode-fleet-command-envelope.ts';
import { matchesFleetCommandRuntime, type FleetCommandRuntime } from './decode-fleet-command-runtime.ts';
import { isJsonObject, MIXED_RECIPE_ID, toMixedStartCommandId } from './decode-mixed-rtc-evidence.ts';

export type FleetRecipeObservation =
    | { readonly status: 'missing' | 'ambiguous'; }
    | FleetRecipeCounts;

export interface FleetRecipeStep {
    readonly commandId: FleetCommandId;
    readonly runtime: FleetCommandRuntime;
    readonly status: 'success' | 'failed';
}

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
    const { status, ok, startedAtEpochMs, endedAtEpochMs, durationMs } = payload;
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
                value: { recipeId, childResultCount, passed, failed, timedOut, cancelled }
            }
        }
    };
}

export function decodeFleetRecipe(
    recipe: FleetCommandEnvelope | 'ambiguous' | undefined,
    observedSteps: readonly FleetRecipeStep[]
): FleetRecipeObservation {
    if (!recipe || recipe === 'ambiguous') {
        return { status: recipe ?? 'missing' };
    }
    const observation = decodeRecipeCounts(recipe);
    const { runtime } = recipe;
    if (!observation) {
        return { status: 'ambiguous' };
    }
    // A duplicate makes the displayed step ambiguous but cannot hide a contradictory result.
    for (const step of observedSteps) {
        const index = FLEET_COMMANDS.findIndex((command) => command.commandId === step.commandId);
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
        payload.capture !== undefined || !value || value.recipeId !== MIXED_RECIPE_ID ||
        value.results !== undefined || value.groups !== undefined ||
        (value.invocation !== undefined && (!isJsonObject(value.invocation) || value.invocation.segment !== undefined))
    ) {
        return undefined;
    }
    const { childResultCount, passed, failed } = value;
    const total = SETUP_COMMANDS + FLEET_COMMANDS.length;
    if (
        !isNonnegativeInteger(childResultCount) || !isNonnegativeInteger(passed) || !isNonnegativeInteger(failed) ||
        childResultCount > total || passed + failed !== childResultCount || failed > 1 ||
        !matchesRecipeOutcome(payload, value, childResultCount === total) ||
        !matchesTimeoutCounts(payload, value, total)
    ) {
        return undefined;
    }
    return { status: payload.ok ? 'success' : 'failed', childResultCount, passed, failed };
}

function matchesTimeoutCounts(payload: JsonComparisonObject, value: JsonComparisonObject, total: number): boolean {
    if (!isJsonObject(payload.error) || payload.error.code !== 'RALLAR_BLACK_BOX_RECIPE_TIMEOUT') {
        return true;
    }
    const { details } = payload.error;
    return value.timedOut === true && (details === undefined || (isJsonObject(details) &&
        matchesIfRecorded(details.completedCommands, value.childResultCount) &&
        matchesIfRecorded(details.totalCommands, total)));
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
