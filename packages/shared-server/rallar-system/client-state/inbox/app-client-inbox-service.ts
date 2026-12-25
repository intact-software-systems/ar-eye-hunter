import { type IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { newALTraceId } from '@shared/al-contracts/trace/al-trace-id.ts';
import { Either } from '@shared/resilience/Either.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import {
    AppInboxType,
    type AppInboxEnqueue,
    type AppInboxEnqueueInput
} from '../../app-inbox/app-inbox-contracts.ts';
import type { AppInboxFailure } from '../../app-inbox/app-inbox-failure.ts';
import type { AppInboxOptions } from '../../app-inbox/app-inbox-options.ts';
import type { AppInboxEntryRepository, AppInboxResultRepository } from '../../app-inbox/app-inbox-persistence-ports.ts';
import { encodeAppInboxCommand, encodeAppInboxResult } from '../../app-inbox/app-inbox-registration-codecs.ts';
import { CLIENT_STATE_APP_INBOX_TOPIC } from '../../app-inbox/app-inbox-topics.ts';
import type { AppInboxCommandClient } from '../../app-inbox/client/app-inbox-command-client.ts';
import type { AppInboxQueueEntryWriter } from '../../app-inbox/client/app-inbox-queue-entry-writer.ts';
import { createAppInboxClientRuntime } from '../../app-inbox/client/create-app-inbox-client-runtime.ts';
import { AppInboxHandlerRegistry } from '../../app-inbox/handler/app-inbox-handler-registry.ts';
import { createAppInboxHandlerRuntime } from '../../app-inbox/handler/app-inbox-handler-runtime.ts';
import { writeAppOutboxInsert } from '../../app-outbox/app-outbox-insert.ts';
import type { RallarTimingSink } from '../../observability/timing.ts';
import type {
    ClientExpiredSessionPageInput,
    ClientStateService,
    ClientStateWritten
} from '../client-state-service-contracts.ts';
import type { WsConnectionHolderLeaseReader } from '../connection-holder/ws-connection-holder-lease.ts';
import {
    toClientMutationIssuedSessionAuthority,
    toClientMutationSystemAuthority
} from '../mutation/client-mutation-authority.ts';
import { toConnectClientSessionMutationInput } from '../mutation/command-input/to-connect-client-session-mutation-input.ts';
import { toDisconnectClientSessionMutationInput } from '../mutation/command-input/to-disconnect-client-session-mutation-input.ts';
import { toHeartbeatClientSessionMutationInput } from '../mutation/command-input/to-heartbeat-client-session-mutation-input.ts';
import { toUpsertClientInstanceMutationInput } from '../mutation/command-input/to-upsert-client-instance-mutation-input.ts';
import { toUpsertClientPrincipalMutationInput } from '../mutation/command-input/to-upsert-client-principal-mutation-input.ts';
import {
    CLIENT_STATE_INBOX_REGISTRATION_TYPES,
    type ClientAuthorisedWsConnectAbandonAppInboxPayload,
    type ClientInstanceUpsertAppInboxPayload,
    type ClientPrincipalUpsertAppInboxPayload,
    type ClientSessionConnectAppInboxPayload,
    type ClientSessionDisconnectAppInboxPayload,
    type ClientSessionHeartbeatAppInboxPayload
} from './app-client-inbox-contracts.ts';
import {
    readAuthenticatedClientMutationIngress,
    toIssuedClientMutationIngressFailure,
    validateIssuedClientMutationIngress
} from './authenticated-client-mutation-ingress.ts';
import {
    toAuthorisedWsClientConnectAbandonEnqueue,
    toAuthorisedWsClientConnectEnqueue,
    toAuthorisedWsClientDisconnectEnqueue,
    type ToAuthorisedWsClientConnectEnqueueInput,
    type ToAuthorisedWsClientDisconnectEnqueueInput
} from './authorised-ws-client-app-inbox.ts';
import {
    decodeClientAuthorisedWsConnectAbandonAppInboxPayload,
    decodeClientAuthorisedWsSessionDisconnectAppInboxPayload,
    decodeClientAuthorisedWsTicketConnectAppInboxPayload,
    decodeClientExpiredSessionsAppInboxPayload,
    decodeClientInstanceUpsertAppInboxPayload,
    decodeClientPrincipalUpsertAppInboxPayload,
    decodeClientSessionConnectAppInboxPayload,
    decodeClientSessionDisconnectAppInboxPayload,
    decodeClientSessionHeartbeatAppInboxPayload
} from './client-state-inbox-command-codec.ts';
import { ClientStateInboxHandler } from './client-state-inbox-handler.ts';
import {
    decodeAuthorisedWsClientMutationResult,
    decodeClientStateWritten,
    type AuthorisedWsClientMutationResult
} from './client-state-inbox-result-codec.ts';

export namespace AppClientInboxService {
    export interface Dependencies {
        readonly inboxQueueReader: InboxQueueReader;
        readonly resourceInboxRepository: AppInboxEntryRepository;
        readonly resourceInboxResultsRepository: AppInboxResultRepository;
        readonly database: PSqlSql;
        readonly clientStateService: ClientStateService;
        /** The lease of the process an authorised connect names as its holder. */
        readonly holderLeases: WsConnectionHolderLeaseReader;
    }

    export interface Config {
        readonly serviceId: string;
        readonly wsOutboundAdmissionNamespace: string;
        readonly finishedRetentionMs: number;
        /** How long a session that ended keeps its row before the runtime-state expiry sweep removes it. */
        readonly disconnectedSessionRetentionMs: number;
        readonly timing?: RallarTimingSink;
        readonly options?: AppInboxOptions;
        readonly wakeOwningQueue?: () => void;
    }
}

export class AppClientInboxService {
    private readonly commandClient: AppInboxCommandClient;
    private readonly queueEntryWriter: AppInboxQueueEntryWriter;
    private readonly handlers: AppInboxHandlerRegistry;
    private readonly handler: ClientStateInboxHandler;
    private readonly serviceId: string;

    public readonly clientStateService: ClientStateService;

    constructor(
        dependencies: AppClientInboxService.Dependencies,
        config: AppClientInboxService.Config
    ) {
        const clientRuntime = createAppInboxClientRuntime({
            inboxQueueReader: dependencies.inboxQueueReader,
            resourceInboxRepository: dependencies.resourceInboxRepository,
            resourceInboxResultsRepository: dependencies.resourceInboxResultsRepository,
            serviceId: config.serviceId,
            defaultTopicId: CLIENT_STATE_APP_INBOX_TOPIC,
            timing: config.timing,
            options: config.options,
            wakeOwningQueue: config.wakeOwningQueue
        });
        this.commandClient = clientRuntime.commandClient;
        this.queueEntryWriter = clientRuntime.queueEntryWriter;
        const handlerRuntime = createAppInboxHandlerRuntime({
            inboxQueueReader: dependencies.inboxQueueReader,
            resultRepository: dependencies.resourceInboxResultsRepository,
            database: dependencies.database,
            serviceId: config.serviceId,
            finishedRetentionMs: config.finishedRetentionMs,
            timing: config.timing,
            options: config.options
        });
        this.handlers = handlerRuntime.registry;
        this.serviceId = config.serviceId;
        this.clientStateService = dependencies.clientStateService;
        this.handler = new ClientStateInboxHandler({
            mutationService: dependencies.clientStateService,
            connectionHolders: dependencies.clientStateService.connectionHolders,
            wsTickets: dependencies.clientStateService,
            holderLeases: dependencies.holderLeases,
            expiryCandidates: dependencies.clientStateService,
            expiryContinuationWriter: {
                write: writeAppOutboxInsert
            },
            snapshotObserver: dependencies.clientStateService,
            transactionWriter: handlerRuntime.transactionWriter,
            mutationTiming: { sink: config.timing, serviceId: config.serviceId },
            wakeQueue: config.wakeOwningQueue,
            serviceId: config.serviceId,
            wsOutboundAdmissionNamespace: config.wsOutboundAdmissionNamespace,
            disconnectedSessionRetentionMs: config.disconnectedSessionRetentionMs,
            finishedRetentionMs: config.finishedRetentionMs
        });
        this.registerClientStateMessages();
        this.handlers.assertRegistrationComplete(CLIENT_STATE_INBOX_REGISTRATION_TYPES);
    }

    public async writeAuthenticatedEntryUntilCompletion(
        enqueue: AppInboxEnqueueInput,
        authority: IssuedAuthSession
    ): Promise<Either<AppInboxFailure, ClientStateWritten>> {
        const ingress = readAuthenticatedClientMutationIngress(enqueue);
        const [firstIssue, ...otherIssues] = validateIssuedClientMutationIngress(authority, ingress, Date.now());
        if (firstIssue !== undefined) {
            return Either.ofLeft(toIssuedClientMutationIngressFailure([firstIssue, ...otherIssues]));
        }
        const result = await this.commandClient.enqueueAndWaitForResult(
            {
                ...enqueue,
                authority: toClientMutationIssuedSessionAuthority(
                    authority,
                    ingress.scope,
                    ingress.operation
                )
            },
            decodeClientStateWritten
        );
        return result;
    }

    /** The upgrade route waits for this result before it upgrades: only a written connect registers a socket. */
    public async writeAuthorisedWsClientConnect(
        input: ToAuthorisedWsClientConnectEnqueueInput
    ): Promise<Either<AppInboxFailure, AuthorisedWsClientMutationResult>> {
        return await this.commandClient.enqueueAndWaitForResult(
            { ...toAuthorisedWsClientConnectEnqueue(input), traceId: input.traceId },
            decodeAuthorisedWsClientMutationResult
        );
    }

    /** With a due time, the disconnect runs no sooner. */
    public async enqueueAuthorisedWsClientDisconnect(
        input: ToAuthorisedWsClientDisconnectEnqueueInput,
        dueAtEpochMs?: number
    ) {
        const enqueue = { ...toAuthorisedWsClientDisconnectEnqueue(input), traceId: newALTraceId() };
        return dueAtEpochMs === undefined
            ? await this.queueEntryWriter.enqueue(enqueue)
            : await this.queueEntryWriter.enqueueDueAt(enqueue, dueAtEpochMs);
    }

    /** Ends a connect whose outcome its route never saw, whether it committed, still may, or never can. */
    public async enqueueAuthorisedWsClientConnectAbandon(
        input: ClientAuthorisedWsConnectAbandonAppInboxPayload
    ) {
        return await this.queueEntryWriter.enqueue({
            ...toAuthorisedWsClientConnectAbandonEnqueue(input),
            traceId: newALTraceId()
        });
    }

    public async enqueueExpiredSessions(atEpochMs: number = Date.now()) {
        return await this.queueEntryWriter.enqueue({
            ...this.toExpiredSessionsEnqueue(
                { atEpochMs, afterKey: null },
                `expire-client-sessions-${atEpochMs}`
            ),
            traceId: newALTraceId()
        });
    }

    private registerClientStateMessages(): void {
        this.registerClientPrincipalUpsert();
        this.registerClientInstanceUpsert();
        this.registerClientSessionConnect();
        this.registerClientSessionHeartbeat();
        this.registerClientSessionDisconnect();
        this.registerAuthorisedWsClientConnect();
        this.registerAuthorisedWsClientDisconnect();
        this.registerAuthorisedWsClientConnectAbandon();
        this.registerExpiredClientSessions();
    }

    private registerClientPrincipalUpsert(): void {
        this.handlers.registerHandler({
            type: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
            decodeCommand: decodeClientPrincipalUpsertAppInboxPayload,
            encodeResult: (result) => encodeAppInboxResult(result, 'Client principal AppInbox result'),
            writeQueuedCommand: async (principal, context) =>
                await this.handler.writeQueuedCommand(
                    context,
                    toUpsertClientPrincipalMutationInput({
                        scope: principal.scope,
                        principalId: principal.principalId,
                        request: principal.request,
                        defaultCommandId: context.entry.key.resourceId
                    })
                )
        });
    }

    private registerClientInstanceUpsert(): void {
        this.handlers.registerHandler({
            type: AppInboxType.CLIENT_INSTANCE_UPSERT,
            decodeCommand: decodeClientInstanceUpsertAppInboxPayload,
            encodeResult: (result) => encodeAppInboxResult(result, 'Client instance AppInbox result'),
            writeQueuedCommand: async (instance, context) =>
                await this.handler.writeQueuedCommand(
                    context,
                    toUpsertClientInstanceMutationInput({
                        scope: instance.scope,
                        principalId: instance.principalId,
                        clientInstanceId: instance.clientInstanceId,
                        request: instance.request,
                        defaultCommandId: context.entry.key.resourceId
                    })
                )
        });
    }

    private registerClientSessionConnect(): void {
        this.handlers.registerHandler({
            type: AppInboxType.CLIENT_SESSION_CONNECT,
            decodeCommand: decodeClientSessionConnectAppInboxPayload,
            encodeResult: (result) => encodeAppInboxResult(result, 'Client connect AppInbox result'),
            writeQueuedCommand: async (session, context) =>
                await this.handler.writeQueuedCommand(
                    context,
                    toConnectClientSessionMutationInput({
                        operation: 'connectSession',
                        scope: session.scope,
                        principalId: session.principalId,
                        clientInstanceId: session.clientInstanceId,
                        sessionId: session.sessionId,
                        request: session.request,
                        defaultCommandId: context.entry.key.resourceId,
                        identityDefaults: {}
                    })
                )
        });
    }

    private registerClientSessionHeartbeat(): void {
        this.handlers.registerHandler({
            type: AppInboxType.CLIENT_SESSION_HEARTBEAT,
            decodeCommand: decodeClientSessionHeartbeatAppInboxPayload,
            encodeResult: (result) => encodeAppInboxResult(result, 'Client heartbeat AppInbox result'),
            writeQueuedCommand: async (session, context) =>
                await this.handler.writeQueuedCommand(
                    context,
                    toHeartbeatClientSessionMutationInput({
                        scope: session.scope,
                        principalId: session.principalId,
                        clientInstanceId: session.clientInstanceId,
                        sessionId: session.sessionId,
                        request: session.request,
                        defaultCommandId: context.entry.key.resourceId
                    })
                )
        });
    }

    private registerClientSessionDisconnect(): void {
        this.handlers.registerHandler({
            type: AppInboxType.CLIENT_SESSION_DISCONNECT,
            decodeCommand: decodeClientSessionDisconnectAppInboxPayload,
            encodeResult: (result) => encodeAppInboxResult(result, 'Client disconnect AppInbox result'),
            writeQueuedCommand: async (session, context) =>
                await this.handler.writeQueuedCommand(
                    context,
                    toDisconnectClientSessionMutationInput({
                        operation: 'disconnectSession',
                        scope: session.scope,
                        principalId: session.principalId,
                        clientInstanceId: session.clientInstanceId,
                        sessionId: session.sessionId,
                        request: session.request,
                        defaultCommandId: context.entry.key.resourceId
                    })
                )
        });
    }

    private registerAuthorisedWsClientConnect(): void {
        this.handlers.registerHandler({
            type: AppInboxType.CLIENT_AUTHORISED_WS_CONNECT,
            decodeCommand: decodeClientAuthorisedWsTicketConnectAppInboxPayload,
            encodeResult: (result) => encodeAppInboxResult(result, 'Authorised WebSocket connect AppInbox result'),
            writeQueuedCommand: async (session, context) =>
                await this.handler.writeQueuedAuthorisedWsConnect(session, context)
        });
    }

    private registerAuthorisedWsClientDisconnect(): void {
        this.handlers.registerHandler({
            type: AppInboxType.CLIENT_AUTHORISED_WS_DISCONNECT,
            decodeCommand: decodeClientAuthorisedWsSessionDisconnectAppInboxPayload,
            encodeResult: (result) => encodeAppInboxResult(result, 'Authorised WebSocket disconnect AppInbox result'),
            writeQueuedCommand: async (input, context) =>
                await this.handler.writeQueuedAuthorisedWsDisconnect(input, context)
        });
    }

    private registerAuthorisedWsClientConnectAbandon(): void {
        this.handlers.registerHandler({
            type: AppInboxType.CLIENT_AUTHORISED_WS_CONNECT_ABANDON,
            decodeCommand: decodeClientAuthorisedWsConnectAbandonAppInboxPayload,
            encodeResult: (result) => encodeAppInboxResult(result, 'Authorised WebSocket abandon AppInbox result'),
            writeQueuedCommand: async (input, context) =>
                await this.handler.writeQueuedAuthorisedWsConnectAbandon(input, context)
        });
    }

    private registerExpiredClientSessions(): void {
        this.handlers.registerHandler({
            type: AppInboxType.CLIENT_EXPIRED_SESSIONS,
            decodeCommand: decodeClientExpiredSessionsAppInboxPayload,
            encodeResult: (result) => encodeAppInboxResult(result, 'Client expiry AppInbox result'),
            writeQueuedCommand: async (input, context) =>
                await this.handler.writeQueuedExpiredSessionCommands(context, input)
        });
    }

    private toExpiredSessionsEnqueue(
        input: ClientExpiredSessionPageInput,
        resourceId: string
    ): AppInboxEnqueue {
        return {
            type: AppInboxType.CLIENT_EXPIRED_SESSIONS,
            topicId: AppInboxType.CLIENT_EXPIRED_SESSIONS,
            resourceId,
            contextId: 'expire-client-sessions',
            senderId: this.serviceId,
            authority: toClientMutationSystemAuthority(this.serviceId),
            data: encodeAppInboxCommand(
                input,
                'Expired client sessions AppInbox command'
            )
        };
    }
}
