// Loaded into each API process of the reconnect delay measurement through BUN_OPTIONS, before the API's entry point.
// It observes and, in the old process alone, withholds lease renewals; it changes no constant and no product code.
import { appendFileSync, existsSync } from 'node:fs';

import { PSqlRtcTopologyDeliveryRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts';
import type { ReconnectProcessEvent } from './decode-reconnect-process-event.ts';

interface ObservedSocket {
    readonly data: Readonly<{ url: URL; }>;
}

interface ObservedSocketHandlers {
    open(socket: ObservedSocket): void;
    close(socket: ObservedSocket, code: number, reason: string): void;
}

/** The API logs this line when its lease is lost and it begins to stop (serve-api-application.ts). */
const HEALTH_SHUTDOWN_MESSAGE = 'RTC topology delivery health failed; stopping API process:';
const AUTHORISED_SOCKET_PATH = /^\/api\/ws\/([^/]+)$/;
const MAX_OUTCOME_LENGTH = 160;

const eventsPath = process.env.RALLAR_RECONNECT_DELAY_EVENTS_FILE;
if (eventsPath === undefined) {
    throw new Error('The reconnect delay preload needs RALLAR_RECONNECT_DELAY_EVENTS_FILE');
}
const holdPath = process.env.RALLAR_RECONNECT_DELAY_HOLD_FILE;

function writeEvent(event: ReconnectProcessEvent): void {
    appendFileSync(eventsPath!, JSON.stringify(event) + '\n', { mode: 0o600 });
}

observeRenewals();
observeHealthShutdown();
await observeSockets();

/**
 * Logs each renewal's send and its answer, refusal or error. Once the hold file exists, a renewal is never sent: the
 * heartbeat waits on it, as on a stalled statement.
 */
function observeRenewals(): void {
    const repository = PSqlRtcTopologyDeliveryRepository.prototype;
    const renewStreamLease = repository.renewStreamLease;
    let held = false;
    repository.renewStreamLease = async function (input) {
        if (holdPath !== undefined && existsSync(holdPath)) {
            if (!held) {
                held = true;
                writeEvent({ kind: 'renewal-held', atEpochMs: Date.now() });
            }
            return await new Promise<never>(() => undefined);
        }
        const sentAtEpochMs = Date.now();
        writeEvent({ kind: 'renewal-sent', atEpochMs: sentAtEpochMs });
        const reply = await renewStreamLease.call(this, input).catch((error: unknown) => {
            const outcome = (error instanceof Error ? error.message : String(error)).slice(0, MAX_OUTCOME_LENGTH);
            writeEvent({ kind: 'renewal-failed', atEpochMs: Date.now(), sentAtEpochMs, outcome });
            throw error;
        });
        writeEvent(
            reply.status === 'renewed'
                ? {
                    kind: 'renewal-answered',
                    atEpochMs: Date.now(),
                    sentAtEpochMs,
                    leaseExpiresAtEpochMs: Math.floor(reply.stream.leaseExpiresAtEpochMs)
                }
                : { kind: 'renewal-failed', atEpochMs: Date.now(), sentAtEpochMs, outcome: reply.status }
        );
        return reply;
    };
}

function observeHealthShutdown(): void {
    const log = console.error;
    console.error = (...messages) => {
        if (messages[0] === HEALTH_SHUTDOWN_MESSAGE) {
            writeEvent({ kind: 'health-shutdown', atEpochMs: Date.now() });
        }
        log(...messages);
    };
}

/** The adapter object the API copies into its Bun.serve options, resolved from the API's own package. */
async function observeSockets(): Promise<void> {
    const api = new URL('../../../../apps/api-v1/package.json', import.meta.url);
    const { websocket } = await import(import.meta.resolve('hono/bun', api.href)) as {
        websocket: ObservedSocketHandlers;
    };
    const { open, close } = websocket;
    websocket.open = function (socket) {
        writeSocketEvent('socket-open', socket);
        open.call(this, socket);
    };
    websocket.close = function (socket, code, reason) {
        writeSocketEvent('socket-close', socket);
        close.call(this, socket, code, reason);
    };
}

/** Only the session id is written: the upgrade URL also carries the single-use ticket. */
function writeSocketEvent(kind: 'socket-open' | 'socket-close', socket: ObservedSocket): void {
    const match = AUTHORISED_SOCKET_PATH.exec(socket.data.url.pathname);
    if (match?.[1] !== undefined) {
        writeEvent({ kind, atEpochMs: Date.now(), sessionId: decodeURIComponent(match[1]) });
    }
}
