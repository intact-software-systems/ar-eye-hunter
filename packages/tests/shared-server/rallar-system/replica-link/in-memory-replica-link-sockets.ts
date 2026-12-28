import type {
    ReplicaLinkListenInput,
    ReplicaLinkSocket,
    ReplicaLinkSocketEvents,
    ReplicaLinkSocketPort,
    ReplicaLinkTransportIdentity
} from '@shared-server/rallar-system/replica-link/replica-link-socket-port.ts';

/** A WebSocket close code no end sent: the transport lost the connection. */
const ABNORMAL_CLOSE = 1006;

/** A raw end of a connection, for a test that speaks to a link service as a peer the service did not expect. */
export interface RawReplicaLinkEnd {
    readonly socket: ReplicaLinkSocket;
    readonly texts: string[];
    /** The close code the other end sent; undefined while the connection is open. */
    closeCode(): number | undefined;
}

export interface InMemoryReplicaLinkSockets {
    /** The socket port of the process that listens on, and dials from, `address`. */
    portAt(address: string): ReplicaLinkSocketPort;
    /** Delivers every frame and close on its way, and what those cause, until nothing is on its way. */
    settle(): Promise<void>;
    /** Delivers nothing to the process at `address` until `resume`; nothing is lost. */
    freeze(address: string): void;
    resume(address: string): void;
    /** The addresses dialed so far, as `from>to`. */
    readonly dials: string[];
    /** Opens a connection to the listener at `address` as a peer that speaks for itself. */
    dialRaw(address: string): RawReplicaLinkEnd;
    /** Listens at `address` as a peer that speaks for itself; the answer gains one end per accepted connection. */
    listenRaw(address: string): RawReplicaLinkEnd[];
    /** A dial to `address` neither opens nor fails from now on. */
    blackhole(address: string): void;
    /** What the process at `address` asked its listener for. */
    listenInputOf(address: string): ReplicaLinkListenInput | undefined;
}

interface Delivery {
    readonly to: string;
    readonly run: () => void;
}

interface Listener {
    readonly onSocket: (socket: ReplicaLinkSocket, identity: ReplicaLinkTransportIdentity) => ReplicaLinkSocketEvents;
}

/** Addresses of this network; anything else is malformed, and a dial to it throws as a runtime's would. */
const ADDRESS_PREFIX = 'link://';

/** Connections between test processes in one thread; a frame arrives in a later turn, in the order it was sent. */
export function createInMemoryReplicaLinkSockets(): InMemoryReplicaLinkSockets {
    const listeners = new Map<string, Listener>();
    const listenInputs = new Map<string, ReplicaLinkListenInput>();
    const blackholes = new Set<string>();
    const frozen = new Set<string>();
    const dials: string[] = [];
    let pending: Delivery[] = [];

    const connect = (
        from: string,
        to: string,
        dialerEvents: () => ReplicaLinkSocketEvents,
        onOpen: (identity: ReplicaLinkTransportIdentity) => void
    ): ReplicaLinkSocket => {
        if (!to.startsWith(ADDRESS_PREFIX)) {
            throw new SyntaxError(`Invalid address: ${to}`);
        }
        let open = true;
        let acceptorEvents: ReplicaLinkSocketEvents | undefined;
        const end = (other: string, otherEvents: () => ReplicaLinkSocketEvents | undefined): ReplicaLinkSocket => ({
            send: (text) => {
                if (!open) {
                    return;
                }
                pending.push({ to: other, run: () => open && otherEvents()?.onText(text) });
            },
            close: (code) => {
                if (!open) {
                    return;
                }
                open = false;
                pending.push({ to: other, run: () => otherEvents()?.onClose(code) });
            }
        });
        const dialerSocket = end(to, () => acceptorEvents);
        pending.push({
            to,
            run: () => {
                if (blackholes.has(to)) {
                    return;
                }
                const listener = listeners.get(to);
                if (listener === undefined) {
                    open = false;
                    pending.push({ to: from, run: () => dialerEvents().onClose(ABNORMAL_CLOSE) });
                    return;
                }
                acceptorEvents = listener.onSocket(end(from, dialerEvents), {
                    remoteAddress: from,
                    certificate: undefined
                });
                pending.push({ to: from, run: () => onOpen({ remoteAddress: undefined, certificate: `certificate of ${to}` }) });
            }
        });
        return dialerSocket;
    };

    const settle = async (): Promise<void> => {
        for (let idleTurns = 0; idleTurns < 5; idleTurns += 1) {
            const due = pending.filter((delivery) => !frozen.has(delivery.to));
            pending = pending.filter((delivery) => frozen.has(delivery.to));
            for (const delivery of due) {
                delivery.run();
                idleTurns = -1;
            }
            await Promise.resolve();
        }
    };

    return {
        portAt: (address) => ({
            listen: (input) => {
                listeners.set(address, { onSocket: input.onSocket });
                listenInputs.set(address, input);
                return Promise.resolve({
                    stop: () => {
                        listeners.delete(address);
                        return Promise.resolve();
                    }
                });
            },
            dial: (input) => {
                dials.push(`${address}>${input.address}`);
                return connect(address, input.address, () => input.events, input.onOpen);
            }
        }),
        settle,
        freeze: (address) => {
            frozen.add(address);
        },
        resume: (address) => {
            frozen.delete(address);
        },
        dials,
        dialRaw: (address) => {
            const raw = createRawEnd();
            raw.attach(connect(`${ADDRESS_PREFIX}raw`, address, () => raw.events, () => {}));
            return raw.end;
        },
        listenRaw: (address) => {
            const accepted: RawReplicaLinkEnd[] = [];
            listeners.set(address, {
                onSocket: (socket) => {
                    const raw = createRawEnd();
                    raw.attach(socket);
                    accepted.push(raw.end);
                    return raw.events;
                }
            });
            return accepted;
        },
        blackhole: (address) => {
            blackholes.add(address);
        },
        listenInputOf: (address) => listenInputs.get(address)
    };
}

function createRawEnd(): { end: RawReplicaLinkEnd; events: ReplicaLinkSocketEvents; attach(socket: ReplicaLinkSocket): void; } {
    const texts: string[] = [];
    let closeCode: number | undefined;
    let attached: ReplicaLinkSocket | undefined;
    return {
        end: {
            socket: {
                send: (text) => attached?.send(text),
                close: (code, reason) => attached?.close(code, reason)
            },
            texts,
            closeCode: () => closeCode
        },
        events: {
            onText: (text) => {
                texts.push(text);
            },
            onClose: (code) => {
                closeCode = code;
            }
        },
        attach: (socket) => {
            attached = socket;
        }
    };
}
