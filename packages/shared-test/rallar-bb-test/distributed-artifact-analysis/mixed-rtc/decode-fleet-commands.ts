import type { JsonComparisonObject } from '../../../json-compare/compare-json-values.ts';
import { isNonnegativeNumber } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import type { MixedRoster } from './compute-mixed-fleet.ts';
import type { FleetEvidence } from './compute-participants.ts';
import {
    decodeFleetCommandCandidates,
    matchesIfRecorded,
    type FleetCommand,
    type FleetCommandEnvelope,
    type FleetCommandId
} from './decode-fleet-command-envelope.ts';
import {
    matchesFleetCommandRuntime,
    matchesFleetStats,
    type FleetCommandRuntime,
    type FleetCommandScope
} from './decode-fleet-command-runtime.ts';
import {
    decodeFleetRecipe,
    type FleetRecipeObservation,
    type FleetRecipeStep
} from './decode-fleet-recipe.ts';
import {
    isJsonObject,
    matchesConnectionRelease,
    matchesMixedConnection,
    toMixedStartCommandId
} from './decode-mixed-rtc-evidence.ts';

export interface FleetCommands {
    readonly results: ReadonlyMap<FleetCommandId, FleetCommandResult>;
    readonly recipe: FleetRecipeObservation;
}

export type FleetCommandResult =
    | {
        readonly status: 'success';
        readonly runtime: FleetCommandRuntime;
        readonly payload: JsonComparisonObject;
        readonly value: JsonComparisonObject;
    }
    | {
        readonly status: 'failed';
        readonly runtime: FleetCommandRuntime;
        readonly payload: JsonComparisonObject;
        readonly value: JsonComparisonObject | undefined;
    }
    | { readonly status: 'ambiguous'; };

export function decodeFleetCommands(
    evidence: FleetEvidence,
    agentId: string
): FleetCommands {
    const { runId } = evidence;
    const scope = { runId, agentId, rootCommandId: toMixedStartCommandId(runId, agentId) };
    const results = new Map<FleetCommandId, FleetCommandResult>();
    const sequenceCounts = new Map<string, number>();
    const observedSteps: FleetRecipeStep[] = [];
    let recipe: FleetCommandEnvelope | 'ambiguous' | undefined;
    for (const { command, envelope } of decodeFleetCommandCandidates(evidence.events, scope)) {
        if (command.kind === 'recipe.run') {
            recipe = recipe || !envelope ? 'ambiguous' : envelope;
            continue;
        }
        if (command.kind === 'http.request') {
            if (envelope) {
                observedSteps.push({
                    commandId: command.commandId,
                    status: envelope.payload.ok ? 'success' : 'failed',
                    runtime: envelope.runtime
                });
            }
            continue;
        }
        const result = decodeFleetCommand({ envelope, command, scope, roster: evidence.roster });
        const { commandId } = command;
        if (result.status !== 'ambiguous') {
            observedSteps.push({ commandId, status: result.status, runtime: result.runtime });
            for (const key of result.runtime.sequenceKeys) {
                sequenceCounts.set(key, (sequenceCounts.get(key) ?? 0) + 1);
            }
        }
        results.set(commandId, results.has(commandId) ? { status: 'ambiguous' } : result);
    }

    const connect = results.get('rtc-absence-connect');
    const runtime = connect?.status === 'success' ? connect.runtime : undefined;
    for (const [commandId, result] of results) {
        if (
            result.status !== 'ambiguous' && (!matchesFleetCommandRuntime(result.runtime, runtime) ||
                result.runtime.sequenceKeys.some((key) => sequenceCounts.get(key) !== 1))
        ) {
            results.set(commandId, { status: 'ambiguous' });
        }
    }
    return { results, recipe: decodeFleetRecipe(recipe, observedSteps) };
}

interface DecodeFleetCommandInput {
    readonly envelope: FleetCommandEnvelope | undefined;
    readonly command: FleetCommand;
    readonly scope: FleetCommandScope;
    readonly roster: MixedRoster;
}

function decodeFleetCommand({ envelope, command, scope, roster }: DecodeFleetCommandInput): FleetCommandResult {
    if (!envelope) {
        return { status: 'ambiguous' };
    }
    const { payload, runtime, value } = envelope;
    if (!payload.ok) {
        return { status: 'failed', runtime, payload, value };
    }
    if (!value) {
        return { status: 'ambiguous' };
    }
    const valid = command.kind === 'stats'
        ? matchesFleetStats(value, runtime, scope)
        : matchesSuccessValue(command, value, roster);
    return valid
        ? { status: 'success', runtime, payload, value }
        : { status: 'ambiguous' };
}

function matchesSuccessValue(command: FleetCommand, value: JsonComparisonObject, roster: MixedRoster): boolean {
    switch (command.kind) {
        case 'barrier':
            return matchesConnectionRelease(value, roster);
        case 'wait':
            return matchesIfRecorded(value.cancelled, false) && matchesIfRecorded(value.timedOut, false);
        case 'rtc.connect':
            return matchesMixedConnection(value);
    }
    if (!matchesIfRecorded(value.connection, 'absenceRtc') || !matchesIfRecorded(value.transport, 'realtime')) {
        return false;
    }
    const observation = value.sendObservation;
    return observation === undefined || (isJsonObject(observation) && observation.commandId === command.commandId &&
        observation.kind === command.kind && observation.ok === true && observation.errorCode === undefined &&
        matchesIfRecorded(observation.transport, 'realtime') && matchesIfRecorded(observation.status, 'sent') &&
        isNonnegativeNumber(observation.durationMs));
}
