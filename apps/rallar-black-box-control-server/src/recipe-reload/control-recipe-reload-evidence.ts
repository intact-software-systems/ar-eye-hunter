import { toAlmReloadPair } from '@shared-test/rallar-bb-test/conformance/alm/alm-reload-pair.ts';
import type { ControlCommandEnvelope, ControlResultEnvelope } from '@shared-test/rallar-bb-test/control-protocol.ts';
import {
    RALLAR_BLACK_BOX_TEST_COMMAND_KINDS,
    RALLAR_BLACK_BOX_TEST_RESULT_STATUSES,
    type RallarBlackBoxTestError,
    type RallarBlackBoxTestResult
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { decodeRecipeExecutionSegment } from '@shared-test/rallar-bb-test/recipe/run-recipe-commands.ts';
import { decodeRecord } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import { isJsonRecordValue } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { toCompactedResultEnvelope } from '../control-evidence-compaction.ts';
import type { ControlCommandState, ControlRunState } from '../control-service-state.ts';
import {
    isControlRecipeReloadRoot,
    isReloadChildEnvelope,
    toControlRecipeReloadCommands,
    toPendingControlRecipeReloadRoots,
    type ControlRecipeReloadRoot
} from './control-recipe-reload-commands.ts';
import {
    toControlReloadCleanupId,
    toControlReloadCleanupMetadata
} from './control-reload-cleanup.ts';

export interface ControlRecipeReloadRead {
    readonly root: ControlCommandState;
    readonly run: ControlRunState;
    readonly nowEpochMs: number;
}

export type ControlRecipeReloadStep =
    | { readonly kind: 'wait'; }
    | { readonly kind: 'queue' | 'dispatch'; readonly envelope: ControlCommandEnvelope; }
    | ControlRecipeReloadCompletion;

export interface ControlRecipeReloadCompletion {
    readonly kind: 'complete';
    readonly envelope: ControlResultEnvelope;
}

export interface ControlRecipeReloadCompletionWrite {
    readonly commands: readonly ControlCommandState[];
    readonly results: readonly ControlResultEnvelope[];
}

export interface ControlRecipeReloadResultRead {
    readonly owner: ControlCommandState | undefined;
    readonly command: ControlCommandState | undefined;
    readonly envelope: ControlResultEnvelope;
    readonly existingResult: ControlResultEnvelope | undefined;
}

export function isAdmissibleControlRecipeReloadResult(read: ControlRecipeReloadResultRead): boolean {
    return read.owner === undefined || (
        read.owner !== read.command && read.owner.completedAtEpochMs === undefined &&
        read.command !== undefined && read.existingResult === undefined &&
        isControlRecipeReloadRoot(read.owner.envelope) &&
        toControlRecipeReloadCommands(read.owner.envelope).some((child) =>
            isReloadChildEnvelope(child, read.command!.envelope)
        ) &&
        isControlRecipeReloadResult(read.command, read.envelope)
    );
}

export function computeControlRecipeReloadCompletionWrite(
    read: ControlRecipeReloadRead,
    envelope: ControlResultEnvelope
): ControlRecipeReloadCompletionWrite {
    const children = isControlRecipeReloadRoot(read.root.envelope)
        ? toControlRecipeReloadCommands(read.root.envelope)
        : [];
    const commands = [read.root, ...children.flatMap((child) => read.run.commands.get(child.commandId) ?? [])]
        .map((command) => ({ ...command, completedAtEpochMs: command.completedAtEpochMs ?? read.nowEpochMs }));
    const pair = toAlmReloadPair(read.root.envelope.command);
    const peerId = pair &&
        (pair.sender.commandId === read.root.envelope.commandId ? pair.receiver.commandId : pair.sender.commandId);
    const peer = peerId ? read.run.commands.get(peerId) : undefined;
    const preserve = pair !== undefined && peer?.completedAtEpochMs === undefined;
    const compactChildren = !preserve && peer && isControlRecipeReloadRoot(peer.envelope)
        ? [...children, ...toControlRecipeReloadCommands(peer.envelope)]
        : children;
    const results = compactChildren.flatMap((child) => {
        const result = read.run.results.get(child.commandId);
        return result ? [preserve ? result : toCompactedResultEnvelope(result)] : [];
    });
    return { commands, results: [...results, envelope] };
}

export function isControlRecipeReloadResult(command: ControlCommandState, envelope: ControlResultEnvelope): boolean {
    const result = envelope.result;
    if (
        command.dispatchCount === 0 || envelope.runId !== command.envelope.runId ||
        envelope.agentId !== command.envelope.agentId ||
        envelope.commandId !== command.envelope.commandId || !isReloadChildResult(result) ||
        result.commandId !== envelope.commandId ||
        result.kind !== command.envelope.command.kind || result.ok !== envelope.ok ||
        (result.status === 'ok') !== result.ok
    ) {
        return false;
    }
    if (command.envelope.command.kind === 'agent.reload') {
        return !result.ok || (isJsonRecordValue(result.value) && result.value.reloading === true);
    }
    const children = toReloadSegmentResults(result);
    const recipe = command.envelope.command.kind === 'recipe.run' ? command.envelope.command.recipe : undefined;
    const segment = command.envelope.recipeExecution?.segment;
    const expected = recipe?.commands.slice(segment?.start, segment?.end);
    const actualRange = decodeRecipeExecutionSegment(decodeRecord(decodeRecord(result.value).invocation).segment).right;
    if (
        !children || !expected || !isJsonRecordValue(result.value) ||
        result.value.recipeId !== recipe?.recipeId ||
        (segment !== undefined && (actualRange === undefined || actualRange.start !== segment.start ||
            actualRange.end !== segment.end || actualRange.first !== segment.first)) ||
        children.length > expected.length ||
        (result.ok && children.length !== expected.length)
    ) {
        return false;
    }
    return children.every((child, index) =>
        child.commandId === expected[index].commandId && child.kind === expected[index].kind && (!result.ok || child.ok)
    );
}

export function toReloadCompletion(
    read: ControlRecipeReloadRead,
    status: 'ok' | 'failed' | 'cancelled',
    errorCode: string | undefined
): ControlRecipeReloadCompletion {
    return toRootCompletion(read, status, errorCode === undefined ? undefined : toReloadError(errorCode));
}

/** The root ends for the result that stopped it: one of its own children, its peer's child, or its peer's root. */
export function toStoppedReloadCompletion(
    read: ControlRecipeReloadRead,
    stoppedBy: ControlResultEnvelope
): ControlRecipeReloadCompletion {
    const error = toReloadError('RALLAR_BLACK_BOX_RECIPE_FAILED');
    const cause = stoppedBy.error ?? stoppedBy.result?.error;
    return toRootCompletion(
        read,
        stoppedBy.result?.status === 'cancelled' ? 'cancelled' : 'failed',
        cause === undefined ? error : { ...error, details: cause }
    );
}

function toReloadError(code: string): RallarBlackBoxTestError {
    return { code, message: 'ALM reload recipe stopped before successful completion.' };
}

function toRootCompletion(
    read: ControlRecipeReloadRead,
    status: 'ok' | 'failed' | 'cancelled',
    error: RallarBlackBoxTestError | undefined
): ControlRecipeReloadCompletion {
    const root = read.root.envelope;
    const results = isControlRecipeReloadRoot(root) ? toActualReloadResults(root, read.run) : [];
    const startedAtEpochMs = read.root.dispatchedAtEpochMs ?? read.root.queuedAtEpochMs;
    const endedAtEpochMs = read.nowEpochMs;
    return {
        kind: 'complete',
        envelope: {
            kind: 'result',
            protocolVersion: 1,
            runId: root.runId,
            agentId: root.agentId!,
            commandId: root.commandId,
            ok: status === 'ok',
            error,
            result: {
                commandId: root.commandId,
                kind: 'recipe.run',
                status,
                ok: status === 'ok',
                startedAtEpochMs,
                endedAtEpochMs,
                durationMs: Math.max(0, endedAtEpochMs - startedAtEpochMs),
                value: {
                    recipeId: root.command.kind === 'recipe.run' ? root.command.recipe?.recipeId : undefined,
                    results
                },
                error
            }
        }
    };
}

function toActualReloadResults(
    root: ControlRecipeReloadRoot,
    run: ControlRunState
): readonly RallarBlackBoxTestResult[] {
    const authoredReloads = root.command.recipe.commands.filter((command) => command.kind === 'agent.reload');
    const results: RallarBlackBoxTestResult[] = [];
    let reloadIndex = 0;
    for (const child of toControlRecipeReloadCommands(root)) {
        const authoredReload = child.command.kind === 'agent.reload' ? authoredReloads[reloadIndex++] : undefined;
        const command = run.commands.get(child.commandId);
        const envelope = run.results.get(child.commandId);
        if (
            !command || !envelope || !isReloadChildEnvelope(child, command.envelope) ||
            !isControlRecipeReloadResult(command, envelope) || !envelope.result
        ) {
            continue;
        }
        if (child.command.kind === 'agent.reload') {
            // Only the logical-root projection uses authored identity; retained transport evidence stays unchanged.
            if (authoredReload?.commandId) {
                results.push({ ...envelope.result, commandId: authoredReload.commandId });
            }
        }
        else {
            results.push(...toReloadSegmentResults(envelope.result) ?? []);
        }
    }
    return results;
}

function toReloadSegmentResults(result: RallarBlackBoxTestResult): readonly RallarBlackBoxTestResult[] | undefined {
    if (
        !isJsonRecordValue(result.value) || !Array.isArray(result.value.results) ||
        !result.value.results.every(isReloadChildResult)
    ) {
        return undefined;
    }
    return result.value.results;
}

function isReloadChildResult(value: unknown): value is RallarBlackBoxTestResult {
    return isJsonRecordValue(value) && typeof value.commandId === 'string' &&
        RALLAR_BLACK_BOX_TEST_COMMAND_KINDS.some((kind) => kind === value.kind) &&
        typeof value.ok === 'boolean' &&
        RALLAR_BLACK_BOX_TEST_RESULT_STATUSES.some((status) => status === value.status) &&
        (value.status === 'ok') === value.ok &&
        typeof value.startedAtEpochMs === 'number' && Number.isFinite(value.startedAtEpochMs) &&
        typeof value.endedAtEpochMs === 'number' && Number.isFinite(value.endedAtEpochMs) &&
        value.endedAtEpochMs >= value.startedAtEpochMs &&
        typeof value.durationMs === 'number' && Number.isFinite(value.durationMs) && value.durationMs >= 0;
}

export function toPendingReloadEvidenceIds(commands: Iterable<ControlCommandState>): ReadonlySet<string> {
    const byId = new Map(Array.from(commands, (command) => [command.envelope.commandId, command]));
    const protectedIds = new Set<string>();
    for (const pending of toPendingControlRecipeReloadRoots(byId.values())) {
        const pair = toAlmReloadPair(pending.envelope.command);
        const roots = pair
            ? [byId.get(pair.sender.commandId), byId.get(pair.receiver.commandId)]
            : [pending];
        for (const root of roots) {
            if (!root || !isControlRecipeReloadRoot(root.envelope)) {
                continue;
            }
            protectedIds.add(root.envelope.commandId);
            for (const child of toControlRecipeReloadCommands(root.envelope)) {
                protectedIds.add(child.commandId);
            }
        }
    }
    for (const command of byId.values()) {
        const cleanup = toControlReloadCleanupMetadata(command.envelope);
        if (cleanup && command.completedAtEpochMs === undefined) {
            protectedIds.add(command.envelope.commandId);
            protectedIds.add(cleanup.rootCommandId);
            protectedIds.add(cleanup.targetCommandId);
            protectedIds.add(toControlReloadCleanupId(cleanup, 'recipe.cancel'));
            protectedIds.add(toControlReloadCleanupId(cleanup, 'close'));
        }
    }
    return protectedIds;
}
