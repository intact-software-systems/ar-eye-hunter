import {
    requireEpoch,
    requireExactKeys,
    requireOneOf,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import {
    decodeApplicantName,
    decodeNearbyAdmissionResult,
    decodeNearbyApplication,
    type NearbyAdmissionResult
} from '@shared/api/nearby/nearby-admission.ts';
import { decodeNearbyHandle } from '@shared/api/nearby/nearby-room.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import type { RuntimeStateEntry, RuntimeStateRepositoryLike } from '../../runtime-state/runtime-state-repository.ts';
import {
    assertGuestTransport,
    type GroupGuestAdmission
} from '../group-state/mutation/membership/group-guest-admission.ts';
import { groupStateChildStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import type { JsonWireValue } from '../protocol/json-wire-identity.ts';
import { decodeNearbyNetwork } from './nearby-command.ts';
import type { NearbyRoomIssuer } from './read-nearby-room.ts';

export interface NearbyApplication extends NearbyRoomIssuer {
    readonly requestId: string;
    readonly request:
        | {
            readonly action: 'request';
            readonly handle: string;
            /** A missing ingress hint permits only a lookup of the retained AppInbox winner. */
            readonly network: string | null;
            readonly displayName: string;
            readonly accessTokenDigest: string;
        }
        | { readonly action: 'cancel' | 'approve' | 'decline'; readonly application: string; };
}

export interface NearbyAdmissionCommand extends NearbyApplication {
    readonly expiresAtEpochMs: number;
}

export interface NearbyProof {
    readonly handle: string;
    readonly network: string;
    readonly principalId: string;
    readonly displayName: string;
    readonly guestTransport: GroupGuestAdmission.Transport;
    readonly expiresAtEpochMs: number;
}

export function nearbyApplicationKey(command: NearbyAdmissionCommand): string {
    if (command.request.action !== 'request') {
        return command.request.application;
    }
    // The member stamp binds the complete retained proof, including its guest transport and deadline.
    return computeSha256CanonicalJson(command);
}

export function decodeAdmissionReceipt(value: JsonWireValue, command: NearbyAdmissionCommand): NearbyAdmissionResult {
    const result = decodeNearbyAdmissionResult(value);
    if (
        result.status === 'pending' &&
        (command.request.action !== 'request' || result.application !== nearbyApplicationKey(command))
    ) {
        throw new TypeError('Retained application differs from visitor');
    }
    return result;
}

export function decodeAdmissionCommand(value: unknown): NearbyAdmissionCommand {
    const command = requireRecord(value, 'Nearby admission');
    requireExactKeys(
        command,
        ['roomRef', 'principalId', 'sessionId', 'requestId', 'request', 'expiresAtEpochMs'],
        'Nearby admission'
    );
    const roomRef = decodeExactGroupRef(command.roomRef, 'Nearby destination');
    const { principalId, sessionId, requestId, expiresAtEpochMs } = command;
    requireString(principalId, 'Guest');
    requireString(sessionId, 'Guest session');
    requireString(requestId, 'Nearby request');
    requireEpoch(expiresAtEpochMs, 'Nearby deadline');
    const actor = {
        roomRef,
        principalId,
        sessionId,
        requestId: assertApiMutationRequestId(requestId),
        expiresAtEpochMs
    };
    const body = requireRecord(command.request, 'Admission');
    const action = requireOneOf(body.action, ['request', 'approve', 'decline', 'cancel'], 'Admission action');
    if (action === 'request') {
        requireExactKeys(body, ['action', 'handle', 'network', 'displayName', 'accessTokenDigest'], 'Admission proof');
        requireString(body.accessTokenDigest, 'Transport digest');
        const accessTokenDigest = body.accessTokenDigest;
        assertGuestTransport({ sessionId, accessTokenDigest });
        return {
            ...actor,
            request: {
                action,
                handle: decodeNearbyHandle(body.handle),
                network: expiresAtEpochMs === 0 && body.network === null ? null : decodeNearbyNetwork(body.network),
                displayName: decodeApplicantName(body.displayName),
                accessTokenDigest
            }
        };
    }
    requireExactKeys(body, ['action', 'application'], 'Admission decision');
    return { ...actor, request: { action, application: decodeNearbyApplication(body.application) } };
}

export function proofSlot(roomRef: GroupRef, application: string) {
    return { namespace: 'nearby:application', key: groupStateChildStorageKey(roomRef, 'application', application) };
}

interface StoredNearbyProof {
    readonly entry: RuntimeStateEntry;
    readonly proof: NearbyProof;
}

/** This is only the private material needed to finish a pending member. The member owns the decision. */
export async function readNearbyProof(
    runtime: Pick<RuntimeStateRepositoryLike, 'findEntry'>,
    roomRef: GroupRef,
    application: string
): Promise<StoredNearbyProof | null> {
    const slot = proofSlot(roomRef, application);
    const entry = await runtime.findEntry(slot.namespace, slot.key);
    if (!entry) {
        return null;
    }
    const command = decodeAdmissionCommand(JSON.parse(entry.value));
    if (
        entry.key !== slot.key || nearbyApplicationKey(command) !== application ||
        command.expiresAtEpochMs !== entry.expireAtTimestamp ||
        proofSlot(command.roomRef, application).key !== slot.key
    ) {
        throw new TypeError('Nearby proof belongs to another request');
    }
    return { entry, proof: proofFromRequest(command) };
}

export function proofFromRequest(command: NearbyAdmissionCommand): NearbyProof {
    const { request, sessionId, principalId, expiresAtEpochMs } = command;
    if (request.action !== 'request' || request.network === null) {
        throw new TypeError('Expected a nearby application');
    }
    const { network, handle, displayName, accessTokenDigest } = request;
    return {
        handle,
        network,
        displayName,
        guestTransport: { sessionId, accessTokenDigest },
        principalId,
        expiresAtEpochMs
    };
}
