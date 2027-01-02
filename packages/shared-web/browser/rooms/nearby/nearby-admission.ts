import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import { requireExactKeys, requireOneOf, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import {
    decodeApplicantName,
    decodeNearbyAdmissionResult,
    decodeNearbyAdmissionStatus,
    decodeNearbyApplication,
    type NearbyAdmissionStatus
} from '@shared/api/nearby/nearby-admission.ts';
import { decodeNearbyHandle } from '@shared/api/nearby/nearby-room.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { readApiBaseUrl } from '../../api-client-config.ts';
import { ApiHttpError } from '../../api/http-error.ts';
import { sendApiHttpRequest } from '../../api/send-api-http-request.ts';
import { toStateGroupHttpPath, toStateScopeHttpPath } from '../../api/state-http-path.ts';
import { browserCredentialStore } from '../../auth/browser-credential-store.ts';
import { BrowserActivity } from '../../browser-activity.ts';
import { GuestRoomRequests } from '../entry/guest-room-requests.ts';
import { saveEventGuestAccess } from '../events/guest-event-access.ts';
import { readNearbyApiBaseUrl } from './nearby-api-address.ts';

interface Selection {
    readonly roomRef: GroupRef;
    readonly kind: 'event' | 'room';
}

function decodeSelectedRoom(scope: StateScope, selection: ReturnType<typeof requireRecord>): Selection {
    const roomRef = decodeExactGroupRef(selection.roomRef, 'Selected room');
    if (!isSameGroupScope(roomRef, scope)) {
        throw new TypeError('Room belongs to another workspace.');
    }
    const kind = requireOneOf(selection.kind, ['event', 'room'], 'Room type');
    return { roomRef, kind };
}

function pendingKey(scope: StateScope) {
    return 'rallar.nearby.' + JSON.stringify([readApiBaseUrl(), scope.applicationId, scope.workspaceId]);
}

/** Holds the saved request that the visitor has taken back, until the server confirms it. */
function withdrawnKey(scope: StateScope) {
    return pendingKey(scope) + '.withdrawn';
}

function path(roomRef: GroupRef) {
    return toStateGroupHttpPath(roomRef, roomRef.groupId) + '/nearby';
}

export namespace NearbyAdmission {
    export interface Request {
        readonly scope: StateScope;
        readonly handle: string;
        readonly displayName: string;
        readonly signal: AbortSignal;
    }

    export interface Visit extends Selection {
        readonly displayName: string;
        readonly application: string;
        readonly requestId: string;
    }
}

/** Only an explicit selection starts a request. Reload resumes the saved intent with the same proof and request ID. */
export class NearbyAdmission {
    readonly visit: NearbyAdmission.Visit;
    private readonly guest: GuestRoomRequests;

    constructor(visit: NearbyAdmission.Visit) {
        this.visit = visit;
        this.guest = new GuestRoomRequests(visit.roomRef, 'room', readNearbyApiBaseUrl());
    }

    static async request(
        { scope, handle, displayName, signal }: NearbyAdmission.Request
    ): Promise<NearbyAdmission.Visit> {
        const body = { handle: decodeNearbyHandle(handle) };
        const name = decodeApplicantName(displayName);
        const response = await sendApiHttpRequest({
            baseUrl: readNearbyApiBaseUrl(),
            method: 'POST',
            path: toStateScopeHttpPath(scope) + '/nearby/resolve',
            body,
            options: { signal, authSession: null }
        });
        const selection = requireRecord(response, 'Nearby destination');
        requireExactKeys(selection, ['roomRef', 'kind'], 'Nearby destination');
        if (selection.roomRef === null) {
            throw new Error('This room is no longer nearby.');
        }
        const target = decodeSelectedRoom(scope, selection);
        signal.throwIfAborted();
        const candidate = JSON.stringify({ ...target, handle, displayName: name, requestId: crypto.randomUUID() });
        const saved = await browserCredentialStore.readOrCreate(pendingKey(scope), candidate);
        const attempt = requireRecord(JSON.parse(saved), 'Saved request');
        if (attempt.handle !== handle || attempt.displayName !== name) {
            throw new Error('Finish the previous request first.');
        }
        return submitSelection(scope, saved, signal);
    }

    /** Finds the saved request. One that the visitor took back is withdrawn here instead, unless the host approved it. */
    static async resume(scope: StateScope, signal: AbortSignal): Promise<NearbyAdmission.Visit | null> {
        const saved = await browserCredentialStore.read(pendingKey(scope));
        if (!saved) {
            return null;
        }
        return await browserCredentialStore.read(withdrawnKey(scope)) === saved
            ? withdrawSelection(scope, saved, signal)
            : submitSelection(scope, saved, signal);
    }

    /** Takes the saved request back, also when its answer never came. After a failure, `resume` tries again. */
    static async withdraw(scope: StateScope, signal: AbortSignal): Promise<void> {
        const saved = await browserCredentialStore.read(pendingKey(scope));
        if (saved) {
            await browserCredentialStore.write(withdrawnKey(scope), saved);
            await withdrawSelection(scope, saved, signal);
        }
    }

    async status(signal: AbortSignal): Promise<NearbyAdmissionStatus> {
        const { application, roomRef } = this.visit;
        let result: NearbyAdmissionStatus;
        try {
            result = decodeNearbyAdmissionStatus(
                await this.guest.post(path(roomRef) + '/status', { application }, signal)
            );
        }
        catch (error) {
            // Approval may outlive the room. The server checks the seat again before returning access.
            if (
                !(error instanceof ApiHttpError && error.status === 403 &&
                    error.mutationFailure?.code === 'guest-access-ended')
            ) {
                throw error;
            }
            result = { status: 'unavailable' };
        }
        signal.throwIfAborted();
        if (result.status === 'admitted') {
            await saveEventGuestAccess(this.guest.key, result.access);
        }
        return result;
    }

    async cancel(signal: AbortSignal): Promise<NearbyAdmissionStatus> {
        const { application, roomRef } = this.visit;
        const { key, attempt, requestId } = await this.guest.decide('.nearby-cancel', 'cancel', '', application);
        const result = decodeNearbyAdmissionResult(
            await this.guest.request(path(roomRef) + '/admissions', key, attempt, requestId, {
                action: 'cancel',
                application
            }, signal)
        );
        await browserCredentialStore.removeIfEqual(key, attempt);
        if (result.status === 'cancelled') {
            return { status: 'cancelled' };
        }
        // The host may have approved before withdrawal committed.
        return this.status(signal);
    }

    /** Pending visitors have no transport. Stop polling on a decision, cancellation or page exit. */
    watch(
        onChange: (status: NearbyAdmissionStatus | null, error: Error | undefined) => void,
        signal: AbortSignal
    ): () => void {
        const controller = new AbortController();
        const activity = new BrowserActivity();
        const stop = () => {
            controller.abort();
            end();
            signal.removeEventListener('abort', stop);
        };
        if (signal.aborted) {
            return () => {};
        }
        const end = startRepeating({
            timers: createDefaultElapsedTimers(),
            firstRun: 'now',
            intervalMs: 2000,
            run: async () => {
                if (!activity.isActive()) {
                    return;
                }
                let result: NearbyAdmissionStatus;
                try {
                    result = await this.status(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]));
                }
                catch (error) {
                    if (!controller.signal.aborted) {
                        onChange(null, toError(error));
                    }
                    return;
                }
                if (controller.signal.aborted) {
                    return;
                }
                if (result.status !== 'pending') {
                    stop();
                }
                onChange(result, undefined);
            }
        });
        signal.addEventListener('abort', stop, { once: true });
        return stop;
    }

    async clear(): Promise<void> {
        const key = pendingKey(this.visit.roomRef);
        const saved = await browserCredentialStore.read(key);
        if (saved && requireRecord(JSON.parse(saved), 'Saved request').requestId === this.visit.requestId) {
            await browserCredentialStore.removeIfEqual(key, saved);
            await browserCredentialStore.removeIfEqual(key + '.' + this.visit.requestId, this.visit.application);
            await browserCredentialStore.removeIfEqual(withdrawnKey(this.visit.roomRef), saved);
        }
    }
}

/** Only the answer names the application to cancel, so a request without one is sent again under the same request ID. */
async function withdrawSelection(
    scope: StateScope,
    saved: string,
    signal: AbortSignal
): Promise<NearbyAdmission.Visit | null> {
    let visit: NearbyAdmission.Visit;
    try {
        visit = await submitSelection(scope, saved, signal);
    }
    catch (error) {
        if (await browserCredentialStore.read(pendingKey(scope)) === saved) {
            throw error;
        }
        // The server refused the request, so there is nothing to withdraw.
        return null;
    }
    const admission = new NearbyAdmission(visit);
    const { status } = await admission.cancel(signal);
    if (status === 'admitted' || status === 'pending') {
        return visit;
    }
    await admission.clear();
    return null;
}

async function submitSelection(scope: StateScope, saved: string, signal: AbortSignal): Promise<NearbyAdmission.Visit> {
    const key = pendingKey(scope);
    const selection = requireRecord(JSON.parse(saved), 'Saved room');
    requireExactKeys(selection, ['roomRef', 'kind', 'handle', 'displayName', 'requestId'], 'Saved room');
    const target = { ...decodeSelectedRoom(scope, selection), displayName: decodeApplicantName(selection.displayName) };
    requireString(selection.requestId, 'Saved request ID');
    const requestId = assertApiMutationRequestId(selection.requestId);
    const receipt = key + '.' + requestId;
    const application = await browserCredentialStore.read(receipt);
    if (application) {
        return { ...target, requestId, application: decodeNearbyApplication(application) };
    }
    const guest = new GuestRoomRequests(target.roomRef, 'room', readNearbyApiBaseUrl());
    const result = decodeNearbyAdmissionResult(
        await guest.request(path(target.roomRef) + '/admissions', key, saved, requestId, {
            action: 'request',
            handle: decodeNearbyHandle(selection.handle),
            displayName: target.displayName
        }, signal)
    );
    if (result.status !== 'pending') {
        await browserCredentialStore.removeIfEqual(key, saved);
        throw new Error(result.status === 'full' ? 'This room is full.' : 'The host is no longer sharing this room.');
    }
    await browserCredentialStore.write(receipt, result.application);
    return { ...target, requestId, application: result.application };
}
