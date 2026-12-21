// EXPERIMENT, NEVER MERGE: a stand-in for live-delivery slice 3. See EXPERIMENT-NOT-A-DESIGN.md.
import type { Socket, TCPSocketListener } from 'bun';

import { AppTopics } from '@shared/api/api-config.ts';

import type { ApiV1DatabaseNotificationPort } from './api-v1-database-lifecycle.ts';

export interface ExperimentRtcSignalLinkInput {
    readonly notification: ApiV1DatabaseNotificationPort;
    readonly listenPort: number;
    /** Every process's link port, this one's included. */
    readonly peerPorts: readonly number[];
}

export interface ExperimentRtcSignalLink {
    readonly notification: ApiV1DatabaseNotificationPort;
    /** Resolves once an outbound socket to every peer is open. */
    readonly connected: Promise<void>;
    stop(): Promise<void>;
}

type LinkListener = (payload: string) => void | Promise<void>;

const RECONNECT_DELAY_MS = 250;

/**
 * A NOTIFY of an inline RTC signaling notice is written to a loopback TCP socket to every other process instead of
 * the pooled `pg_notify`; every other notification and every LISTEN still use PostgreSQL.
 */
export function startExperimentRtcSignalLink(input: ExperimentRtcSignalLinkInput): ExperimentRtcSignalLink {
    const listeners = new Map<string, LinkListener[]>();
    const peers = new Map<number, Socket<undefined> | undefined>();
    let stopped = false;
    let delivery = Promise.resolve();
    const deliverLine = (line: string) => {
        const frame = JSON.parse(line) as { channel: string; payload: string; };
        delivery = delivery.then(async () => {
            for (const listener of listeners.get(frame.channel) ?? []) {
                await listener(frame.payload);
            }
        }).catch((error) => console.error('Experiment RTC signal link delivery failed', error));
    };
    const pendingText = new WeakMap<Socket<undefined>, string>();
    // A socket that took part of a frame keeps the rest, in order, until it drains.
    const unwritten = new Map<Socket<undefined>, Buffer>();
    const write = (socket: Socket<undefined>, bytes: Buffer) => {
        const queued = unwritten.get(socket);
        const pending = queued === undefined ? bytes : Buffer.concat([queued, bytes]);
        const written = queued === undefined ? socket.write(pending) : 0;
        if (written < pending.length) {
            unwritten.set(socket, pending.subarray(Math.max(0, written)));
        }
    };
    const server: TCPSocketListener<undefined> = Bun.listen<undefined>({
        hostname: '127.0.0.1',
        port: input.listenPort,
        socket: {
            data: (socket, data) => {
                const lines = ((pendingText.get(socket) ?? '') + data.toString('utf8')).split('\n');
                pendingText.set(socket, lines.pop() ?? '');
                lines.forEach(deliverLine);
            }
        }
    });
    const connectPeer = async (port: number): Promise<void> => {
        while (!stopped) {
            try {
                const socket = await Bun.connect<undefined>({
                    hostname: '127.0.0.1',
                    port,
                    socket: {
                        data: () => {},
                        drain: (socket) => {
                            const pending = unwritten.get(socket);
                            unwritten.delete(socket);
                            if (pending !== undefined) {
                                write(socket, pending);
                            }
                        },
                        close: (socket) => {
                            // Whatever it had not written is lost, as a NOTIFY on a dropped connection is.
                            unwritten.delete(socket);
                            peers.set(port, undefined);
                            if (!stopped) {
                                void connectPeer(port);
                            }
                        }
                    }
                });
                peers.set(port, socket);
                return;
            }
            catch {
                await Bun.sleep(RECONNECT_DELAY_MS);
            }
        }
    };
    const peerPorts = input.peerPorts.filter((port) => port !== input.listenPort);
    const connected = Promise.all(peerPorts.map(connectPeer)).then(() => undefined);
    return {
        connected,
        notification: {
            notify: async (channel, message) => {
                const sockets = peerPorts.map((port) => peers.get(port));
                if (!isInlineRtcSignalingNotice(message) || sockets.some((socket) => socket === undefined)) {
                    await input.notification.notify(channel, message);
                    return;
                }
                const frame = Buffer.from(JSON.stringify({ channel, payload: JSON.stringify(message) }) + '\n');
                for (const socket of sockets) {
                    if (socket !== undefined) {
                        write(socket, frame);
                    }
                }
            },
            listen: async (channel, onMessage, onSubscribed) => {
                listeners.set(channel, [...(listeners.get(channel) ?? []), onMessage]);
                await input.notification.listen(channel, onMessage, onSubscribed);
            }
        },
        stop: async () => {
            stopped = true;
            for (const socket of peers.values()) {
                socket?.end();
            }
            server.stop(true);
            await delivery;
        }
    };
}

function isInlineRtcSignalingNotice(message: object): boolean {
    const notice = message as { delivery?: unknown; message?: { route?: { topicId?: unknown; }; }; };
    return notice.delivery === 'inline' && notice.message?.route?.topicId === AppTopics.rtcSignaling;
}
