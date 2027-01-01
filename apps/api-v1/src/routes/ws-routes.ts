import { toDatabaseFailureResponse } from '@shared-server/http/database-failure-response.ts';
import { AppInboxCommandTooLargeError } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import {
    toTerminalAppInboxFailure,
    type AppInboxFailure
} from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import type { PersistedAuthSession } from '@shared-server/rallar-system/auth/persistence/persisted-auth-session.ts';
import type { PersistedWebSocketTicket } from '@shared-server/rallar-system/auth/persistence/persisted-auth-ticket.ts';
import type { PresentedWsTicket } from '@shared-server/rallar-system/auth/ws-ticket/auth-ws-ticket-consumption.ts';
import { type RegisterAuthorisedWsClientInput } from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import type { WsSessionHolderRecord } from '@shared-server/rallar-system/client-state/connection-holder/ws-session-holder-reader.ts';
import type {
    AppClientInboxService
} from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-service.ts';
import {
    toAuthorisedWsClientConnection,
    type ToAuthorisedWsClientConnectEnqueueInput,
    type ToAuthorisedWsClientDisconnectEnqueueInput
} from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import type { AuthorisedWsClientMutationResult } from '@shared-server/rallar-system/client-state/inbox/client-state-inbox-result-codec.ts';
import { resolveAuthorisedWsConnectGenerationVersion } from '@shared-server/rallar-system/client-state/inbox/resolve-authorised-ws-connect-generation-version.ts';
import { type GroupPresenceSessionCleanupAppInboxPayload } from '@shared-server/rallar-system/group-state/presence/group-presence-session-cleanup-app-inbox-payload.ts';
import type { SessionRouteHandover } from '@shared-server/rallar-system/websocket/session-route/session-route-handover.ts';
import type { SessionRouteClaim } from '@shared-server/rallar-system/websocket/session-route/session-route-notice.ts';
import type { RallarWsLifecycleCloseInput } from '@shared-server/rallar-system/websocket/ws-lifecycle-service.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { ExpectedConnectionHolds } from '@shared/websocket/expected-connection-holds.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';
import type { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import type { Context, Hono } from 'hono';
import type { WSEvents } from 'hono/ws';
import { createJsonWebSocketEvents } from '../runtime/create-json-web-socket-events.ts';
import { RoomGuestSocket } from '../runtime/room-guest-socket.ts';
import {
    forgetAuthorisedWsConnection,
    readAuthorisedWsConnection,
    rememberAuthorisedWsConnection
} from '../runtime/rtc-topology/authorised-ws-connection-registry.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';
import { RequestAuthFailure, toAuthErrorResponse } from '../services/request-auth-service.ts';

/** Longer than the connect's completion wait plus a handshake: a socket that neither opens nor closes stops holding rows. */
const EXPECTED_CONNECTION_TTL_MS = 120_000;

export interface RegisterWsRoutesInput {
    readonly serverPeerId: string;
    /** The build every socket clock reply states, as `/api/time` does. */
    readonly build: PlatformBuild | null;
    /** This process's liveness lease id: every connect it enqueues names it as the holder of its socket. */
    readonly holderId: string;
    /** Resolves once this process holds its liveness lease; no connect names it as holder before then. */
    readonly readiness: Promise<void>;
    readonly socketServer: JsonWebSocketServer;
    readonly appClientInboxService: Pick<
        AppClientInboxService,
        | 'writeAuthorisedWsClientConnect'
        | 'enqueueAuthorisedWsClientDisconnect'
        | 'enqueueAuthorisedWsClientConnectAbandon'
    >;
    /** Which process serves each session: a committed connect registers there and claims the session from the others. */
    readonly sessionRoutes: Pick<
        SessionRouteHandover,
        | 'readConnectStartMs'
        | 'rememberCommittedAndReadPredecessors'
        | 'registerConnect'
        | 'publishClaim'
        | 'closeGeneration'
    >;
    readonly readGuestRoom?: (ref: GroupRef) => Promise<GroupSnapshot | undefined>;
    readonly readWsConnectTicket: (ticketDigest: string) => Promise<PersistedWebSocketTicket | undefined>;
    readonly readWsConnectSession: (sessionId: string) => Promise<PersistedAuthSession | undefined>;
    /** `hono/bun`'s `upgradeWebSocket`; it rejects when Bun refuses the upgrade. */
    readonly upgradeWebSocket: (
        context: Context,
        events: WSEvents<ConnectionContext.Socket>
    ) => Promise<Response>;
    readonly nowEpochMs: () => number;
}

interface AuthorisedWsConnect {
    readonly enqueue: ToAuthorisedWsClientConnectEnqueueInput;
    readonly generation: JsonWebSocketServer.ConnectionGeneration;
    readonly expected: ExpectedConnectionHolds.Expectation;
    readonly startedAtMs: number;
}

export function registerWsRoutes(app: Hono, input: RegisterWsRoutesInput): void {
    app.get(
        '/api/ws/:sessionId',
        (context) => upgradeAuthorisedWebSocket(context, input)
    );
}

/** The ticket is consumed by the connect's own transaction; the socket upgrades and registers only after it commits. */
async function upgradeAuthorisedWebSocket(
    context: Context,
    input: RegisterWsRoutesInput
): Promise<Response> {
    if (!isWebSocketUpgradeHeader(context.req.header('upgrade'))) {
        return context.text('Expected Upgrade: websocket', 426);
    }
    const sessionId = context.req.param('sessionId')!;
    const requestUrl = new URL(context.req.url);
    const ticket = requestUrl.searchParams.get('ticket');
    const ticketDigest = ticket ? await hashAuthSecret(ticket) : undefined;
    const ticketed = ticketDigest ? await readTicketedWsSession(input, { sessionId, ticketDigest }) : undefined;
    if (ticketed === undefined) {
        return toWsTicketRejectionResponse(context, { sessionId, generationId: null });
    }
    const guest = await authorizeGuestSocket(input, { session: ticketed.session, requestUrl });
    if (guest.status === 'rejected') {
        return toWsTicketRejectionResponse(context, { sessionId, generationId: null });
    }
    await input.readiness;
    const connect = createAuthorisedWsConnect(input, {
        ...ticketed,
        traceId: readApiRequestTraceId(context),
        requestUrl,
        userAgent: context.req.header('user-agent')
    });
    input.socketServer.expectedConnections.expect(connect.expected);
    const written = await writeAuthorisedWsConnect(input, connect);
    const generationVersion = resolveWrittenGenerationVersion(connect, written);
    if (generationVersion !== undefined) {
        return await registerAuthorisedWebSocket(context, input, {
            connect,
            generationVersion,
            guestSocket: guest.guestSocket
        });
    }
    input.socketServer.expectedConnections.release(connect.expected);
    return await writeUnwrittenConnectResponse(context, input, { connect, written });
}

interface GuestSocketRequest {
    readonly session: PersistedAuthSession;
    readonly requestUrl: URL;
}

type GuestSocketAuthorisation =
    | Readonly<{ status: 'rejected'; }>
    | Readonly<{ status: 'authorised'; guestSocket: RoomGuestSocket | undefined; }>;

/** A guest session's socket is bound to its one room: the request must name that room's scope and the room admit it. */
async function authorizeGuestSocket(
    input: RegisterWsRoutesInput,
    { session, requestUrl }: GuestSocketRequest
): Promise<GuestSocketAuthorisation> {
    const room = session.guestRoom;
    if (room === undefined) {
        return { status: 'authorised', guestSocket: undefined };
    }
    if (
        !input.readGuestRoom || requestUrl.searchParams.get('applicationId') !== room.applicationId ||
        requestUrl.searchParams.get('workspaceId') !== room.workspaceId
    ) {
        return { status: 'rejected' };
    }
    const guestSocket = new RoomGuestSocket({
        guest: { roomRef: room, clientId: session.clientId, sessionId: session.sessionId },
        readSnapshot: input.readGuestRoom,
        now: input.nowEpochMs,
        serverPeerId: input.serverPeerId
    });
    return await guestSocket.authorizeUpgrade()
        ? { status: 'authorised', guestSocket }
        : { status: 'rejected' };
}

interface TicketedWsSessionRead {
    readonly sessionId: string;
    readonly ticketDigest: string;
}

/** The session an upgrade's live ticket names, and that ticket as it was read. */
interface TicketedWsSession extends PresentedWsTicket {
    readonly session: PersistedAuthSession;
}

/**
 * Session ids are visible to every room peer, so only a live ticket bound to the path's session reaches the
 * session read and the session's lane; the connect's guarded delete still decides whether the ticket is spent.
 */
async function readTicketedWsSession(
    input: RegisterWsRoutesInput,
    request: TicketedWsSessionRead
): Promise<TicketedWsSession | undefined> {
    const ticket = await input.readWsConnectTicket(request.ticketDigest);
    if (
        ticket === undefined || ticket.sessionId !== request.sessionId ||
        ticket.expiresAtEpochMs <= input.nowEpochMs()
    ) {
        return undefined;
    }
    const session = await input.readWsConnectSession(request.sessionId);
    return session?.sessionId === ticket.sessionId && session.clientId === ticket.clientId
        ? { session, ticketDigest: ticket.ticketDigest, ticketIssuedAtEpochMs: ticket.issuedAtEpochMs }
        : undefined;
}

interface CreateAuthorisedWsConnectInput extends TicketedWsSession {
    readonly traceId: string;
    readonly requestUrl: URL;
    readonly userAgent: string | undefined;
}

function createAuthorisedWsConnect(
    input: RegisterWsRoutesInput,
    request: CreateAuthorisedWsConnectInput
): AuthorisedWsConnect {
    const generation = input.socketServer.mintConnectionGeneration({ observedAtEpochMs: input.nowEpochMs() });
    return {
        enqueue: {
            authSession: request.session,
            generationId: generation.generationId,
            ticketDigest: request.ticketDigest,
            ticketIssuedAtEpochMs: request.ticketIssuedAtEpochMs,
            holderId: input.holderId,
            traceId: request.traceId,
            input: toAuthorisedWsClientInput(
                request.requestUrl,
                request.userAgent,
                generation.generationStartedAtEpochMs
            )
        },
        generation,
        expected: {
            id: request.session.sessionId,
            generationId: generation.generationId,
            expiresAtEpochMs: generation.generationStartedAtEpochMs + EXPECTED_CONNECTION_TTL_MS
        },
        startedAtMs: input.sessionRoutes.readConnectStartMs()
    };
}

async function writeAuthorisedWsConnect(
    input: RegisterWsRoutesInput,
    connect: AuthorisedWsConnect
): Promise<Either<AppInboxFailure, AuthorisedWsClientMutationResult> | undefined> {
    try {
        return await input.appClientInboxService.writeAuthorisedWsClientConnect(connect.enqueue);
    }
    catch (error) {
        if (error instanceof AppInboxCommandTooLargeError) {
            return Either.ofLeft(toTerminalAppInboxFailure(error));
        }
        console.error('Authorised WebSocket connect failed before its result', error);
        return undefined;
    }
}

/**
 * The version a written connect gave this connection; undefined for every connect that must register no socket. The
 * inbox answers a superseded connect `inactive`, so a written result names this generation. The result is read back
 * from its stored row, so the version is taken only from a row that does name it.
 */
function resolveWrittenGenerationVersion(
    connect: AuthorisedWsConnect,
    written: Either<AppInboxFailure, AuthorisedWsClientMutationResult> | undefined
): number | undefined {
    const result = written?.right;
    return result?.status === 'ok'
        ? resolveAuthorisedWsConnectGenerationVersion(result, {
            sessionId: connect.expected.id,
            generationId: connect.generation.generationId
        })
        : undefined;
}

interface RegisterSocketConnection {
    readonly connect: AuthorisedWsConnect;
    /** The version the committed connect gave this generation, kept with the socket's generation facts. */
    readonly generationVersion: number;
    readonly guestSocket?: RoomGuestSocket;
}

/** Nothing is awaited between the registration and the upgrade: a claim closes only a socket it finds open. */
async function registerAuthorisedWebSocket(
    context: Context,
    input: RegisterWsRoutesInput,
    registering: RegisterSocketConnection
): Promise<Response> {
    const { connect, generationVersion } = registering;
    const refuse = async (reason: string) =>
        await writeClosedGenerationResponse(context, input, { connect, generationVersion, reason });
    const predecessors = await rememberCommittedAndReadPredecessors(input, connect.expected.id, generationVersion);
    if (predecessors.left !== undefined) {
        await writeClosedGeneration(input, {
            connect,
            generationVersion,
            reason: 'websocket-predecessors-unread'
        });
        return toDatabaseFailureResponse(context, predecessors.left) ?? toFailedSetupResponse(context);
    }
    if (!input.socketServer.isAcceptingConnections) {
        return await refuse('server-shutting-down');
    }
    const registered = input.sessionRoutes.registerConnect({
        sessionId: connect.expected.id,
        generationId: connect.generation.generationId,
        generationVersion,
        predecessors: predecessors.right!,
        startedAtMs: connect.startedAtMs
    });
    if (registered.status === 'lease-lapsed') {
        return await refuse('server-lease-lapsed');
    }
    if (registered.status !== 'registered') {
        await writeInactiveGeneration(input, registering, registered.status);
        return toInactiveGenerationResponse(context);
    }
    // Only now: a connect whose client went away replaced the older connections too, and a registered one claims them.
    if (context.req.raw.signal.aborted) {
        return await refuse('websocket-upgrade-abandoned');
    }
    return await openRegisteredWebSocket(context, input, { ...registering, claim: registered.claim });
}

/** For a committed connect the view refused as no longer the session's newest, or as begun too long ago. */
async function writeInactiveGeneration(
    input: RegisterWsRoutesInput,
    { connect, generationVersion }: RegisterSocketConnection,
    status: 'superseded' | 'too-late'
): Promise<void> {
    if (status === 'superseded') {
        // What told this process of the newer connection closes the older socket here: a claim or the comparison
        // with the database has done so, and a newer connect of this process does it by whether its own socket opens.
        await writeGenerationDisconnect(input, connect, CONNECTION_REPLACED_CLOSE.reason);
        return;
    }
    await writeClosedGeneration(input, { connect, generationVersion, reason: 'websocket-connect-too-late' });
}

/** The error of a failed read: the connection could not tell which processes may still serve an older one. */
async function rememberCommittedAndReadPredecessors(
    input: RegisterWsRoutesInput,
    sessionId: string,
    generationVersion: number
): Promise<Either<Error, readonly WsSessionHolderRecord[]>> {
    try {
        return Either.ofRight(
            await input.sessionRoutes.rememberCommittedAndReadPredecessors(sessionId, generationVersion)
        );
    }
    catch (error) {
        console.error('WebSocket predecessor holders could not be read after the connect committed', error);
        return Either.ofLeft(toError(error));
    }
}

interface OpenRegisteredSocket extends RegisterSocketConnection {
    readonly claim: SessionRouteClaim | undefined;
}

async function openRegisteredWebSocket(
    context: Context,
    input: RegisterWsRoutesInput,
    { connect, generationVersion, guestSocket, claim }: OpenRegisteredSocket
): Promise<Response> {
    // Bun opens the socket inside the upgrade call, and a row held for it re-checks whose socket it is, and which one.
    rememberAuthorisedWsConnection(connect.expected.id, connect.generation.generationId, {
        connection: toAuthorisedWsClientConnection(connect.enqueue),
        generationVersion
    });
    try {
        await input.upgradeWebSocket(
            context,
            createJsonWebSocketEvents(input.socketServer, {
                id: connect.expected.id,
                ...connect.generation,
                generationVersion
            }, {
                serverPeerId: input.serverPeerId,
                build: input.build,
                nowEpochMs: input.nowEpochMs,
                guestSocket
            })
        );
    }
    catch (error) {
        console.error('WebSocket upgrade failed after its connect committed', error);
        forgetAuthorisedWsConnection(connect.expected.id, connect.generation.generationId);
        return await writeClosedGenerationResponse(context, input, {
            connect,
            generationVersion,
            reason: 'websocket-upgrade-failed'
        });
    }
    if (claim !== undefined) {
        input.sessionRoutes.publishClaim(claim);
    }
    // Bun answers the upgrade itself; the 101 keeps the request's timing and trace on the upgrade path.
    return new Response(null, { status: 101 });
}

interface ClosedGeneration {
    readonly connect: AuthorisedWsConnect;
    readonly generationVersion: number;
    readonly reason: string;
}

async function writeClosedGenerationResponse(
    context: Context,
    input: RegisterWsRoutesInput,
    closed: ClosedGeneration
): Promise<Response> {
    await writeClosedGeneration(input, closed);
    return toFailedSetupResponse(context);
}

function toFailedSetupResponse(context: Context): Response {
    return context.json({ error: 'WebSocket setup failed' }, 500);
}

/** A committed connect whose socket never registers costs its disconnect, never a lingering session. */
async function writeClosedGeneration(
    input: RegisterWsRoutesInput,
    { connect, generationVersion, reason }: ClosedGeneration
): Promise<void> {
    input.sessionRoutes.closeGeneration(connect.expected.id, connect.generation.generationId, generationVersion);
    await writeGenerationDisconnect(input, connect, reason);
}

async function writeGenerationDisconnect(
    input: RegisterWsRoutesInput,
    connect: AuthorisedWsConnect,
    reason: string
): Promise<void> {
    input.socketServer.expectedConnections.release(connect.expected);
    await enqueueGenerationEnd('disconnect', async () => {
        await input.appClientInboxService.enqueueAuthorisedWsClientDisconnect(
            toGenerationDisconnect(input, connect, reason)
        );
    });
}

function toInactiveGenerationResponse(context: Context): Response {
    return context.json({ error: 'WebSocket generation is no longer active' }, 409);
}

interface UnwrittenConnect {
    readonly connect: AuthorisedWsConnect;
    readonly written: Either<AppInboxFailure, AuthorisedWsClientMutationResult> | undefined;
}

/** A connect whose outcome the route did not see may still commit, so the abandon names its ticket too. */
async function writeUnwrittenConnectResponse(
    context: Context,
    input: RegisterWsRoutesInput,
    { connect, written }: UnwrittenConnect
): Promise<Response> {
    const generation = { sessionId: connect.expected.id, generationId: connect.generation.generationId };
    if (written?.right?.status === 'ticket-rejected') {
        return toWsTicketRejectionResponse(context, generation);
    }
    if (written?.right?.status === 'inactive') {
        return toInactiveGenerationResponse(context);
    }
    await enqueueGenerationEnd('connect abandon', async () => {
        await input.appClientInboxService.enqueueAuthorisedWsClientConnectAbandon({
            ...toGenerationDisconnect(input, connect, 'websocket-connect-failed'),
            ticketDigest: connect.enqueue.ticketDigest,
            ticketIssuedAtEpochMs: connect.enqueue.ticketIssuedAtEpochMs
        });
    });
    const failure = written?.left;
    return Response.json(
        { error: failure?.message ?? 'WebSocket connect failed' },
        { status: failure?.status ?? 503 }
    );
}

function toGenerationDisconnect(
    input: RegisterWsRoutesInput,
    connect: AuthorisedWsConnect,
    reason: string
): ToAuthorisedWsClientDisconnectEnqueueInput {
    return {
        connection: toAuthorisedWsClientConnection(connect.enqueue),
        disconnectedAtEpochMs: Math.max(input.nowEpochMs(), connect.generation.generationStartedAtEpochMs),
        reason
    };
}

async function enqueueGenerationEnd(
    command: 'disconnect' | 'connect abandon',
    enqueue: () => Promise<void>
): Promise<void> {
    try {
        await enqueue();
    }
    catch (error) {
        console.error(`WebSocket generation ${command} could not be enqueued`, error);
    }
}

function toWsTicketRejectionResponse(
    context: Context,
    generation: Readonly<{ sessionId: string; generationId: string | null; }>
): Response {
    const rejection = new RequestAuthFailure({
        kind: 'authentication',
        code: 'authentication-required',
        status: 401,
        message: 'Unauthorized: Invalid or expired websocket auth ticket',
        details: generation
    });
    console.warn(rejection);
    return toAuthErrorResponse(context, rejection);
}

export function toAuthorisedWsClientInput(
    url: URL,
    userAgent?: string,
    connectedAtEpochMs?: number
): RegisterAuthorisedWsClientInput {
    const applicationId = readNonEmptySearchParam(url, 'applicationId');
    const workspaceId = readNonEmptySearchParam(url, 'workspaceId');

    return {
        ...(applicationId ? { applicationId } : {}),
        ...(workspaceId ? { workspaceId } : {}),
        ...(userAgent ? { userAgent } : {}),
        ...(connectedAtEpochMs === undefined ? {} : { connectedAtEpochMs })
    };
}

export function toAuthorisedWsClientDisconnectInput(
    input: RallarWsLifecycleCloseInput
): ToAuthorisedWsClientDisconnectEnqueueInput {
    return {
        connection: readAuthorisedWsConnection(input),
        disconnectedAtEpochMs: input.disconnectedAtEpochMs,
        reason: input.reason
    };
}

export function toGroupPresenceSessionCleanupInput(
    input: RallarWsLifecycleCloseInput
): GroupPresenceSessionCleanupAppInboxPayload {
    return {
        connection: readAuthorisedWsConnection(input),
        disconnectedAtEpochMs: input.disconnectedAtEpochMs,
        reason: input.reason
    };
}

function isWebSocketUpgradeHeader(upgrade?: string): boolean {
    return upgrade?.trim().toLowerCase() === 'websocket';
}

function readNonEmptySearchParam(url: URL, name: string): string | undefined {
    const value = url.searchParams.get(name)?.trim();
    return value ? value : undefined;
}
