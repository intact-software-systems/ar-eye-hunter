import type { CrdtAppendPolicy } from './crdt-append-policy.ts';
import {
    byteLengthOfRallarCrdtJson,
    hashRallarCrdtUpdateEnvelope,
    validateRallarCrdtUpdateEnvelope,
    type RallarCrdtDocumentMetadata,
    type RallarCrdtTrustedAppendMetadata
} from '@shared/crdt/mod.ts';

import {
    computeCrdtErase,
    computeCrdtLifecycleUpdate,
    computeCrdtProjectionRebuild,
    computeCrdtSnapshotCompact
} from './compute-crdt-administration.ts';
import {
    computeCrdtAcceptedAppendOutcome,
    computeCrdtRejectedOutcome,
    computeCrdtReplayOutcome
} from './compute-crdt-mutation-outcome.ts';
import type {
    CrdtAppendCommand,
    CrdtMutationAttemptFacts,
    CrdtMutationComputed,
    CrdtMutationRead
} from './crdt-mutation-contracts.ts';

export interface ComputeCrdtMutationInput extends CrdtMutationAttemptFacts {
    readonly appendPolicy?: CrdtAppendPolicy;
    readonly serviceId: string;
}

interface NextAppendDocumentInput {
    readonly command: CrdtAppendCommand;
    readonly read: CrdtMutationRead;
    readonly appendSequence: number;
    readonly updateBytes: number;
}

export function computeCrdtMutation(input: ComputeCrdtMutationInput): CrdtMutationComputed {
    const { command, read, serviceId, traceId } = input;
    if (!read.authorized) {
        return computeCrdtRejectedOutcome({
            command,
            read,
            code: read.authorizationCode === 'allowed' ? 'authorization-denied' : read.authorizationCode,
            serviceId,
            traceId
        });
    }
    if (!read.featureDecision.allowed) {
        return computeCrdtRejectedOutcome({ command, read, code: 'feature-disabled', serviceId, traceId });
    }
    switch (command.operation) {
        case 'append':
            return computeCrdtAppend(input);
        case 'rebuild-projection':
            return computeCrdtProjectionRebuild(input);
        case 'compact':
            return computeCrdtSnapshotCompact(input);
        case 'lifecycle':
            return computeCrdtLifecycleUpdate(input);
        case 'erase':
            return computeCrdtErase(input);
    }
}

function computeCrdtAppend(input: ComputeCrdtMutationInput): CrdtMutationComputed {
    const { command, read, serviceId, traceId } = input;
    if (command.operation !== 'append') {
        throw new TypeError('CRDT append computation requires an append command');
    }
    const validation = validateRallarCrdtUpdateEnvelope(command.update);
    if (!validation.valid) {
        return computeCrdtRejectedOutcome({ command, read, code: 'invalid-update', serviceId, traceId });
    }
    const candidateHash = hashRallarCrdtUpdateEnvelope(command.update);
    if (read.existingUpdate) {
        if (read.projection && read.existingAppend?.principalId !== command.actor.principalId) {
            return computeCrdtRejectedOutcome({ command, read, code: 'invalid-update', serviceId, traceId });
        }
        const code = hashRallarCrdtUpdateEnvelope(read.existingUpdate) === candidateHash
            ? null
            : 'duplicate-hash-mismatch';
        return code === null
            ? computeCrdtReplayOutcome({ command, read, serviceId, traceId })
            : computeCrdtRejectedOutcome({ command, read, code, serviceId, traceId });
    }
    if (read.document && read.document.lifecycle !== 'active') {
        return computeCrdtRejectedOutcome({
            command,
            read,
            code: `document-${read.document.lifecycle}`,
            serviceId,
            traceId
        });
    }
    const previousSequence = read.document?.lastAppendSequence ?? 0;
    const projection = read.projection;
    const nextProjection = projection && !projection.claimed
        ? input.appendPolicy?.project(command, projection.previous, previousSequence)
        : null;
    if (projection && nextProjection == null) {
        return computeCrdtRejectedOutcome({ command, read, code: 'invalid-update', serviceId, traceId });
    }
    const updateBytes = byteLengthOfRallarCrdtJson(command.update);
    const quota = read.document?.quota ?? read.featureDecision.policy?.quota;
    // Leave room for the operation that irreversibly closes a bounded document.
    const terminalAllowance = projection && !projection.selection.terminal ? 1 : 0;
    if (
        quota?.maxUpdateCount !== undefined &&
        (read.document?.updateCount ?? 0) >= quota.maxUpdateCount - terminalAllowance
    ) {
        return computeCrdtRejectedOutcome({ command, read, code: 'quota-exceeded', serviceId, traceId });
    }
    if (quota?.maxUpdateBytes !== undefined && updateBytes > quota.maxUpdateBytes) {
        return computeCrdtRejectedOutcome({ command, read, code: 'update-too-large', serviceId, traceId });
    }
    if (
        quota?.maxDocumentBytes !== undefined &&
        (read.document?.storedUpdateBytes ?? 0) + read.storedSnapshotBytes + updateBytes >
            quota.maxDocumentBytes
    ) {
        return computeCrdtRejectedOutcome({ command, read, code: 'quota-exceeded', serviceId, traceId });
    }
    if (
        quota?.maxUpdatesPerMinutePerActor !== undefined &&
        read.actorUpdatesInWindow >= quota.maxUpdatesPerMinutePerActor
    ) {
        return computeCrdtRejectedOutcome({ command, read, code: 'rate-limited', serviceId, traceId });
    }
    const appendSequence = (read.document?.lastAppendSequence ?? 0) + 1;
    const append: RallarCrdtTrustedAppendMetadata = {
        appendSequence,
        acceptedAtEpochMs: command.capturedAtEpochMs,
        actorId: command.actor.actorId,
        principalId: command.actor.principalId,
        sessionId: command.actor.sessionId,
        serverId: command.actor.serverId,
        authorizationScope: command.authorizationScope,
        acceptedUpdateHash: candidateHash
    };
    const document = nextAppendDocument({ command, read, appendSequence, updateBytes });
    const accepted = computeCrdtAcceptedAppendOutcome({ command, read, document, append, serviceId, traceId });
    return projection && nextProjection != null
        ? { ...accepted, projectionWrite: { documentKey: command.documentKey, sequence: appendSequence, value: nextProjection, claimKeysJson: projection.claimKeysJson } }
        : accepted;
}

function nextAppendDocument(input: NextAppendDocumentInput): RallarCrdtDocumentMetadata {
    const { command, read, appendSequence, updateBytes } = input;
    const current = read.document;
    if (current) {
        return {
            ...current,
            documentRevision: current.documentRevision + 1,
            updatedAtEpochMs: command.capturedAtEpochMs,
            lastAppendSequence: appendSequence,
            updateCount: current.updateCount + 1,
            storedUpdateBytes: current.storedUpdateBytes + updateBytes
        };
    }
    return {
        document: command.document,
        documentKey: command.documentKey,
        documentRevision: 1,
        lifecycle: 'active',
        createdAtEpochMs: command.capturedAtEpochMs,
        updatedAtEpochMs: command.capturedAtEpochMs,
        archivedAtEpochMs: null,
        destroyedAtEpochMs: null,
        lastAppendSequence: 1,
        updateCount: 1,
        snapshotCount: 0,
        storedUpdateBytes: updateBytes,
        retention: read.featureDecision.policy?.retention ?? null,
        quota: read.featureDecision.policy?.quota ?? null,
        projectionIds: []
    };
}
