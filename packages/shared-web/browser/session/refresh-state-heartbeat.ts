import type { AuthSession, ClientInfo } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import {
    validateAuthoritativeClientSnapshot,
    validateAuthoritativeGroupSnapshot
} from '@shared/api/authoritative-state-validation.ts';
import type { ClientSnapshot } from '@shared/api/client-types.ts';
import type { GroupPresencePublicationKey, GroupSnapshot } from '@shared/api/group-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { Command, CommandCancelledError } from '@shared/cache/Command.ts';
import type { CommandsOrchestratorPolicies } from '@shared/cache/CommandsOrchestrator.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { readStateClientSnapshot } from '../state-read/point-read.ts';

import { toApiMutationWorkflowRequestId } from '@shared-web/browser/state-read/state-workflow-support.ts';

import { ApiHttpError } from '../api/http-error.ts';
import { isDefinitiveApiMutationFailure, shouldRetryApiMutation } from '../api/is-definitive-api-mutation-failure.ts';
import { defaultStateScope } from '../api/state-http-path.ts';
import { roomGroupStateHttpApi } from '../rooms/room-group-state-http-api.ts';
import {
    heartbeatStateClientSession,
    type HeartbeatStateClientSessionHttpInput
} from './client-session-http-api.ts';

export const DEFAULT_STATE_HEARTBEAT_TTL_MSECS = 120000;

export type StateHeartbeatWorkflowValue = ClientSnapshot | GroupSnapshot;

export interface RefreshStateHeartbeatOptions {
    /** False leaves the client session alone: a room lease can be shorter than the time its session needs no renewal. */
    readonly isClientRenewalDue: boolean;
    /** The browser's own generation; the group heartbeats fall back to it when a group snapshot lacks the session. */
    readonly generationId: string;
    /** The open socket's generation, which the client session must keep; undefined while no socket is open. */
    readonly wsConnectionGenerationId: string | undefined;
    /** The browser's cached snapshot of its principal; absent until the server's connect snapshot has arrived. */
    readonly clientSnapshot: ClientSnapshot | undefined;
    /** What each group heartbeat registers on the page's presence row. */
    readonly publicationKey: GroupPresencePublicationKey | null;
    readonly scope?: StateScope;
    readonly authSession?: AuthSession;
    readonly heartbeatAtEpochMs: number;
    readonly ttlMs?: number;
    readonly groupTtlMs?: number;
    readonly policies?: CommandsOrchestratorPolicies<StateHeartbeatWorkflowValue>;
}

export interface RoomHeartbeatFailure {
    /** The room as the page held it when it asked for the renewal. */
    readonly observed: GroupSnapshot;
    readonly error: Error;
}

export interface RefreshStateHeartbeatResult {
    /** Undefined when no client renewal was due or a guest's read failed, so the caller holds nothing newer than it did. */
    readonly client: ClientSnapshot | undefined;
    /** The renewed rooms only. */
    readonly groups: GroupSnapshot[];
    /** The rooms the server will not renew. */
    readonly refusals: readonly RoomHeartbeatFailure[];
    /** The first room failure that another attempt may cure. */
    readonly retryableFailure: Error | undefined;
    readonly heartbeatAtEpochMs: number;
    readonly expiresAtEpochMs: number;
}

interface ClientHeartbeatRequestInput {
    readonly clientData: ClientInfo;
    readonly generationId: string;
    readonly heartbeatAtEpochMs: number;
    readonly expiresAtEpochMs: number;
}

type HeartbeatCommandPolicy = CommandsOrchestratorPolicies<StateHeartbeatWorkflowValue>['command'];

export async function refreshStateHeartbeat(
    clientData: ClientInfo,
    observedGroups: readonly GroupSnapshot[],
    options: RefreshStateHeartbeatOptions
): Promise<RefreshStateHeartbeatResult> {
    const scope = options.scope ?? defaultStateScope();
    const guest = options.authSession?.guestRoom;
    const joinedGroups = guest ? observedGroups.filter((row) => isSameGroupRef(row.group, guest)) : observedGroups;
    const heartbeatAtEpochMs = options.heartbeatAtEpochMs;
    const expiresAtEpochMs = heartbeatAtEpochMs + (options.ttlMs ?? DEFAULT_STATE_HEARTBEAT_TTL_MSECS);
    const clientRenewal = options.isClientRenewalDue
        ? renewClient({ clientData, options, scope, expiresAtEpochMs })
        : undefined;
    // A guest's client renewal only reads, so the room's renewal does not wait for it: one time limit can cover both.
    if (!guest) {
        await clientRenewal;
    }
    const groupRenewals = joinedGroups.map((snapshot) =>
        renewGroup({
            snapshot,
            clientData,
            generationId: options.generationId,
            publicationKey: options.publicationKey,
            heartbeatAtEpochMs,
            expiresAtEpochMs: options.groupTtlMs === undefined
                ? expiresAtEpochMs
                : heartbeatAtEpochMs + options.groupTtlMs,
            scope,
            authSession: options.authSession,
            commandPolicy: options.policies?.command
        })
    );
    const [client, renewals] = await Promise.all([
        clientRenewal && settleClientRenewal(clientRenewal),
        Promise.all(groupRenewals)
    ]);
    if (client) {
        validateAuthoritativeClientSnapshot(client, scope);
    }
    const failures = renewals.flatMap((renewal) => renewal.left ?? []);
    return {
        client,
        groups: renewals.flatMap((renewal) => renewal.right ?? []),
        refusals: failures.filter(isRoomHeartbeatRefusal),
        retryableFailure: failures.find((failure) => !isRoomHeartbeatRefusal(failure))?.error,
        heartbeatAtEpochMs,
        expiresAtEpochMs
    };
}

interface RenewClientInput {
    readonly clientData: ClientInfo;
    readonly options: RefreshStateHeartbeatOptions;
    readonly scope: StateScope;
    readonly expiresAtEpochMs: number;
}

/** A guest's client session is renewed by its socket, so a guest only needs the snapshot. */
async function renewClient(
    { clientData, options, scope, expiresAtEpochMs }: RenewClientInput
): Promise<StateHeartbeatWorkflowValue> {
    const { authSession } = options;
    const guest = authSession?.guestRoom;
    const requestId = toApiMutationWorkflowRequestId();
    return await new Command<StateHeartbeatWorkflowValue>(
        async (signal) =>
            guest
                ? options.clientSnapshot ??
                    (await readStateClientSnapshot(clientData.clientId, guest, { signal, authSession })).snapshot
                : await heartbeatStateClientSession({
                    principalId: clientData.clientId,
                    clientInstanceId: clientData.clientId,
                    sessionId: clientData.sessionId,
                    request: clientHeartbeatRequest({
                        clientData,
                        generationId: options.wsConnectionGenerationId ??
                            resolveClientSessionGenerationId(clientData, options),
                        heartbeatAtEpochMs: options.heartbeatAtEpochMs,
                        expiresAtEpochMs
                    }),
                    options: { requestId, signal, authSession },
                    scope
                }),
        toHeartbeatCommandOptions(options.policies?.command)
    ).run();
}

/** A guest's failed read costs its room no renewal, and the next round reads again. */
async function settleClientRenewal(
    renewal: Promise<StateHeartbeatWorkflowValue>
): Promise<StateHeartbeatWorkflowValue | undefined> {
    try {
        return await renewal;
    }
    catch (caught) {
        const error = toError(caught);
        if (isRoundEnd(error)) {
            throw error;
        }
        console.warn('The heartbeat could not read the guest\'s own record:', error);
        return undefined;
    }
}

interface RenewGroupInput {
    readonly snapshot: GroupSnapshot;
    readonly clientData: ClientInfo;
    readonly generationId: string;
    readonly publicationKey: GroupPresencePublicationKey | null;
    readonly heartbeatAtEpochMs: number;
    readonly expiresAtEpochMs: number;
    readonly scope: StateScope;
    readonly authSession: AuthSession | undefined;
    readonly commandPolicy: HeartbeatCommandPolicy;
}

/** Each room settles on its own, so one that fails costs no other its renewal. */
async function renewGroup(input: RenewGroupInput): Promise<Either<RoomHeartbeatFailure, GroupSnapshot>> {
    const groupId = input.snapshot.group.groupId;
    const requestId = toApiMutationWorkflowRequestId();
    const generationId = input.snapshot.activeSessions.find(
        (session) => session.sessionId === input.clientData.sessionId
    )?.generationId ?? input.generationId;
    try {
        const renewed = await new Command<StateHeartbeatWorkflowValue>(
            (signal) =>
                roomGroupStateHttpApi.heartbeatPresence({
                    groupId,
                    sessionId: input.clientData.sessionId,
                    request: {
                        generationId,
                        publicationKey: input.publicationKey,
                        principalId: input.clientData.clientId,
                        actorPrincipalId: input.clientData.clientId,
                        actorSessionId: input.clientData.sessionId,
                        lastHeartbeatAtEpochMs: input.heartbeatAtEpochMs,
                        expiresAtEpochMs: input.expiresAtEpochMs
                    },
                    options: { requestId, signal, authSession: input.authSession },
                    scope: input.scope
                }),
            toHeartbeatCommandOptions(input.commandPolicy)
        ).run();
        validateAuthoritativeGroupSnapshot(renewed, input.scope);
        return Either.ofRight(renewed);
    }
    catch (caught) {
        const error = toError(caught);
        if (isRoundEnd(error)) {
            throw error;
        }
        return Either.ofLeft({ observed: input.snapshot, error });
    }
}

/** A 401 is the session's and a cancellation is the caller's, so both reject the round. */
function isRoundEnd(error: Error): boolean {
    return (error instanceof ApiHttpError && error.status === 401) || error instanceof CommandCancelledError;
}

function resolveClientSessionGenerationId(
    clientData: ClientInfo,
    options: Pick<RefreshStateHeartbeatOptions, 'generationId' | 'clientSnapshot'>
): string {
    return options.clientSnapshot?.activeSessions.find(
        (session) => session.sessionId === clientData.sessionId
    )?.generationId ?? options.generationId;
}

function clientHeartbeatRequest(
    input: ClientHeartbeatRequestInput
): HeartbeatStateClientSessionHttpInput['request'] {
    return {
        generationId: input.generationId,
        actorPrincipalId: input.clientData.clientId,
        actorSessionId: input.clientData.sessionId,
        presenceState: 'online',
        lastHeartbeatAtEpochMs: input.heartbeatAtEpochMs,
        expiresAtEpochMs: input.expiresAtEpochMs
    };
}

function toHeartbeatCommandOptions(policy: HeartbeatCommandPolicy): HeartbeatCommandPolicy {
    return {
        ...policy,
        shouldRetry: (error, attempt) =>
            shouldRetryApiMutation(error, attempt) && (policy?.shouldRetry?.(error, attempt) ?? true)
    };
}

/** The server will not renew this room. An exhausted server attempt only ends its request; a new round may succeed. */
function isRoomHeartbeatRefusal({ error }: RoomHeartbeatFailure): boolean {
    return error instanceof ApiHttpError && error.status < 500 && isDefinitiveApiMutationFailure(error);
}
