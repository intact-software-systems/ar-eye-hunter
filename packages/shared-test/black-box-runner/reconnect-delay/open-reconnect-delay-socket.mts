import type { StateScope } from '@shared/api/state-types.ts';
import { API_CREATE_WS_PATH, toApiWsUrl } from '@shared/websocket/to-api-ws-url.ts';

import type { ApiV1RtcTopologyProofApi, ProofSession } from '../topology-replay/api-v1-rtc-topology-proof-api.mts';
import type { ReconnectHarnessEvent } from './compute-reconnect-delay-instants.ts';

export interface OpenReconnectDelaySocketInput {
    readonly api: Pick<ApiV1RtcTopologyProofApi, 'issueWebSocketTicket'>;
    readonly session: ProofSession;
    readonly scope: StateScope;
    /** The process the socket upgrades on; the ticket is issued by the session's own API base. */
    readonly wsBaseUrl: string;
    /** The old socket records only its close; the new one records its request and its open. */
    readonly role: 'old' | 'new';
    readonly events: ReconnectHarnessEvent[];
    /** Every frame the socket receives, on the harness clock, payload in memory only; absent where none is read. */
    readonly frames?: ReceivedReconnectFrame[];
    readonly timeoutMs: number;
}

/** One received frame: its arrival, its AL topic, and its message id, which names the connect generation it is for. */
export interface ReceivedReconnectFrame {
    readonly role: 'old' | 'new';
    readonly atEpochMs: number;
    readonly topicId: string;
    readonly msgId: string;
}

/**
 * The session's socket on one process, timed by the harness clock. A reconnect is requested before its ticket is
 * issued, as a browser's reconnect also asks for a ticket first. Resolves once the socket opens.
 */
export async function openReconnectDelaySocket(input: OpenReconnectDelaySocketInput): Promise<WebSocket> {
    const record = (kind: ReconnectHarnessEvent['kind'], closeCode: number | null = null): void => {
        input.events.push({ kind, atEpochMs: Date.now(), closeCode });
    };
    if (input.role === 'new') {
        record('new-socket-requested');
    }
    const ticket = await input.api.issueWebSocketTicket(input.session);
    const socket = new WebSocket(toApiWsUrl({
        wsBaseUrl: input.wsBaseUrl,
        createWsPath: API_CREATE_WS_PATH,
        sessionId: input.session.sessionId,
        ticket,
        scope: input.scope
    }));
    socket.addEventListener('message', (event) => {
        input.frames?.push({ role: input.role, atEpochMs: Date.now(), ...toFrameIdentity(event.data) });
    });
    return await new Promise<WebSocket>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`The ${input.role} socket did not open`)), input.timeoutMs);
        socket.addEventListener('open', () => {
            clearTimeout(timeout);
            if (input.role === 'new') {
                record('new-socket-open');
            }
            resolve(socket);
        });
        socket.addEventListener('close', (event) => {
            clearTimeout(timeout);
            if (input.role === 'old') {
                record('old-socket-closed', event.code);
            }
            reject(new Error(`The ${input.role} socket closed with ${event.code}`));
        });
    });
}

function toFrameIdentity(data: unknown): Pick<ReceivedReconnectFrame, 'topicId' | 'msgId'> {
    try {
        const parsed: unknown = JSON.parse(typeof data === 'string' ? data : String(data));
        const frame = parsed as { route?: { topicId?: unknown; }; id?: { msgId?: unknown; }; type?: unknown; };
        const topicId = frame.route?.topicId ?? frame.type;
        const msgId = frame.id?.msgId;
        return {
            topicId: typeof topicId === 'string' ? topicId : 'unknown',
            msgId: typeof msgId === 'string' ? msgId : ''
        };
    }
    catch {
        return { topicId: 'not-json', msgId: '' };
    }
}
