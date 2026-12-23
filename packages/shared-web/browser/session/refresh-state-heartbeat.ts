import type { AuthSession, ClientInfo } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import {
    validateAuthoritativeClientSnapshot,
    validateAuthoritativeGroupSnapshot
} from '@shared/api/authoritative-state-validation.ts';
import type { ClientSnapshot } from '@shared/api/client-types.ts';
import type { GroupPresencePublicationKey, GroupSnapshot } from '@shared/api/group-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { Command, type CommandOptions } from '@shared/cache/Command.ts';
import type { CommandsOrchestratorPolicies } from '@shared/cache/CommandsOrchestrator.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { readStateClientSnapshot } from '../state-read/point-read.ts';

import { toApiMutationWorkflowRequestId } from '@shared-web/browser/state-read/state-workflow-support.ts';

import { ApiHttpError } from '../api/http-error.ts';
import { isRetryableApiViewStatus } from '../api/read-api-view.ts';
import { defaultStateScope } from '../api/state-http-path.ts';
import { roomGroupStateHttpApi } from '../rooms/room-group-state-http-api.ts';
import {
    heartbeatStateClientSession,
    type HeartbeatStateClientSessionHttpInput
} from './client-session-http-api.ts';

export const DEFAULT_STATE_HEARTBEAT_TTL_MSECS = 120000;

export type StateHeartbeatWorkflowValue = ClientSnapshot | GroupSnapshot;

export interface RefreshStateHeartbeatOptions {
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

export interface RefreshStateHeartbeatResult {
    readonly client: ClientSnapshot;
    /** The renewed rooms only; one the server refused is left to the page's next room list. */
    readonly groups: GroupSnapshot[];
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
    const clientRequestId = toApiMutationWorkflowRequestId();
    const commandPolicy = options.policies?.command;
    const client = await new Command<StateHeartbeatWorkflowValue>(
        async (signal) =>
            guest
                ? options.clientSnapshot ?? (await readStateClientSnapshot(clientData.clientId, guest, {
                    signal,
                    authSession: options.authSession
                })).snapshot
                : await heartbeatStateClientSession({
                    principalId: clientData.clientId,
                    clientInstanceId: clientData.clientId,
                    sessionId: clientData.sessionId,
                    request: clientHeartbeatRequest({
                        clientData,
                        generationId: options.wsConnectionGenerationId ??
                            resolveClientSessionGenerationId(clientData, options),
                        heartbeatAtEpochMs,
                        expiresAtEpochMs
                    }),
                    options: { requestId: clientRequestId, signal, authSession: options.authSession },
                    scope
                }),
        toHeartbeatCommandOptions(commandPolicy)
    ).run();
    validateAuthoritativeClientSnapshot(client, scope);

    const renewals = await Promise.all(joinedGroups.map(async (snapshot) =>
        await renewGroup({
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
            commandPolicy
        })
    ));
    return {
        client,
        groups: renewals.flatMap((renewal) => renewal.right ?? []),
        retryableFailure: renewals.find((renewal) => renewal.left && !isHeartbeatRefusal(renewal.left))?.left,
        heartbeatAtEpochMs,
        expiresAtEpochMs
    };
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

/** Each room settles on its own, so one that fails costs no other its renewal. A 401 is the session's and rejects. */
async function renewGroup(input: RenewGroupInput): Promise<Either<Error, GroupSnapshot>> {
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
    catch (error) {
        if (error instanceof ApiHttpError && error.status === 401) {
            throw error;
        }
        return Either.ofLeft(toError(error));
    }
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

function toHeartbeatCommandOptions(policy: HeartbeatCommandPolicy): CommandOptions<StateHeartbeatWorkflowValue> {
    return {
        ...policy,
        shouldRetry: (error, attempt) => !isHeartbeatRefusal(error) && (policy?.shouldRetry?.(error, attempt) ?? true)
    };
}

/** The server answered that it will not renew this: asking again at once changes nothing. */
function isHeartbeatRefusal(error: unknown): boolean {
    return error instanceof ApiHttpError && !isRetryableApiViewStatus(error.status);
}
