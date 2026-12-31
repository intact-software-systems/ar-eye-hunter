import type { NearbyAdmissionResult } from '@shared/api/nearby/nearby-admission.ts';
import { computeRuntimeStateGuardedBatchWrite } from '../../runtime-state/guarded-batch/compute-runtime-state-guarded-batch-write.ts';
import {
    computeRuntimeStateObservations,
    type RuntimeStateObservations
} from '../../runtime-state/observation/runtime-state-observation.ts';
import { RuntimeStateWriteConflictError } from '../../runtime-state/optimistic-runtime-state-write.ts';
import type { RuntimeStateConditionalBatch } from '../../runtime-state/postgres/write-runtime-state-conditional-batch.ts';
import type { RuntimeStateEntry } from '../../runtime-state/runtime-state-repository.ts';
import type { GroupMutationComputedWrite } from '../group-state/mutation/group-mutation-contracts.ts';
import {
    computeGuestAdmissionChange,
    type GuestAdmissionChange
} from '../group-state/mutation/membership/guest-admission-change.ts';
import { GROUPS_NAMESPACE } from '../group-state/persistence/group-state-runtime-namespaces.ts';
import {
    nearbyApplicationKey,
    proofFromRequest,
    proofSlot,
    type NearbyAdmissionCommand,
    type NearbyProof
} from './nearby-application.ts';
import type { NearbyLease, NearbyStorageRead } from './nearby-storage.ts';
import type { NearbyRoomAuthority } from './read-nearby-room.ts';

export interface AdmissionTarget {
    readonly command: NearbyAdmissionCommand;
    readonly lease: NearbyStorageRead['lease'];
    readonly authority: NearbyRoomAuthority;
    readonly proof: NearbyProof;
    readonly entry: RuntimeStateEntry | null;
}

export interface AdmissionRead extends AdmissionTarget {
    readonly change: GuestAdmissionChange.Read;
}

interface AdmissionWrite {
    readonly validBeforeEpochMs: number;
    readonly group: GroupMutationComputedWrite;
    readonly binding: RuntimeStateConditionalBatch;
    readonly observations: RuntimeStateObservations;
}

interface AdmissionDecision {
    readonly result: NearbyAdmissionResult;
    readonly write: AdmissionWrite | null;
}

export function liveApplication(proof: NearbyProof, lease: NearbyLease, now: number): boolean {
    // Network keys rotate. An accepted application follows its original advertisement until its own deadline.
    return proof.handle === lease.handle && proof.expiresAtEpochMs > now;
}

/** The host's lease stays under the previous key until its next renewal, so a request submitted then names that key. */
export function toAdvertisedNetwork(target: AdmissionTarget, previousNetwork: string | null): AdmissionTarget {
    const { command, lease } = target;
    const { request } = command;
    if (request.action !== 'request' || previousNetwork === null || lease.value?.network !== previousNetwork) {
        return target;
    }
    const advertised = { ...command, request: { ...request, network: previousNetwork } };
    return { ...target, command: advertised, proof: proofFromRequest(advertised) };
}

/** The same target must be live before reserving an inbox row and at each delivery attempt. */
export function canSubmitAdmission(target: AdmissionTarget, now: number): boolean {
    const { authority, lease, command, proof, entry } = target;
    const { principalId, sessionId, request } = command;
    if (
        !lease.value || lease.value.expiresAtEpochMs <= now ||
        authority.hostGeneration !== lease.value.hostGeneration
    ) {
        return false;
    }
    if (request.action === 'request') {
        return proof.handle === lease.value.handle && proof.network === lease.value.network &&
            proof.principalId === principalId &&
            proof.guestTransport.sessionId === sessionId &&
            (authority.pending.length < 32 || authority.pending.some((member) => member.principalId === principalId));
    }
    if (
        !entry || !liveApplication(proof, lease.value, now) ||
        !authority.pending.some((member) =>
            member.principalId === proof.principalId && member.stamp === 'request-' + request.application
        )
    ) {
        return false;
    }
    return request.action === 'cancel'
        ? proof.principalId === principalId && proof.guestTransport.sessionId === sessionId
        : lease.value.principalId === principalId && lease.value.sessionId === sessionId;
}

export function computeNearbyAdmission(read: AdmissionRead | null): AdmissionDecision {
    const unavailable: AdmissionDecision = { result: { status: 'unavailable' }, write: null };
    if (!read?.lease.entry) {
        return unavailable;
    }
    const { authority, lease, command, proof, entry, change } = read;
    const { roomRef, request } = command;
    const { action } = request;
    const now = change.input.nowEpochMs;
    const application = nearbyApplicationKey(command);
    if (command.expiresAtEpochMs <= now || !canSubmitAdmission(read, now)) {
        return unavailable;
    }
    const groupFence = authority.fences.find((fence) => fence.namespace === GROUPS_NAMESPACE);
    if (groupFence?.operation !== 'update-exact' || groupFence.expectedRevision !== change.read.group?.entry.revision) {
        throw new RuntimeStateWriteConflictError();
    }
    const group = computeGuestAdmissionChange(change);
    if (typeof group === 'string') {
        return { result: { status: group }, write: null };
    }
    const slot = proofSlot(roomRef, application);
    const guard = entry
        ? { ...slot, operation: 'delete' as const, expectedRevision: entry.revision }
        : {
            ...slot,
            operation: 'insert' as const,
            value: JSON.stringify(command),
            expireAtTimestamp: proof.expiresAtEpochMs
        };
    // Every lease change fences the same group. Observe its exact generation after taking the group CAS,
    // without rewriting the lease and making an unrelated host renewal fail.
    const observations = computeRuntimeStateObservations([{
        namespace: lease.namespace,
        key: lease.key,
        entry: read.lease.entry
    }]);
    const binding = {
        creation: null,
        inserts: [],
        batch: computeRuntimeStateGuardedBatchWrite({
            guard,
            effects: authority.fences.filter((fence) => fence.namespace !== GROUPS_NAMESPACE)
        })
    };
    const result: NearbyAdmissionResult = action === 'request'
        ? { status: 'pending', application }
        : { status: action === 'approve' ? 'approved' : action === 'cancel' ? 'cancelled' : 'declined' };
    const validBeforeEpochMs = Math.min(
        authority.validBeforeEpochMs,
        command.expiresAtEpochMs,
        proof.expiresAtEpochMs,
        read.lease.entry.expireAtTimestamp
    );
    return { result, write: { group, binding, observations, validBeforeEpochMs } };
}
