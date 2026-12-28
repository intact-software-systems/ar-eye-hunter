import { once } from 'node:events';
import { createConnection, createServer, type Server, type Socket } from 'node:net';
import { Transform } from 'node:stream';

/** How far above a process's link port the relay's port for it is looked for. */
const RELAY_PORT_OFFSET = 200;
const RELAY_PORT_ATTEMPTS = 100;

/** The link address of a process, and the one the relay takes its connections at. Both have the same length. */
interface RelayedLinkAddress {
    readonly address: string;
    readonly relayed: string;
}

/**
 * A TCP relay for every replica link of one API process, so the proof can break those links while the other processes
 * keep theirs. A link is opened by either end, so both need the relay: the process advertises the relay's address, which
 * the others dial, and it reads the relay's addresses for theirs. It reads them from the database, through the proof's
 * database relay, which passes the rows on with those addresses in the place of the real ones.
 */
export class ProofLinkRelay {
    readonly #servers: readonly Server[];
    readonly #addresses: readonly RelayedLinkAddress[];
    readonly #connections = new Set<Socket>();
    #isCut = false;

    private constructor(servers: readonly Server[], addresses: readonly RelayedLinkAddress[]) {
        this.#servers = servers;
        this.#addresses = addresses;
        servers.forEach((server, index) =>
            server.on('connection', (dialer) => this.#relay(dialer, Number(new URL(addresses[index]!.address).port)))
        );
    }

    /** One relay for the link address of each process. */
    static async open(addresses: readonly string[]): Promise<ProofLinkRelay> {
        const servers: Server[] = [];
        const relayed: RelayedLinkAddress[] = [];
        for (const address of addresses) {
            const { server, port } = await listenAbove(Number(new URL(address).port) + RELAY_PORT_OFFSET);
            servers.push(server);
            relayed.push({ address, relayed: address.replace(/:\d+$/u, `:${port}`) });
        }
        return new ProofLinkRelay(servers, relayed);
    }

    toRelayedAddress(address: string): string {
        const found = this.#addresses.find((candidate) => candidate.address === address);
        if (found === undefined) {
            throw new Error(`The proof link relay has no address for ${address}.`);
        }
        return found.relayed;
    }

    /** Passes on what the database sends, with the relay's address wherever it names a process's. */
    createAddressRewrite(): Transform {
        let held = '';
        return new Transform({
            transform: (chunk: Buffer, _encoding, passOn) => {
                const text = held + chunk.toString('latin1');
                const rewritten = this.#addresses.reduce(
                    (rest, { address, relayed }) => rest.replaceAll(address, relayed),
                    text
                );
                // An address the chunk ends inside of. A message never ends with one, so its rest is on its way.
                held = this.#addresses.map(({ address }) => findStartedAtEnd(rewritten, address))
                    .reduce((longest, started) => (started.length > longest.length ? started : longest), '');
                passOn(null, Buffer.from(rewritten.slice(0, rewritten.length - held.length), 'latin1'));
            }
        });
    }

    /** How many links run through the relay now. */
    countLinks(): number {
        return this.#connections.size / 2;
    }

    /** Ends every link of the process and lets none come up until they are restored. */
    cut(): void {
        this.#isCut = true;
        for (const connection of this.#connections) {
            connection.destroy();
        }
    }

    restore(): void {
        this.#isCut = false;
    }

    async close(): Promise<void> {
        this.cut();
        await Promise.all(
            this.#servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve())))
        );
    }

    #relay(dialer: Socket, port: number): void {
        if (this.#isCut) {
            dialer.destroy();
            return;
        }
        const acceptor = createConnection({ host: '127.0.0.1', port });
        for (const [end, other] of [[dialer, acceptor], [acceptor, dialer]] as const) {
            this.#connections.add(end);
            end.on('error', () => other.destroy());
            end.on('close', () => {
                this.#connections.delete(end);
                other.destroy();
            });
            end.pipe(other);
        }
    }
}

/** The longest part of the text's end that the address begins with, short of the whole address. */
function findStartedAtEnd(text: string, address: string): string {
    for (let length = Math.min(address.length - 1, text.length); length > 0; length -= 1) {
        if (address.startsWith(text.slice(-length))) {
            return address.slice(0, length);
        }
    }
    return '';
}

/** The first free port from this one on that has as many digits: the database's rows keep their length. */
async function listenAbove(firstPort: number): Promise<{ readonly server: Server; readonly port: number; }> {
    for (let port = firstPort; port < firstPort + RELAY_PORT_ATTEMPTS; port += 1) {
        if (String(port).length !== String(firstPort - RELAY_PORT_OFFSET).length) {
            break;
        }
        const server = createServer();
        server.listen(port, '127.0.0.1');
        const isListening = await once(server, 'listening').then(() => true, () => false);
        if (isListening) {
            return { server, port };
        }
    }
    throw new Error(`The proof link relay found no free port from ${firstPort}.`);
}
