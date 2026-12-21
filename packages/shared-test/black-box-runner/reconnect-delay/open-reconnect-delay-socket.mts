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
    readonly timeoutMs: number;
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
