import { createSocket, type Socket } from 'node:dgram';
import { connect, createServer, type Server, type Socket as TcpSocket } from 'node:net';

/**
 * One player's network link: everything of that player, its connections to the server and its peer links alike, passes
 * its uplink and downlink. A packet from player A to player B passes A's uplink and then B's downlink; one to the server
 * passes A's uplink alone. The server has no delay of its own.
 */
export interface PlayerLink {
    readonly upMs: number;
    readonly downMs: number;
    /** Of the uplink; absent, it has no cap. */
    readonly upBytesPerSecond?: number;
}

/** A UDP packet that would wait longer than this behind the cap is dropped; a TCP source is paused instead. */
const QUEUE_LIMIT_MS = 1000;
const LOOPBACK = '127.0.0.1';

/** The links of all players. They can be replaced while the relays run; what is under way keeps its release time. */
export class PlayerLinks {
    readonly #links: PlayerLink[];
    readonly #upFreeAtMs: number[];
    #stalledUntilMs = 0;
    readonly upBytes: number[];
    readonly dropped: number[];

    constructor(links: readonly PlayerLink[]) {
        this.#links = [...links];
        this.#upFreeAtMs = links.map(() => 0);
        this.upBytes = links.map(() => 0);
        this.dropped = links.map(() => 0);
    }

    setLinks(links: readonly PlayerLink[]): void {
        links.forEach((link, player) => {
            this.#links[player] = link;
            this.#upFreeAtMs[player] = 0;
        });
    }

    /** Nothing leaves any uplink for this long; what waits then leaves at once. */
    stall(ms: number): void {
        this.#stalledUntilMs = performance.now() + ms;
    }

    getQueueMs(player: number): number {
        return Math.max(0, this.#upFreeAtMs[player] - performance.now());
    }

    /** When a packet leaves the player's uplink, its delay included; undefined for a packet the queue drops. */
    passUp(player: number, bytes: number, kind: 'tcp' | 'udp'): number | undefined {
        const { upMs, upBytesPerSecond } = this.#links[player];
        const nowMs = performance.now();
        if (upBytesPerSecond === undefined) {
            this.upBytes[player] += bytes;
            return Math.max(nowMs, this.#stalledUntilMs) + upMs;
        }
        const startsAtMs = Math.max(nowMs, this.#upFreeAtMs[player]);
        if (kind === 'udp' && startsAtMs - nowMs > QUEUE_LIMIT_MS) {
            this.dropped[player] += 1;
            return undefined;
        }
        this.upBytes[player] += bytes;
        this.#upFreeAtMs[player] = startsAtMs + bytes * 1000 / upBytesPerSecond;
        return this.#upFreeAtMs[player] + upMs;
    }

    getDownMs(player: number): number {
        return this.#links[player].downMs;
    }
}

function runAt(atMs: number, run: () => void): void {
    // Rounded up: a timer that fires a fraction early would find nothing due yet.
    setTimeout(run, Math.max(0, Math.ceil(atMs - performance.now())));
}

/** A TCP relay for one player, in front of the API. */
export async function openPlayerTcpRelay(
    links: PlayerLinks,
    player: number,
    apiPort: number
): Promise<Readonly<{ port: number; server: Server; }>> {
    const server = createServer((page) => {
        const api = connect({ host: LOOPBACK, port: apiPort, noDelay: true });
        page.setNoDelay(true);
        passStream(page, api, (bytes) => {
            if (links.getQueueMs(player) > QUEUE_LIMIT_MS) {
                page.pause();
                setTimeout(() => page.resume(), links.getQueueMs(player) - QUEUE_LIMIT_MS + 1);
            }
            return links.passUp(player, bytes, 'tcp')!;
        });
        passStream(api, page, () => performance.now() + links.getDownMs(player));
    });
    await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') {
        throw new Error('The relay has no port.');
    }
    return { port: address.port, server };
}

/** Bytes keep their order: a chunk never leaves before the one ahead of it. */
function passStream(from: TcpSocket, to: TcpSocket, toReleaseAtMs: (bytes: number) => number): void {
    const held: { chunk: Buffer | undefined; atMs: number; }[] = [];
    let lastAtMs = 0;
    const releaseDue = (): void => {
        const nowMs = performance.now();
        while (held.length > 0 && held[0].atMs <= nowMs + 1) {
            const { chunk } = held.shift()!;
            if (chunk === undefined) {
                to.end();
            }
            else if (!to.destroyed) {
                to.write(chunk);
            }
        }
    };
    const hold = (chunk: Buffer | undefined, atMs: number): void => {
        lastAtMs = Math.max(lastAtMs, atMs);
        held.push({ chunk, atMs: lastAtMs });
        runAt(lastAtMs, releaseDue);
    };
    from.on('data', (chunk) => hold(chunk, toReleaseAtMs(chunk.length)));
    from.on('end', () => hold(undefined, performance.now()));
    from.on('error', () => to.destroy());
    to.on('error', () => from.destroy());
}

interface PeerPort {
    readonly player: number;
    readonly realPort: number;
    readonly realHost: string;
    readonly standIn: Socket;
    readonly standInPort: Promise<number>;
}

/**
 * A UDP relay for the peer connections of all players. Each page hears of the stand-in port of another page's
 * candidate and never of the real one, so every packet between two pages passes here.
 */
export class PlayerPeerRelay {
    readonly #links: PlayerLinks;
    readonly #portByRealPort = new Map<number, PeerPort>();
    readonly #heldByPath = new Map<string, { packet: Buffer; atMs: number; }[]>();
    #closed = false;
    packets = 0;

    constructor(links: PlayerLinks) {
        this.#links = links;
    }

    /** What the page's replaced `RTCPeerConnection` asks (`installRelayedPeerConnections`). */
    async answer(
        player: number,
        request: Readonly<{ kind: string; candidate?: string; sdp?: string; }>
    ): Promise<string | null> {
        if (request.kind === 'local-candidate') {
            this.#register(player, request.candidate!);
            return null;
        }
        if (request.kind === 'remote-candidate') {
            return await this.#toStandInCandidate(request.candidate!) ?? null;
        }
        const lines = await Promise.all(
            request.sdp!.split('\r\n').map(async (line) =>
                line.startsWith('a=candidate:') ? toSdpLine(await this.#toStandInCandidate(line.slice(2))) : line
            )
        );
        return lines.filter((line) => line !== undefined).join('\r\n');
    }

    close(): void {
        this.#closed = true;
        this.#portByRealPort.forEach(({ standIn }) => standIn.close());
    }

    #register(player: number, candidate: string): void {
        const parts = candidate.split(' ');
        const [realHost, realPort] = [parts[4], Number(parts[5])];
        if (parts[2].toLowerCase() !== 'udp' || !/^\d+\./.test(realHost) || this.#portByRealPort.has(realPort)) {
            return;
        }
        const standIn = createSocket('udp4');
        const standInPort = new Promise<number>((resolve) => {
            standIn.bind(0, LOOPBACK, () => resolve(standIn.address().port));
        });
        const port: PeerPort = { player, realPort, realHost, standIn, standInPort };
        standIn.on('error', () => {});
        standIn.on('message', (packet, sender) => this.#pass(packet, sender.port, port, 0));
        this.#portByRealPort.set(realPort, port);
    }

    #pass(packet: Buffer, fromPort: number, to: PeerPort, tries: number): void {
        const from = this.#portByRealPort.get(fromPort);
        if (from === undefined) {
            // The page's own registration is on its way.
            if (tries < 50) {
                setTimeout(() => this.#pass(packet, fromPort, to, tries + 1), 10);
            }
            return;
        }
        this.packets += 1;
        const leavesAtMs = this.#links.passUp(from.player, packet.length, 'udp');
        if (leavesAtMs === undefined) {
            return;
        }
        this.#release(from, to, packet, leavesAtMs + this.#links.getDownMs(to.player));
    }

    /** In the order the packets came: SCTP takes a packet that overtook another for a loss and slows down. */
    #release(from: PeerPort, to: PeerPort, packet: Buffer, atMs: number): void {
        const path = `${from.realPort}>${to.realPort}`;
        const held = this.#heldByPath.get(path) ?? [];
        this.#heldByPath.set(path, held);
        held.push({ packet, atMs: Math.max(atMs, held.at(-1)?.atMs ?? 0) });
        runAt(held.at(-1)!.atMs, () => {
            const nowMs = performance.now();
            while (!this.#closed && held.length > 0 && held[0].atMs <= nowMs + 1) {
                from.standIn.send(held.shift()!.packet, to.realPort, to.realHost, () => {});
            }
        });
    }

    async #toStandInCandidate(candidate: string): Promise<string | undefined> {
        const parts = candidate.split(' ');
        for (let tries = 0; tries < 50 && !this.#portByRealPort.has(Number(parts[5])); tries += 1) {
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
        const port = this.#portByRealPort.get(Number(parts[5]));
        if (port === undefined || port.realHost !== parts[4]) {
            return undefined;
        }
        parts[4] = LOOPBACK;
        parts[5] = String(await port.standInPort);
        return parts.join(' ');
    }
}

function toSdpLine(candidate: string | undefined): string | undefined {
    return candidate === undefined ? undefined : `a=${candidate}`;
}
