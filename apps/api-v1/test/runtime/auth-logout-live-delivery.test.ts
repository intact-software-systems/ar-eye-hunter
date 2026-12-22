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
import type { ToApiWsUrlInput } from '@shared/websocket/to-api-ws-url.ts';

import { IN_MEMORY_API_STARTUP_TIMEOUT_MS, startInMemoryApiProcess, type InMemoryApiProcess } from './in-memory-api-process.ts';

const SCOPE: StateScope = { applicationId: 'auth-logout-live-delivery', workspaceId: 'workspace' };
const RTC_SIGNALING_TOPIC = 'rtc-signaling';
const PRINCIPAL_SNAPSHOT_TOPIC = 'client-state.snapshot';
const PRINCIPAL_EVENT_TOPIC = 'client-state.event';

/** The server refuses a signal whose deadline is absent or beyond its signal horizon. */
const SIGNAL_TTL_MS = 30_000;

/** How long a frame the server does deliver may take. */
const DELIVERY_TIMEOUT_MS = 20_000;
/**
 * How long after the logout answer the serving process may take to close the session's socket. The logout frame, which
 * that process used to write before it closed the socket, was measured no sooner than 3 s after the answer.
 */
const CLOSE_BOUND_MS = 1_500;
/** How long a logged-out socket, or its addressee, is watched after the still-logged-in control frame arrived. */
const SILENCE_WINDOW_MS = 1_000;
/** A watch past where the logout frame used to arrive: it was measured up to 6.5 s after the logout answer. */
const LOGOUT_FRAME_WINDOW_MS = 7_500;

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
    readonly socket: CloseRecordingSocket;
}

/** One principal's logged-out session beside a session of the same principal that stays logged in, and another principal. */
interface LogoutScene {
    readonly api: InMemoryApiProcess;
    readonly loggedOut: LoggedInClient;
    readonly stillLoggedIn: LoggedInClient;
    readonly peer: LoggedInClient;
}

/** What a client held when its logout was answered; every later frame arrived after the answer. */
interface LogoutAnswer {
    readonly answeredAtMs: number;
    readonly framesHeld: number;
}

/**
 * The one thing here that is not the product: a client that acts on no frame. It never closes its own socket on a
 * logout frame, so every close it records before a test ends is the server's, and it goes on sending when a test
 * tells it to.
 */
class CloseRecordingSocket extends ClusterProofSocket {
    readonly #closes: SocketClose[] = [];
    #closedAtMs: number | undefined;

    private constructor(target: ToApiWsUrlInput, policy: ClusterProofSocket.Policy) {
        super(target, policy);
        this.socket.addEventListener('close', (event) => {
            this.#closedAtMs ??= performance.now();
            this.#closes.push({ code: event.code, reason: event.reason });
        });
    }

    static async open(target: ToApiWsUrlInput, policy: ClusterProofSocket.Policy): Promise<CloseRecordingSocket> {
        return await new CloseRecordingSocket(target, policy).start();
    }

    get closes(): readonly SocketClose[] {
        return this.#closes;
    }

    get closedAtMs(): number | undefined {
        return this.#closedAtMs;
    }
}

const proofApi = new ApiV1RtcTopologyProofApi({
    alice: { username: 'alice', password: 'secret' },
    bob: { username: 'bob', password: 'secret' },
    admin: { username: 'admin', password: 'admin' }
});
const TEST_TIMEOUT_MS = IN_MEMORY_API_STARTUP_TIMEOUT_MS + 60_000;

test('a logged-out socket is closed at once, and receives neither a logout frame nor an RTC signal sent to it later', async () => {
    const scene = await openLogoutScene();
    try {
        const beforeLogout = writeRtcSignal(scene.peer, scene.loggedOut);
        await scene.loggedOut.socket.waitForFrame(isFrame(beforeLogout));

        const logout = await logOut(scene.loggedOut);
        writeRtcSignal(scene.peer, scene.loggedOut);
        const control = writeRtcSignal(scene.peer, scene.stillLoggedIn);
        await scene.stillLoggedIn.socket.waitForFrame(isFrame(control));
        await Bun.sleep(LOGOUT_FRAME_WINDOW_MS);

        const closeDelayMs = reportCloseDelayMs(scene.loggedOut, logout, 'signal to the logged-out socket');

        expect({
            socketCloses: scene.loggedOut.socket.closes,
            topicsDeliveredAfterLogoutAnswer: toTopics(scene.loggedOut.socket.frames.slice(logout.framesHeld))
        }).toEqual({
            socketCloses: [{ code: 1000, reason: 'auth-logout' }],
            topicsDeliveredAfterLogoutAnswer: []
        });
        expect(closeDelayMs).toBeLessThan(CLOSE_BOUND_MS);
    }
    finally {
        closeScene(scene);
    }
}, TEST_TIMEOUT_MS);

test('an RTC signal a logged-out socket sends after its logout answer reaches nobody, and the socket is closed at once', async () => {
    const scene = await openLogoutScene();
    try {
        const beforeLogout = writeRtcSignal(scene.loggedOut, scene.peer);
        await scene.peer.socket.waitForFrame(isFrame(beforeLogout));

        const logout = await logOut(scene.loggedOut);
        const afterLogout = writeRtcSignal(scene.loggedOut, scene.peer);
        const control = writeRtcSignal(scene.stillLoggedIn, scene.peer);
        await scene.peer.socket.waitForFrame(isFrame(control));
        await waitWithin(() => scene.loggedOut.socket.closes.length > 0, CLOSE_BOUND_MS);
        await waitWithin(() => scene.peer.socket.frames.some(isFrame(afterLogout)), SILENCE_WINDOW_MS);

        const closeDelayMs = reportCloseDelayMs(scene.loggedOut, logout, 'signal from the logged-out socket');

        expect({
            socketCloses: scene.loggedOut.socket.closes,
            signalsRelayedFromLoggedOutSocket: scene.peer.socket.frames.filter(isFrame(afterLogout)).length,
            topicsDeliveredAfterLogoutAnswer: toTopics(scene.loggedOut.socket.frames.slice(logout.framesHeld))
        }).toEqual({
            socketCloses: [{ code: 1000, reason: 'auth-logout' }],
            signalsRelayedFromLoggedOutSocket: 0,
            topicsDeliveredAfterLogoutAnswer: []
        });
        expect(closeDelayMs).toBeLessThan(CLOSE_BOUND_MS);
    }
    finally {
        closeScene(scene);
    }
}, TEST_TIMEOUT_MS);

test('a logged-out socket is closed at once and receives no principal state frame committed after its logout answer', async () => {
    const scene = await openLogoutScene();
    try {
        const beforeLogout = await writePrincipalDisplayName(scene.stillLoggedIn);
        await scene.loggedOut.socket.waitForFrame(isPrincipalSnapshotOf(beforeLogout));
        await scene.loggedOut.socket.waitForFrame(isPrincipalEventOf(beforeLogout));

        const logout = await logOut(scene.loggedOut);
        const afterLogout = await writePrincipalDisplayName(scene.stillLoggedIn);
        await scene.stillLoggedIn.socket.waitForFrame(isPrincipalSnapshotOf(afterLogout));
        await scene.stillLoggedIn.socket.waitForFrame(isPrincipalEventOf(afterLogout));
        await waitWithin(() => scene.loggedOut.socket.closes.length > 0, CLOSE_BOUND_MS);
        await waitWithin(() => scene.loggedOut.socket.frames.length > logout.framesHeld, SILENCE_WINDOW_MS);

        const closeDelayMs = reportCloseDelayMs(scene.loggedOut, logout, 'principal state frame');

        expect({
            socketCloses: scene.loggedOut.socket.closes,
            topicsDeliveredAfterLogoutAnswer: toTopics(scene.loggedOut.socket.frames.slice(logout.framesHeld))
        }).toEqual({
            socketCloses: [{ code: 1000, reason: 'auth-logout' }],
            topicsDeliveredAfterLogoutAnswer: []
        });
        expect(closeDelayMs).toBeLessThan(CLOSE_BOUND_MS);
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
    const socket = await CloseRecordingSocket.open(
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

/** Logs the session out over HTTP and answers what its socket held when the 200 arrived. */
async function logOut(client: LoggedInClient): Promise<LogoutAnswer> {
    const { session, socket } = client;
    const response = await fetch(
        `${session.apiBaseUrl}${toApiMutationRequestPath('/api/auth/logout', crypto.randomUUID())}`,
        { method: 'POST', headers: { Authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId } }
    );
    const answer = { answeredAtMs: performance.now(), framesHeld: socket.frames.length };
    expect({ status: response.status, body: await response.json() }).toEqual({ status: 200, body: { loggedOut: true } });
    return answer;
}

/** How long after the logout answer the socket closed: negative when the close arrived first, infinite when it never did. */
function reportCloseDelayMs(client: LoggedInClient, logout: LogoutAnswer, measured: string): number {
    const delayMs = (client.socket.closedAtMs ?? Number.POSITIVE_INFINITY) - logout.answeredAtMs;
    console.info(`[auth-logout-live-delivery] ${measured}: logout 200 -> close ${delayMs.toFixed(1)} ms`);
    return delayMs;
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
