import { hasSameResourceEntryValue } from '../../../../queuebox/resource-entry-observations.ts';
import { ALAdmissionCorruptionError } from '../../../al-admission-decoder.ts';
import type { ALAdmissionWorkWriteContext } from '../../../al-admission-work-backend.ts';
import type { ALOutboundAdmissionEffectStore } from '../al-outbound-admission-effect-store.ts';
import type { ALOutboundAdmissionMutations } from '../al-outbound-admission-mutations.ts';
import type { ALOutboundAdmissionReads } from '../al-outbound-admission-reads.ts';
import type { ALOutboundCommitCandidate } from '../al-outbound-admission-store.ts';
import { ALOutboundFenceConflictError } from './al-outbound-commit-conflicts.ts';

/** The owners of the rows a bundle commit fences. */
export interface ALOutboundCommitFenceOwners<TPrepared> {
    readonly reads: Pick<ALOutboundAdmissionReads<TPrepared>, 'readClientRecord' | 'readMessageVersion'>;
    readonly effectStore: Pick<
        ALOutboundAdmissionEffectStore<TPrepared>,
        'readObservedWorkIssues' | 'readEndedSendIssues'
    >;
    readonly mutations: Pick<ALOutboundAdmissionMutations, 'readGuardConflict' | 'readMessageIdentityConflict'>;
}

/**
 * Every fence the commit owes, re-read inside the write and all at once: the one sender version of the group when the
 * group fences it, then the fences of each bundle. That version decides first and the bundles in order after it, so
 * the read order never changes which fence leaves the write. A fence that moved rejects with the conflict that names
 * it, the one way a conflict leaves the write callback.
 */
export async function readALOutboundCurrentCommitFences<TPrepared>(
    tx: ALAdmissionWorkWriteContext,
    candidates: readonly ALOutboundCommitCandidate<TPrepared>[],
    owners: ALOutboundCommitFenceOwners<TPrepared>
): Promise<void> {
    const { senderId, expectedVersion, fencesSender } = candidates[0]!.bundle;
    const [current, bundleFences] = await Promise.all([
        fencesSender ? owners.reads.readClientRecord(tx, senderId) : undefined,
        Promise.all(candidates.map((candidate) => readALOutboundBundleFenceError(tx, candidate, owners)))
    ]);
    if (fencesSender && current?.version !== expectedVersion) {
        throw new ALOutboundFenceConflictError('sender-version', 'Outbound sender version changed');
    }
    const failed = bundleFences.find((error) => error !== undefined);
    if (failed !== undefined) {
        throw failed;
    }
}

/** One bundle's message version, pending row, observed effect and ended send rows, guarded rows and identity. */
async function readALOutboundBundleFenceError<TPrepared>(
    tx: ALAdmissionWorkWriteContext,
    candidate: ALOutboundCommitCandidate<TPrepared>,
    owners: ALOutboundCommitFenceOwners<TPrepared>
): Promise<Error | undefined> {
    const { bundle, effects, mutations } = candidate;
    const [messageVersion, pending, effectIssues, endedSendIssues, guardConflict, identityConflict] = await Promise.all(
        [
            owners.reads.readMessageVersion(tx, bundle.message),
            bundle.pendingAdmission ? tx.readWork(bundle.pendingAdmission.key) : undefined,
            owners.effectStore.readObservedWorkIssues(tx, effects),
            owners.effectStore.readEndedSendIssues(tx, bundle.endedSends),
            owners.mutations.readGuardConflict(tx, mutations),
            owners.mutations.readMessageIdentityConflict(tx, bundle.mutations)
        ]
    );
    if (messageVersion?.version !== bundle.message.expectedVersion) {
        return new ALOutboundFenceConflictError('message-version', 'Outbound message version changed');
    }
    if (bundle.pendingAdmission && (!pending || !hasSameResourceEntryValue(pending, bundle.pendingAdmission))) {
        return new ALOutboundFenceConflictError('pending-admission', 'Outbound pending admission changed');
    }
    const issues = [...effectIssues, ...endedSendIssues];
    if (issues.length > 0) {
        return new ALOutboundFenceConflictError('observed-work', issues.map((issue) => issue.message).join('; '));
    }
    const fenced = guardConflict ?? identityConflict;
    if (fenced === undefined) {
        return undefined;
    }
    return fenced.kind === 'conflict'
        ? new ALOutboundFenceConflictError('guarded-row', fenced.message)
        : new ALAdmissionCorruptionError(fenced.key, new TypeError(fenced.message));
}
