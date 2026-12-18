import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { JsonValue } from '../../../json-compare/compare-json-values.ts';
import { isRallarBlackBoxTestResult } from '../../composite-results.ts';
import type { ControlResultEnvelope } from '../../control-protocol.ts';
import type { ControlRunSnapshot } from '../../control-snapshots.ts';
import { parseDistributedArtifactPipeline } from '../../distributed-artifact-pipeline.ts';
import { RTC_NO_PEERS_CODE } from '../../distributed-run-analysis/to-distributed-failure-explanation.ts';
import { decodeControlDistributedRunArtifactBundle } from '../../schema/control-artifact-envelope.ts';
import { toDistributedRunBundleContent } from '../to-distributed-run-artifact-content.ts';
import { FLEET_COMMANDS } from './decode-fleet-command-envelope.ts';
import { decodeFleetPeerIds } from './decode-fleet-formation-diagnostic.ts';
import {
    decodeConnection,
    MIXED_RECIPE_ID,
    toMixedStartCommandId
} from './decode-mixed-rtc-evidence.ts';

export interface MixedRtcDiagnosis {
    readonly starts: Readonly<
        { dispatched: number; completed: number; withResult: number; missingResult: number; ambiguousResult: number; }
    >;
    readonly sends: Readonly<{ failed: number; noPeers: number; }>;
    readonly connectReadiness: Readonly<{ missing: number; empty: number; nonempty: number; }>;
    readonly streams: Readonly<{ events: boolean; results: boolean; }>;
    readonly snapshotEvents: number;
}

interface RecipeEvidence {
    readonly readiness: keyof MixedRtcDiagnosis['connectReadiness'];
    readonly failed: boolean;
    readonly noPeers: boolean;
}

const sendCommand = FLEET_COMMANDS.find((command) => command.kind === 'rtc.send');

export function computeMixedRtcDiagnosis(value: JsonValue): Either<string, MixedRtcDiagnosis> {
    const bundle = decodeControlDistributedRunArtifactBundle(value).right;
    if (!bundle) {
        return Either.ofLeft('Invalid distributed export');
    }
    // Read only snapshots so the artifact pipeline cannot substitute JSONL rows for absent control evidence.
    const files = bundle.files;
    const parsed = parseDistributedArtifactPipeline({
        'distributed-run.json': files['distributed-run.json'],
        'control-run.json': files['control-run.json']
    }, { projection: 'literal-loose-files' });
    const content = toDistributedRunBundleContent(parsed).right;
    if (!content || content.controlRun.status !== 'recorded') {
        return Either.ofLeft('Missing or invalid distributed or control snapshot');
    }
    const { distributedRun } = content;
    const snapshot = content.controlRun.snapshot;
    if (
        bundle.distributedRunId !== distributedRun.distributedRunId || distributedRun.controlRunId !== snapshot.runId ||
        distributedRun.distributedRunId !== 'dist-' + snapshot.runId
    ) {
        return Either.ofLeft('Unrelated run snapshots');
    }
    const starts = distributedRun.commandLinks.filter((link) =>
        link.phase === 'start' &&
        link.commandId === toMixedStartCommandId(snapshot.runId, link.agentId) &&
        (!link.recipeId || link.recipeId === MIXED_RECIPE_ID) && distributedRun.targetAgentIds.includes(link.agentId)
    );
    const commandIds = new Set(starts.map((link) => link.commandId));
    if (commandIds.size === 0 || commandIds.size !== starts.length) {
        return Either.ofLeft('Missing or ambiguous mixed RTC starts');
    }
    const streams = {
        events: Boolean(files['events.jsonl']?.trim()),
        results: Boolean(files['results.jsonl']?.trim())
    };
    return Either.ofRight(computeStartEvidence(snapshot, commandIds, streams));
}

function computeStartEvidence(
    snapshot: ControlRunSnapshot,
    commandIds: ReadonlySet<string>,
    streams: MixedRtcDiagnosis['streams']
): MixedRtcDiagnosis {
    const starts = { dispatched: 0, completed: 0, withResult: 0, missingResult: 0, ambiguousResult: 0 };
    const sends = { failed: 0, noPeers: 0 };
    const connectReadiness = { missing: 0, empty: 0, nonempty: 0 };
    for (const commandId of commandIds) {
        const command = resolveDispatchedStart(snapshot, commandId);
        if (!command) {
            continue;
        }
        starts.dispatched++;
        if (command.completedAtEpochMs !== undefined) {
            starts.completed++;
        }
        const matches = snapshot.results.filter((result) =>
            result.commandId === commandId &&
            result.agentId === command.envelope.agentId && !result.replayed
        );
        if (matches.length === 0) {
            starts.missingResult++;
            continue;
        }
        if (matches.length !== 1) {
            starts.ambiguousResult++;
            continue;
        }
        starts.withResult++;
        const evidence = computeRecipeEvidence(matches[0]);
        connectReadiness[evidence.readiness]++;
        if (evidence.failed) {
            sends.failed++;
            sends.noPeers += Number(evidence.noPeers);
        }
    }
    return { starts, sends, connectReadiness, streams, snapshotEvents: snapshot.events.length };
}

function resolveDispatchedStart(snapshot: ControlRunSnapshot, commandId: string) {
    const commands = snapshot.commands.filter((command) => command.envelope.commandId === commandId);
    if (commands.length !== 1) {
        return undefined;
    }
    const command = commands[0];
    const { agentId, command: recipe } = command.envelope;
    if (
        command.dispatchCount < 1 || command.dispatchedAtEpochMs === undefined ||
        recipe.kind !== 'recipe.run' || (recipe.recipe && recipe.recipe.recipeId !== MIXED_RECIPE_ID) ||
        !agentId || commandId !== toMixedStartCommandId(snapshot.runId, agentId)
    ) {
        return undefined;
    }
    return command;
}

function computeRecipeEvidence(envelope: ControlResultEnvelope): RecipeEvidence {
    const { result } = envelope;
    if (
        !isRallarBlackBoxTestResult(result) || result.commandId !== envelope.commandId ||
        result.kind !== 'recipe.run' ||
        result.replayed || !isApiJsonObject(result.value) || !Array.isArray(result.value.results) ||
        (result.value.recipeId !== undefined && result.value.recipeId !== MIXED_RECIPE_ID)
    ) {
        return { readiness: 'missing', failed: false, noPeers: false };
    }
    const children = result.value.results.filter(isApiJsonObject);
    const connection = decodeConnection(envelope.runId, children);
    const ready = decodeFleetPeerIds(connection?.readyPeerIds)?.strictSet;
    const sends = children.filter((child) => child.commandId === sendCommand?.commandId);
    const send = sends[0];
    const failed = sends.length === 1 && isRallarBlackBoxTestResult(send) && send.kind === 'rtc.send' &&
        !send.ok && send.status === 'failed' && !send.replayed;
    return {
        readiness: ready === undefined ? 'missing' : ready.size === 0 ? 'empty' : 'nonempty',
        failed,
        noPeers: failed && send.error?.code === RTC_NO_PEERS_CODE
    };
}
