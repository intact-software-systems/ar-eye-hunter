import { expect, test } from 'bun:test';

import {
    ClusterProofSocket,
    writeClusterProofSocketTarget
} from '@shared-test/black-box-runner/cluster-proofs/cluster-proof-socket.mts';
import {
    ApiV1RtcTopologyProofApi,
    requestJson,
    type ProofPrincipal,
    type ProofSession
} from '@shared-test/black-box-runner/topology-replay/api-v1-rtc-topology-proof-api.mts';
import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { ToApiWsUrlInput } from '@shared/websocket/to-api-ws-url.ts';

import { IN_MEMORY_API_STARTUP_TIMEOUT_MS, startInMemoryApiProcess, type InMemoryApiProcess } from './in-memory-api-process.ts';

const SCOPE: StateScope = { applicationId: 'auth-logout-live-delivery', workspaceId: 'workspace' };
const RTC_SIGNALING_TOPIC = 'rtc-signaling';
const LOGOUT_TOPIC = 'auth.session.logout';
const PRINCIPAL_SNAPSHOT_TOPIC = 'client-state.snapshot';
const PRINCIPAL_EVENT_TOPIC = 'client-state.event';

/** The server refuses a signal whose deadline is absent or beyond its signal horizon. */
const SIGNAL_TTL_MS = 30_000;

/** How long a frame the server does deliver may take: a logout frame was measured up to 6.5 s after its HTTP answer. */
const DELIVERY_TIMEOUT_MS = 20_000;
/** How long the server has to close a logged-out socket after it wrote the logout frame. */
const CLOSE_TIMEOUT_MS = 2_000;
/** How long a logged-out socket, or its addressee, is watched after the still-logged-in control frame arrived. */
const SILENCE_WINDOW_MS = 1_000;

interface SocketClose {
    readonly code: number;
    readonly reason: string;
}

interface PrincipalChange {
    readonly requestId: string;
    readonly displayName: string;
}

interface LoggedInClient {
    readonly session: ProofSession;
    readonly socket: LogoutIgnoringSocket;
}

/** One principal's logged-out session beside a session of the same principal that stays logged in, and another principal. */
interface LogoutScene {
    readonly api: InMemoryApiProcess;
    readonly loggedOut: LoggedInClient;
    readonly stillLoggedIn: LoggedInClient;
    readonly peer: LoggedInClient;
}

/**
 * The one thing here that is not the product: a client that does nothing when the logout frame arrives. It keeps its
 * socket, records when the frame arrived and how the socket closed, and goes on sending when a test tells it to.
 */
class LogoutIgnoringSocket extends ClusterProofSocket {
    readonly #closes: SocketClose[] = [];
    #logoutFrameArrivedAtMs: number | undefined;

    private constructor(target: ToApiWsUrlInput, policy: ClusterProofSocket.Policy) {
        super(target, policy);
        this.socket.addEventListener('close', (event) => {
            this.#closes.push({ code: event.code, reason: event.reason });
        });
    }

    static async open(target: ToApiWsUrlInput, policy: ClusterProofSocket.Policy): Promise<LogoutIgnoringSocket> {
        return await new LogoutIgnoringSocket(target, policy).start();
    }

    get closes(): readonly SocketClose[] {
        return this.#closes;
    }

    get logoutFrameArrivedAtMs(): number | undefined {
        return this.#logoutFrameArrivedAtMs;
    }

    protected override setFrame(frame: ALMessage): Either<Error, true> {
        if (frame.route.topicId === LOGOUT_TOPIC) {
            this.#logoutFrameArrivedAtMs ??= performance.now();
        }
        return Either.ofRight(true);
    }
}

const proofApi = new ApiV1RtcTopologyProofApi({
    alice: { username: 'alice', password: 'secret' },
    bob: { username: 'bob', password: 'secret' },
    admin: { username: 'admin', password: 'admin' }
});
const TEST_TIMEOUT_MS = IN_MEMORY_API_STARTUP_TIMEOUT_MS + 60_000;

test('a logged-out socket is closed and receives no RTC signal sent to it after its logout frame', async () => {
    const scene = await openLogoutScene();
    try {
        const beforeLogout = writeRtcSignal(scene.peer, scene.loggedOut);
        await scene.loggedOut.socket.waitForFrame(isFrame(beforeLogout));

        const framesAtLogout = await logOutAfterLogoutFrame(scene.loggedOut, 'signal to the logged-out socket');
        const afterLogout = writeRtcSignal(scene.peer, scene.loggedOut);
        const control = writeRtcSignal(scene.peer, scene.stillLoggedIn);
        await scene.stillLoggedIn.socket.waitForFrame(isFrame(control));
        await waitWithin(() => scene.loggedOut.socket.frames.some(isFrame(afterLogout)), SILENCE_WINDOW_MS);
        await waitWithin(() => scene.loggedOut.socket.closes.length > 0, CLOSE_TIMEOUT_MS);

        expect({
            socketCloses: scene.loggedOut.socket.closes,
            topicsDeliveredAfterLogoutFrame: toTopics(scene.loggedOut.socket.frames.slice(framesAtLogout))
        }).toEqual({
            socketCloses: [{ code: 1000, reason: 'auth-logout' }],
            topicsDeliveredAfterLogoutFrame: []
        });
    }
    finally {
        closeScene(scene);
    }
}, TEST_TIMEOUT_MS);

test('an RTC signal a logged-out socket sends after its logout frame reaches nobody, and the socket is closed', async () => {
    const scene = await openLogoutScene();
    try {
        const beforeLogout = writeRtcSignal(scene.loggedOut, scene.peer);
        await scene.peer.socket.waitForFrame(isFrame(beforeLogout));

        await logOutAfterLogoutFrame(scene.loggedOut, 'signal from the logged-out socket');
        const afterLogout = writeRtcSignal(scene.loggedOut, scene.peer);
        const control = writeRtcSignal(scene.stillLoggedIn, scene.peer);
        await scene.peer.socket.waitForFrame(isFrame(control));
        await waitWithin(() => scene.peer.socket.frames.some(isFrame(afterLogout)), SILENCE_WINDOW_MS);
        await waitWithin(() => scene.loggedOut.socket.closes.length > 0, CLOSE_TIMEOUT_MS);

        expect({
            socketCloses: scene.loggedOut.socket.closes,
            signalsRelayedFromLoggedOutSocket: scene.peer.socket.frames.filter(isFrame(afterLogout)).length
        }).toEqual({
            socketCloses: [{ code: 1000, reason: 'auth-logout' }],
            signalsRelayedFromLoggedOutSocket: 0
        });
    }
    finally {
        closeScene(scene);
    }
}, TEST_TIMEOUT_MS);

test('a logged-out socket is closed and receives no principal state frame committed after its logout frame', async () => {
    const scene = await openLogoutScene();
    try {
        const beforeLogout = await writePrincipalDisplayName(scene.stillLoggedIn);
        await scene.loggedOut.socket.waitForFrame(isPrincipalSnapshotOf(beforeLogout));
        await scene.loggedOut.socket.waitForFrame(isPrincipalEventOf(beforeLogout));

        const framesAtLogout = await logOutAfterLogoutFrame(scene.loggedOut, 'principal state frame');
        const afterLogout = await writePrincipalDisplayName(scene.stillLoggedIn);
        await scene.stillLoggedIn.socket.waitForFrame(isPrincipalSnapshotOf(afterLogout));
        await scene.stillLoggedIn.socket.waitForFrame(isPrincipalEventOf(afterLogout));
        await waitWithin(() => scene.loggedOut.socket.frames.length > framesAtLogout, SILENCE_WINDOW_MS);
        await waitWithin(() => scene.loggedOut.socket.closes.length > 0, CLOSE_TIMEOUT_MS);

        expect({
            socketCloses: scene.loggedOut.socket.closes,
            topicsDeliveredAfterLogoutFrame: toTopics(scene.loggedOut.socket.frames.slice(framesAtLogout))
        }).toEqual({
            socketCloses: [{ code: 1000, reason: 'auth-logout' }],
            topicsDeliveredAfterLogoutFrame: []
        });
    }
    finally {
        closeScene(scene);
    }
}, TEST_TIMEOUT_MS);

/**
 * Each scene owns its API: the profile admits five logins of one username a minute, and a scene logs alice in twice.
 * The session that stays logged in opens first, so its connect publishes nothing to its principal later on.
 */
async function openLogoutScene(): Promise<LogoutScene> {
    const api = await startInMemoryApiProcess();
    try {
        const stillLoggedIn = await openLoggedInClient(api, 'alice', 'still-logged-in');
        const loggedOut = await openLoggedInClient(api, 'alice', 'logged-out');
        return { api, loggedOut, stillLoggedIn, peer: await openLoggedInClient(api, 'bob', 'peer') };
    }
    catch (error) {
        api.child.kill('SIGKILL');
        throw error;
    }
}

async function openLoggedInClient(
    api: InMemoryApiProcess,
    principal: ProofPrincipal,
    label: string
): Promise<LoggedInClient> {
    const session = await proofApi.login({
        label,
        principal,
        apiBaseUrl: api.baseUrl,
        wsBaseUrl: api.baseUrl.replace(/^http/u, 'ws')
    });
    const socket = await LogoutIgnoringSocket.open(
        await writeClusterProofSocketTarget({ api: proofApi, session, scope: SCOPE }),
        { label, closeReason: 'test-complete', timeoutMs: DELIVERY_TIMEOUT_MS, now: () => Date.now() }
    );
    return { session, socket };
}

function closeScene(scene: LogoutScene): void {
    for (const client of [scene.loggedOut, scene.stillLoggedIn, scene.peer]) {
        client.socket.close();
    }
    scene.api.child.kill('SIGKILL');
}

/**
 * Logs the session out over HTTP and returns once its socket holds the logout frame, so nothing a test does next races
 * the frame. Answers how many frames the socket held then; every later frame arrived after the logout frame.
 */
async function logOutAfterLogoutFrame(client: LoggedInClient, measured: string): Promise<number> {
    const { session, socket } = client;
    const response = await fetch(
        `${session.apiBaseUrl}${toApiMutationRequestPath('/api/auth/logout', crypto.randomUUID())}`,
        { method: 'POST', headers: { Authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId } }
    );
    const answeredAtMs = performance.now();
    expect({ status: response.status, body: await response.json() }).toEqual({ status: 200, body: { loggedOut: true } });

    const frame = await socket.waitForFrame((candidate) => candidate.route.topicId === LOGOUT_TOPIC);
    expect(JSON.parse(frame.payload.resource)).toEqual({
        sessionId: session.sessionId,
        closeCode: 1000,
        reason: 'auth-logout'
    });
    const delayMs = (socket.logoutFrameArrivedAtMs ?? Number.NaN) - answeredAtMs;
    console.info(`[auth-logout-live-delivery] ${measured}: logout 200 -> logout frame ${delayMs.toFixed(1)} ms`);
    return socket.frames.indexOf(frame) + 1;
}

/** Sends one ICE candidate signal over the sender's socket, as a browser's signaling transport frames it. */
function writeRtcSignal(sender: LoggedInClient, recipient: LoggedInClient): ALMessage {
    const fromId = sender.session.sessionId;
    const toId = recipient.session.sessionId;
    const signal = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: fromId,
        route: newALEventRoute(RTC_SIGNALING_TOPIC, toId),
        toPeerId: toId,
        typeId: RTC_SIGNALING_TOPIC,
        options: { ttlMs: SIGNAL_TTL_MS },
        resource: {
            channel: 'RtcSignal',
            type: 'Signal',
            fromId,
            toId,
            sessionId: fromId,
            token: 'signal-token',
            signalType: 'IceCandidate',
            connectionGeneration: 1,
            payload: { description: null, candidate: { candidate: 'candidate:0 1 UDP 1 192.0.2.1 9 typ host' } }
        }
    });
    sender.socket.send(signal);
    return signal;
}

/**
 * Commits a change of the principal's own record, which the server publishes to that principal's sockets as one
 * snapshot page and one event.
 */
async function writePrincipalDisplayName(actor: LoggedInClient): Promise<PrincipalChange> {
    const { session } = actor;
    const change = { requestId: crypto.randomUUID(), displayName: `name-${crypto.randomUUID()}` };
    await requestJson(
        session.apiBaseUrl,
        toApiMutationRequestPath(
            `/api/state/apps/${SCOPE.applicationId}/workspaces/${SCOPE.workspaceId}/clients/${session.clientId}/principal`,
            change.requestId
        ),
        { method: 'PUT', session, body: { username: session.principal, displayName: change.displayName } }
    );
    return change;
}

function isFrame(sent: ALMessage): (frame: ALMessage) => boolean {
    return (frame) => frame.id.msgId === sent.id.msgId;
}

function isPrincipalSnapshotOf(change: PrincipalChange): (frame: ALMessage) => boolean {
    return (frame) => frame.route.topicId === PRINCIPAL_SNAPSHOT_TOPIC && frame.payload.resource.includes(change.displayName);
}

function isPrincipalEventOf(change: PrincipalChange): (frame: ALMessage) => boolean {
    return (frame) => frame.route.topicId === PRINCIPAL_EVENT_TOPIC && JSON.parse(frame.payload.resource).requestId === change.requestId;
}

function toTopics(frames: readonly ALMessage[]): readonly string[] {
    return frames.map((frame) => frame.route.topicId);
}

/** Answers true as soon as `read` does, and false once the window passed without it. */
async function waitWithin(read: () => boolean, windowMs: number): Promise<boolean> {
    const deadline = performance.now() + windowMs;
    while (!read()) {
        if (performance.now() >= deadline) {
            return false;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return true;
}
