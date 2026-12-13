import type { JsonComparisonObject } from '../../../json-compare/compare-json-values.ts';
import { isNonnegativeInteger } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import {
    decodeFleetCommandEnvelope,
    FLEET_RECIPE_COMMANDS,
    matchesIfRecorded,
    resolveFleetCommands,
    type FleetCommandEnvelope
} from './decode-fleet-command-envelope.ts';
import { matchesFleetCommandRuntime, type FleetCommandRuntime } from './decode-fleet-command-runtime.ts';
import { isJsonObject, MIXED_RECIPE_ID, toMixedStartCommandId } from './decode-mixed-rtc-evidence.ts';

export type FleetRecipeObservation =
    | { readonly status: 'missing' | 'ambiguous'; }
    | FleetRecipeCounts;

export interface FleetRecipeStep {
    readonly commandId: typeof FLEET_RECIPE_COMMANDS[number]['commandId'];
    readonly runtime: FleetCommandRuntime;
    readonly status: 'success' | 'failed';
}

interface FleetRecipeCounts {
    readonly status: 'success' | 'failed';
    readonly childResultCount: number;
    readonly passed: number;
    readonly failed: number;
}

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
    const [command, ...conflicts] = resolveFleetCommands(row, event, rootCommandId);
    if (command?.kind !== 'recipe.run' && command?.kind !== 'http.request') {
        return command ? row : undefined;
    }
    const envelope = decodeFleetCommandEnvelope(row, command, { runId, agentId, rootCommandId });
    if (command.kind === 'http.request') {
        if (envelope) {
            return toRecipeEventMetadata(row, event, envelope);
        }
        // Preserve conflicts with displayed steps without retaining the HTTP payload.
        const [first, second] = conflicts.filter((candidate) => candidate.kind !== 'http.request');
        return first && {
            agentId,
            commandId: first.commandId,
            value: { kind: event.kind, topic: event.topic, commandId: second?.commandId }
        };
    }
    if (!envelope || !decodeRecipeCounts(envelope)) {
        // Keep evidence of an invalid root without retaining its body or allowing a duplicate to mask it.
        return { agentId, commandId: rootCommandId, value: { kind: event.kind, topic: event.topic } };
    }
    return toRecipeEventMetadata(row, event, envelope);
}

function toRecipeEventMetadata(
    row: JsonComparisonObject,
    event: JsonComparisonObject,
    envelope: FleetCommandEnvelope
): JsonComparisonObject {
    const { kind, topic, commandId, atEpochMs } = event;
    const { payload, value, runtime } = envelope;
    const { runtimeId, generation, eventOrdinal, eventId } = runtime;
    const { status, ok, startedAtEpochMs, endedAtEpochMs, durationMs } = payload;
    const { recipeId, childResultCount, passed, failed, timedOut, cancelled } = value ?? {};
    return {
        agentId: row.agentId,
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
                value: payload.kind === 'recipe.run'
                    ? { recipeId, childResultCount, passed, failed, timedOut, cancelled }
                    : undefined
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
        const position = FLEET_RECIPE_COMMANDS.findIndex((command) => command.commandId === step.commandId) + 1;
        const remaining = observation.childResultCount - position;
        if (
            !matchesFleetCommandRuntime(runtime, step.runtime) ||
            step.runtime.eventId === runtime.eventId || remaining < 0 ||
            runtime.eventOrdinal - step.runtime.eventOrdinal <= remaining ||
            (step.status === 'failed') !== (position > observation.passed)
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
    const total = FLEET_RECIPE_COMMANDS.length;
    if (
        !isNonnegativeInteger(childResultCount) || !isNonnegativeInteger(passed) || !isNonnegativeInteger(failed) ||
        childResultCount > total || envelope.runtime.eventOrdinal <= childResultCount ||
        passed + failed !== childResultCount || failed > 1 ||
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
