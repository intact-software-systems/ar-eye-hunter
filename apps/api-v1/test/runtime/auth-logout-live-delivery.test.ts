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
import { toApiWsUrl, type ToApiWsUrlInput } from '@shared/websocket/to-api-ws-url.ts';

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
 * How long after the logout answer the serving process may take to close the session's socket: each test waits no
 * longer than this for the close, straight after the answer. The logout frame, which that process used to write before
 * it closed the socket, was measured no sooner than 3 s after the answer.
 */
const CLOSE_BOUND_MS = 1_500;
/** How long the addressee of a logged-out socket's signal is watched after the still-logged-in control frame arrived. */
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
    readonly socket: CloseRecordingSocket;
}

/** One principal's logged-out session beside a session of the same principal that stays logged in, and another principal. */
interface LogoutScene {
    readonly api: InMemoryApiProcess;
    readonly loggedOut: LoggedInClient;
    readonly stillLoggedIn: LoggedInClient;
    readonly peer: LoggedInClient;
}

/** A logout's answer, and what its client held when it sent the logout: every later frame arrived after that. */
interface LogoutAnswer {
    readonly answeredAtMs: number;
    readonly framesHeldAtRequest: number;
}

/** What a client that asked for a socket saw of it. */
interface UpgradeOutcome {
    readonly opened: boolean;
    readonly error: string;
    readonly close: SocketClose;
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

/*
 * What these tests can show of one process. Its close reaches the client about when the logout answer does, and a
 * closed client socket receives and sends nothing, so nothing after the close is the server's doing as far as a
 * client can tell. Each test therefore pins the close itself (code, reason, and how soon after the answer), that no
 * frame, the logout frame included, arrived between the logout request and the close, and that the process goes on
 * serving the sessions still logged in. The server's own refusals are pinned where they can be reached: a frame from a
 * closed socket in `create-json-web-socket-events.test.ts`, and the logout row handled for a socket already closed in
 * `packages/tests/shared-server/rallar-system/auth/auth-logout-cluster-delivery.test.ts`.
 */

test('a logged-out socket is closed at once, before any logout frame, and RTC signals go on reaching a session still logged in', async () => {
    const scene = await openLogoutScene();
    try {
        const beforeLogout = writeRtcSignal(scene.peer, scene.loggedOut);
        await scene.loggedOut.socket.waitForFrame(isFrame(beforeLogout));

        const logout = await logOut(scene.loggedOut);
        await waitWithin(() => scene.loggedOut.socket.closes.length > 0, CLOSE_BOUND_MS);
        writeRtcSignal(scene.peer, scene.loggedOut);
        const control = writeRtcSignal(scene.peer, scene.stillLoggedIn);
        await scene.stillLoggedIn.socket.waitForFrame(isFrame(control));

        expectClosedAtOnceWithNoFrame(scene.loggedOut, logout, 'signal to the logged-out socket');
    }
    finally {
        closeScene(scene);
    }
}, TEST_TIMEOUT_MS);

test('an RTC signal a logged-out session\'s client sends after its logout answer is relayed to nobody', async () => {
    const scene = await openLogoutScene();
    try {
        const beforeLogout = writeRtcSignal(scene.loggedOut, scene.peer);
        await scene.peer.socket.waitForFrame(isFrame(beforeLogout));

        const logout = await logOut(scene.loggedOut);
        // Sent on a client socket the server's close has usually reached already, so this seldom reaches the server.
        const afterLogout = writeRtcSignal(scene.loggedOut, scene.peer);
        await waitWithin(() => scene.loggedOut.socket.closes.length > 0, CLOSE_BOUND_MS);
        const control = writeRtcSignal(scene.stillLoggedIn, scene.peer);
        await scene.peer.socket.waitForFrame(isFrame(control));
        await waitWithin(() => scene.peer.socket.frames.some(isFrame(afterLogout)), SILENCE_WINDOW_MS);

        expect(scene.peer.socket.frames.filter(isFrame(afterLogout))).toEqual([]);
        expectClosedAtOnceWithNoFrame(scene.loggedOut, logout, 'signal from the logged-out socket');
    }
    finally {
        closeScene(scene);
    }
}, TEST_TIMEOUT_MS);

test('a logged-out socket is closed at once, and principal state committed later goes on reaching a session still logged in', async () => {
    const scene = await openLogoutScene();
    try {
        const beforeLogout = await writePrincipalDisplayName(scene.stillLoggedIn);
        await scene.loggedOut.socket.waitForFrame(isPrincipalSnapshotOf(beforeLogout));
        await scene.loggedOut.socket.waitForFrame(isPrincipalEventOf(beforeLogout));

        const logout = await logOut(scene.loggedOut);
        await waitWithin(() => scene.loggedOut.socket.closes.length > 0, CLOSE_BOUND_MS);
        const afterLogout = await writePrincipalDisplayName(scene.stillLoggedIn);
        await scene.stillLoggedIn.socket.waitForFrame(isPrincipalSnapshotOf(afterLogout));
        await scene.stillLoggedIn.socket.waitForFrame(isPrincipalEventOf(afterLogout));

        expectClosedAtOnceWithNoFrame(scene.loggedOut, logout, 'principal state frame');
    }
    finally {
        closeScene(scene);
    }
}, TEST_TIMEOUT_MS);

test('a socket ticket issued before the logout is refused at the upgrade after it', async () => {
    const api = await startInMemoryApiProcess();
    try {
        const session = await logIn(api, 'alice', 'late-upgrade');
        const target = await writeClusterProofSocketTarget({ api: proofApi, session, scope: SCOPE });
        await writeLogout(session);

        expect(await readUpgradeOutcome(target)).toEqual({
            opened: false,
            error: expect.stringContaining('Expected 101 status code: 401'),
            close: { code: 1006, reason: '' }
        });
    }
    finally {
        api.child.kill('SIGKILL');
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
    const session = await logIn(api, principal, label);
    const socket = await CloseRecordingSocket.open(
        await writeClusterProofSocketTarget({ api: proofApi, session, scope: SCOPE }),
        { label, closeReason: 'test-complete', timeoutMs: DELIVERY_TIMEOUT_MS, now: () => Date.now() }
    );
    return { session, socket };
}

async function logIn(api: InMemoryApiProcess, principal: ProofPrincipal, label: string): Promise<ProofSession> {
    return await proofApi.login({
        label,
        principal,
        apiBaseUrl: api.baseUrl,
        wsBaseUrl: api.baseUrl.replace(/^http/u, 'ws')
    });
}

function closeScene(scene: LogoutScene): void {
    for (const client of [scene.loggedOut, scene.stillLoggedIn, scene.peer]) {
        client.socket.close();
    }
    scene.api.child.kill('SIGKILL');
}

/** Logs the client's session out, and answers when the 200 arrived and what its socket held when the logout left. */
async function logOut(client: LoggedInClient): Promise<LogoutAnswer> {
    const framesHeldAtRequest = client.socket.frames.length;
    return { answeredAtMs: await writeLogout(client.session), framesHeldAtRequest };
}

/** Logs the session out over HTTP and answers when its 200 arrived. */
async function writeLogout(session: ProofSession): Promise<number> {
    const response = await fetch(
        `${session.apiBaseUrl}${toApiMutationRequestPath('/api/auth/logout', crypto.randomUUID())}`,
        { method: 'POST', headers: { Authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId } }
    );
    const answeredAtMs = performance.now();
    expect({ status: response.status, body: await response.json() }).toEqual({ status: 200, body: { loggedOut: true } });
    return answeredAtMs;
}

/**
 * The server's one close, within the bound of the logout answer, and no frame since the logout request. A socket that
 * never closed has an infinite delay.
 */
function expectClosedAtOnceWithNoFrame(client: LoggedInClient, logout: LogoutAnswer, measured: string): void {
    const closeDelayMs = (client.socket.closedAtMs ?? Number.POSITIVE_INFINITY) - logout.answeredAtMs;
    console.info(`[auth-logout-live-delivery] ${measured}: logout 200 -> close ${closeDelayMs.toFixed(1)} ms`);
    expect({
        socketCloses: client.socket.closes,
        topicsDeliveredAfterLogoutRequest: toTopics(client.socket.frames.slice(logout.framesHeldAtRequest))
    }).toEqual({
        socketCloses: [{ code: 1000, reason: 'auth-logout' }],
        topicsDeliveredAfterLogoutRequest: []
    });
    expect(closeDelayMs).toBeLessThan(CLOSE_BOUND_MS);
}

/** Asks for the socket once: a socket that does open is closed by this client, so the outcome always arrives. */
function readUpgradeOutcome(target: ToApiWsUrlInput): Promise<UpgradeOutcome> {
    return new Promise((resolve) => {
        const socket = new WebSocket(toApiWsUrl(target));
        let opened = false;
        let error = '';
        socket.addEventListener('open', () => {
            opened = true;
            socket.close();
        });
        socket.addEventListener('error', (event) => {
            error = event instanceof ErrorEvent ? event.message : String(event);
        });
        socket.addEventListener('close', (event) => {
            resolve({ opened, error, close: { code: event.code, reason: event.reason } });
        });
    });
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
