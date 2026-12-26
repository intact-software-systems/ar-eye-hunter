import { SimulatedEventTarget } from './simulated-event-target.ts';
import type { SimulatedNetwork, SimulatedStream } from './simulated-network.ts';
import type { SimulatedRealm } from './simulated-realm.ts';
import type { SimulatedServer, SimulatedServerSocket } from './simulated-server.ts';

const CONNECTING = 0;
const OPEN = 1;
const CLOSING = 2;
const CLOSED = 3;
/** What a browser states of a socket that ended without a closing handshake. */
const ABNORMAL_CLOSE_CODE = 1006;
/** What a browser sends for a tab that closes. */
const GOING_AWAY_CODE = 1001;
const FRAME_HEADER_BYTES = 8;
const CONTROL_BYTES = 200;

interface OpenConnection {
    readonly toServer: SimulatedStream;
    readonly toPage: SimulatedStream;
    serverSocket: SimulatedServerSocket | undefined;
}

export interface SimulatedPageSockets {
    readonly WebSocket: unknown;
    /** From now on the server hears of a closed socket only this much later. */
    delayClosing(delayMs: number): void;
    /** Ends every socket that the page left open, as a closing tab does. */
    closeAll(): void;
}

export function createSimulatedPageSockets(input: {
    readonly realm: SimulatedRealm;
    readonly network: SimulatedNetwork;
    readonly server: SimulatedServer;
}): SimulatedPageSockets {
    const { realm, network, server } = input;
    const open = new Set<SimulatedWebSocket>();
    let closingDelayMs = 0;
    /** On the room's clock, since the page may be gone by then. */
    const writeClosing = (stream: SimulatedStream, arrive: () => void): void => {
        if (closingDelayMs === 0) {
            stream.write(CONTROL_BYTES, arrive);
        }
        else {
            realm.clock.schedule(closingDelayMs, () => stream.write(CONTROL_BYTES, arrive));
        }
    };

    class SimulatedWebSocket extends SimulatedEventTarget {
        static readonly CONNECTING = CONNECTING;
        static readonly OPEN = OPEN;
        static readonly CLOSING = CLOSING;
        static readonly CLOSED = CLOSED;
        readonly CONNECTING = CONNECTING;
        readonly OPEN = OPEN;
        readonly CLOSING = CLOSING;
        readonly CLOSED = CLOSED;
        readonly url: string;
        readonly protocol = '';
        binaryType = 'blob';
        readyState = CONNECTING;
        private readonly connection: OpenConnection;

        constructor(url: string | URL) {
            super();
            this.url = String(url);
            this.connection = {
                toServer: network.openStream(`${realm.name}>server`),
                toPage: network.openStream(`server>${realm.name}`),
                serverSocket: undefined
            };
            open.add(this);
            this.connection.toServer.write(CONTROL_BYTES, () => this.connect());
        }

        get bufferedAmount(): number {
            return 0;
        }

        send(text: string): void {
            if (this.readyState === CONNECTING) {
                throw new DOMException('Still in CONNECTING state.', 'InvalidStateError');
            }
            if (this.readyState === OPEN) {
                this.connection.toServer.write(
                    Buffer.byteLength(text) + FRAME_HEADER_BYTES,
                    () => this.connection.serverSocket?.receive(text)
                );
            }
        }

        close(code = 1005, reason = ''): void {
            if (this.readyState >= CLOSING) {
                return;
            }
            this.readyState = CLOSING;
            writeClosing(this.connection.toServer, () => {
                this.connection.serverSocket?.receiveClose(code, reason);
                this.connection.toPage.write(CONTROL_BYTES, () => this.end(code, reason));
            });
        }

        /** The tab is gone: its socket says goodbye, and nobody hears the answer. */
        abandon(): void {
            if (this.readyState >= CLOSING) {
                return;
            }
            this.readyState = CLOSED;
            writeClosing(this.connection.toServer, () => {
                this.connection.serverSocket?.receiveClose(GOING_AWAY_CODE, '');
            });
        }

        private connect(): void {
            void server.upgrade(this.url, {
                send: (text) => {
                    this.connection.toPage.write(Buffer.byteLength(text) + FRAME_HEADER_BYTES, () => {
                        if (this.readyState === OPEN && !realm.getIsClosed()) {
                            this.tell(new MessageEvent('message', { data: text }));
                        }
                    });
                },
                close: (code, reason) => this.connection.toPage.write(CONTROL_BYTES, () => this.end(code, reason)),
                getHeldBytes: () => this.connection.toPage.getHeldBytes()
            }, (serverSocket) => {
                this.connection.serverSocket = serverSocket;
                this.connection.toPage.write(CONTROL_BYTES, () => {
                    if (this.readyState === CONNECTING && !realm.getIsClosed()) {
                        this.readyState = OPEN;
                        this.tell(new Event('open'));
                    }
                });
            }).then((upgraded) => {
                if (!upgraded) {
                    this.connection.toPage.write(CONTROL_BYTES, () => {
                        this.tell(new Event('error'));
                        this.end(ABNORMAL_CLOSE_CODE, '');
                    });
                }
            });
        }

        private end(code: number, reason: string): void {
            if (this.readyState === CLOSED) {
                return;
            }
            this.readyState = CLOSED;
            open.delete(this);
            network.closeStream(this.connection.toServer);
            network.closeStream(this.connection.toPage);
            if (!realm.getIsClosed()) {
                this.tell(new CloseEvent('close', { code, reason, wasClean: code !== ABNORMAL_CLOSE_CODE }));
            }
        }
    }
    return {
        WebSocket: SimulatedWebSocket,
        delayClosing: (delayMs) => {
            closingDelayMs = delayMs;
        },
        closeAll: () => open.forEach((socket) => socket.abandon())
    };
}
