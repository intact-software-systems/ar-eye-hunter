import type { GroupRef } from '@shared/api/group-types.ts';
import type { NearbyAdmissionResult, NearbyApplicant } from '@shared/api/nearby/nearby-admission.ts';
import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
import { RuntimeStateWriteConflictError } from '../../runtime-state/optimistic-runtime-state-write.ts';
import { readRuntimeStateObservationsCurrent } from '../../runtime-state/postgres/read-runtime-state-observations-current.ts';
import { writeRuntimeStateConditionalBatch } from '../../runtime-state/postgres/write-runtime-state-conditional-batch.ts';
import type { AppInboxMessageContext } from '../app-inbox/app-inbox-contracts.ts';
import { validateComputedProjection } from '../computed-data-validation.ts';
import { readGuestAdmissionChange } from '../group-state/mutation/membership/guest-admission-change.ts';
import { writeGroupMutation } from '../group-state/mutation/write/write-group-mutation.ts';
import { timeRallarAsync } from '../observability/timing.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import { decodeJsonWireValue } from '../protocol/json-wire-identity.ts';
import {
    canSubmitAdmission,
    computeNearbyAdmission,
    liveApplication,
    toAdvertisedNetwork,
    type AdmissionRead,
    type AdmissionTarget
} from './compute-nearby-admission.ts';
import {
    decodeAdmissionCommand,
    decodeAdmissionReceipt,
    nearbyApplicationKey,
    proofFromRequest,
    readNearbyProof,
    type NearbyAdmissionCommand,
    type NearbyApplication
} from './nearby-application.ts';
import type { NearbyService } from './nearby-service.ts';
import { readNearbyLease } from './nearby-storage.ts';
import { readNearbyRoom, type NearbyRoomIssuer } from './read-nearby-room.ts';

export namespace NearbyAdmissionService {
    export interface Dependencies extends Omit<NearbyService.Dependencies, 'createHandle'> {
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
    }
}

export class NearbyAdmissionService {
    private readonly dependencies: NearbyAdmissionService.Dependencies;
    private readonly admission: RallarServerAppInbox.Operation<NearbyAdmissionCommand, NearbyAdmissionResult>;

    constructor(dependencies: NearbyAdmissionService.Dependencies) {
        this.dependencies = dependencies;
        this.admission = dependencies.appInbox.register({
            type: 'app:rallar-nearby:admission',
            decodeEnvelope: ({ data }) => decodeAdmissionCommand(data),
            encodeEnvelope: (command) => ({ data: decodeJsonWireValue(command, 'Nearby admission') }),
            toBinding: ({ roomRef, principalId, requestId }) => ({
                contextId: computeSha256CanonicalJson({ roomRef, principalId }),
                resourceId: requestId
            }),
            toLogicalCommand: (command) =>
                decodeJsonWireValue({
                    ...command,
                    expiresAtEpochMs: 0,
                    request: command.request.action === 'request'
                        ? { ...command.request, network: null }
                        : command.request
                }, 'Nearby admission intent'),
            materialize: (command) => ({ ...command, expiresAtEpochMs: dependencies.nowEpochMs() + 120_000 }),
            encodeResult: (result) => decodeJsonWireValue(result, 'Nearby outcome'),
            decodeResult: decodeAdmissionReceipt,
            writeQueuedCommand: (command, context) => this.writeQueuedCommand(command, context)
        });
    }

    /** `previousNetwork` is the visitor's key of one lease lifetime ago, or null without a trusted observation. */
    async prepare(input: NearbyApplication, previousNetwork: string | null, traceId: string) {
        const command = { ...input, expiresAtEpochMs: 0 };
        // The retained result survives expiry or consumption of the original proof.
        const retained = await this.admission.readAdmission(command);
        if (retained) {
            return { enqueue: async () => retained };
        }
        if (command.request.action === 'request' && command.request.network === null) {
            return null;
        }
        const now = this.dependencies.nowEpochMs();
        const observed = await this.readTarget(command, now);
        const target = observed && toAdvertisedNetwork(observed, previousNetwork);
        if (!target || !canSubmitAdmission(target, now)) {
            return null;
        }
        return { enqueue: () => this.admission.enqueue({ command: target.command, traceId }) };
    }

    async applicants(issuer: NearbyRoomIssuer): Promise<readonly NearbyApplicant[]> {
        const { runtime, nowEpochMs } = this.dependencies;
        const now = nowEpochMs();
        const { value: lease } = await readNearbyLease(runtime, issuer.roomRef);
        if (
            !lease || lease.expiresAtEpochMs <= now || lease.sessionId !== issuer.sessionId ||
            lease.principalId !== issuer.principalId
        ) {
            return [];
        }
        const authority = await readNearbyRoom(this.dependencies, issuer, now);
        if (!authority || authority.hostGeneration !== lease.hostGeneration) {
            return [];
        }
        const applicants = await Promise.all(authority.pending.map(async (member) => {
            if (!member.stamp?.startsWith('request-')) {
                return null;
            }
            const application = member.stamp.slice('request-'.length);
            const binding = await readNearbyProof(runtime, issuer.roomRef, application);
            if (
                !binding || binding.proof.principalId !== member.principalId ||
                !liveApplication(binding.proof, lease, now)
            ) {
                return null;
            }
            return { application, displayName: binding.proof.displayName };
        }));
        return applicants.filter((applicant) => applicant !== null);
    }

    async status(roomRef: GroupRef, principalId: string, application: string) {
        const { groups, runtime, nowEpochMs } = this.dependencies;
        const visitor = { ...roomRef, principalId };
        let member = await groups.findMember(visitor);
        if (member?.status === 'pending' && member.updated.requestId === 'request-' + application) {
            const [binding, { value: lease }] = await Promise.all([
                readNearbyProof(runtime, roomRef, application),
                readNearbyLease(runtime, roomRef)
            ]);
            const now = nowEpochMs();
            if (
                lease && lease.expiresAtEpochMs > now && binding?.proof.principalId === principalId &&
                liveApplication(binding.proof, lease, now)
            ) {
                const authority = await readNearbyRoom(this.dependencies, lease, now);
                if (authority?.hostGeneration === lease.hostGeneration) {
                    return 'pending';
                }
            }
            // A decision can consume the proof between the membership and lease reads.
            member = await groups.findMember(visitor);
        }
        const stamp = member?.updated.requestId;
        if (member?.status === 'active' && member.guestLease && member.joined?.requestId === 'approve-' + application) {
            return 'admitted';
        }
        if (member?.status === 'left' && stamp === 'decline-' + application) {
            return 'declined';
        }
        if (member?.status === 'left' && stamp === 'cancel-' + application) {
            return 'cancelled';
        }
        return 'unavailable';
    }

    private async readTarget(command: NearbyAdmissionCommand, now: number): Promise<AdmissionTarget | null> {
        const { runtime } = this.dependencies;
        const { roomRef, request } = command;
        const lease = await readNearbyLease(runtime, roomRef);
        if (!lease.value) {
            return null;
        }
        const binding = request.action === 'request'
            ? { entry: null, proof: proofFromRequest(command) }
            : await readNearbyProof(runtime, roomRef, request.application);
        if (!binding) {
            return null;
        }
        const authority = await readNearbyRoom(this.dependencies, lease.value, now);
        return authority ? { command, lease, authority, ...binding } : null;
    }

    private async read(command: NearbyAdmissionCommand, traceId: string): Promise<AdmissionRead | null> {
        const { groups, nowEpochMs, serviceId, finishedRetentionMs } = this.dependencies;
        const { roomRef, request, principalId, sessionId } = command;
        const now = nowEpochMs();
        const target = await this.readTarget(command, now);
        if (!target) {
            return null;
        }
        const { proof } = target;
        const { action } = request;
        const actor = action === 'approve' || action === 'decline' ? { principalId, sessionId } : null;
        const change = await readGuestAdmissionChange(groups, {
            roomRef,
            principalId: proof.principalId,
            displayName: proof.displayName,
            guestTransport: proof.guestTransport,
            expiresAtEpochMs: proof.expiresAtEpochMs,
            action,
            actor,
            requestId: action + '-' + nearbyApplicationKey(command),
            traceId,
            nowEpochMs: now,
            serviceId,
            finishedRetentionMs
        });
        return { ...target, change };
    }

    private async writeQueuedCommand(
        command: NearbyAdmissionCommand,
        context: AppInboxMessageContext<NearbyAdmissionResult>
    ) {
        const { appInbox, timing } = this.dependencies;
        const event = {
            component: 'nearby-admission',
            traceId: context.message.id.traceId,
            requestId: command.requestId
        };
        const read = await timeRallarAsync(
            timing,
            { ...event, operation: 'read' },
            () => this.read(command, event.traceId)
        );
        const computed = await timeRallarAsync(
            timing,
            { ...event, operation: 'compute' },
            async () => computeNearbyAdmission(read)
        );
        const issues = await timeRallarAsync(
            timing,
            { ...event, operation: 'validate' },
            async () => validateComputedProjection(computeNearbyAdmission(read), computed, 'Nearby admission')
        );
        if (issues[0]) {
            throw issues[0].cause;
        }
        const { write, result } = computed;
        return await timeRallarAsync(
            timing,
            { ...event, operation: 'commit' },
            () =>
                appInbox.commit(context, result, {
                    validBeforeEpochMs: write?.validBeforeEpochMs ?? null,
                    timing: { sink: timing, event: { ...event, operation: 'write' } },
                    write: async (transaction) => {
                        if (!write) {
                            return;
                        }
                        await writeGroupMutation(transaction, write.group);
                        if (!await readRuntimeStateObservationsCurrent(transaction, write.observations)) {
                            throw new RuntimeStateWriteConflictError();
                        }
                        await writeRuntimeStateConditionalBatch(transaction, write.binding);
                    }
                })
        );
    }
}
