import { createSeededRandom } from '@shared/random/create-seeded-random.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';
import { createSocket, type Socket } from 'node:dgram';
import { once } from 'node:events';

import { NetworkImpairmentDatagramRelay } from '../../../../../packages/shared-test/network-impairment/network-impairment-datagram-relay.ts';
import { UNIMPAIRED_NETWORK } from '../../../../../packages/shared-test/network-impairment/network-impairment.ts';
import { RelayedPeerEndpoints } from '../../../../../packages/shared-test/network-impairment/relayed-peer-connections/relayed-peer-endpoints.ts';
import type { AlmSevereImpairmentChange } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/compute-alm-severe-impairment-timeline.ts';

/** A packet as a relay of this folder saw it: when it came, its size, and what became of it. */
export interface LinkPacket {
    readonly atMs: number;
    readonly fromPage: 0 | 1;
    readonly bytes: number;
    readonly fate: 'passed' | 'lost' | 'stalled';
    readonly delayMs: number;
}

/** What lies between the two pages of one run. */
export interface LinkNetwork {
    /** The description as the other page may use it: its candidates name the network's own ports. */
    toOtherPage(fromPage: 0 | 1, sdp: string): Promise<string>;
    apply(change: AlmSevereImpairmentChange): void;
    readonly packets: readonly LinkPacket[];
    close(): Promise<void>;
}

const PAGE_LABELS = ['p1', 'p2'] as const;

/** The relay of the lane and of the trial's rounds. It notes no single packet. */
export async function openLaneRelay(): Promise<LinkNetwork> {
    const relay = NetworkImpairmentDatagramRelay.createDefault(UNIMPAIRED_NETWORK).fold(
        (issues) => {
            throw new Error(issues.join('; '));
        },
        (created) => created
    );
    const endpoints = RelayedPeerEndpoints.createDefault(relay);
    return {
        toOtherPage: async (fromPage, sdp) => {
            for (const line of sdp.split('\r\n').filter((each) => each.startsWith('a=candidate:'))) {
                endpoints.registerLocalCandidate({ pageLabel: PAGE_LABELS[fromPage], candidate: line.slice(2) });
            }
            return await endpoints.toStandInSdp(sdp);
        },
        apply: (change) => {
            if (change.kind === 'stall') {
                relay.stall();
            }
            else {
                relay.setImpairment(change.impairment.datagram);
            }
        },
        packets: [],
        close: async () => await relay.close()
    };
}

/**
 * A second relay, written for this comparison and sharing no code with the lane's: each page has one socket that stands
 * for it. With `keepsOrder` a packet never leaves before an earlier one of its direction, as on a line with a queue.
 */
export async function openPlainRelay(keepsOrder: boolean): Promise<LinkNetwork> {
    const timers = createDefaultElapsedTimers();
    const packets: LinkPacket[] = [];
    const sockets = await Promise.all(PAGE_LABELS.map(bindSocket));
    const pagePorts: (number | undefined)[] = [undefined, undefined];
    const lastLeavesAtMs = [0, 0];
    let change: AlmSevereImpairmentChange | undefined;
    let isClosed = false;
    let draw = createSeededRandom(0);
    // A packet that reaches the socket standing for page `toPage` comes from the other one, and leaves from its socket.
    const carry = (toPage: 0 | 1, packet: Buffer): void => {
        const fromPage = toPage === 0 ? 1 : 0;
        const [lossDraw, delayDraw] = [draw(), draw()];
        const impairment = change === undefined || change.kind === 'stall'
            ? UNIMPAIRED_NETWORK
            : change.impairment.datagram;
        const nowMs = timers.nowMs();
        const isStalled = change?.kind === 'stall';
        const isLost = lossDraw < impairment.lossRatio;
        const ownDelayMs = impairment.latencyMs + delayDraw * impairment.jitterMs;
        const delayMs = keepsOrder ? Math.max(ownDelayMs, lastLeavesAtMs[fromPage]! - nowMs) : ownDelayMs;
        const pagePort = pagePorts[toPage];
        // A page answers before the other is told its port; ICE sends again.
        if (pagePort === undefined) {
            return;
        }
        const fate = isStalled ? 'stalled' : isLost ? 'lost' : 'passed';
        packets.push({ atMs: Date.now(), fromPage, bytes: packet.length, fate, delayMs });
        if (fate === 'passed') {
            lastLeavesAtMs[fromPage] = nowMs + delayMs;
            timers.schedule(() => {
                if (!isClosed) {
                    sockets[fromPage]!.send(packet, pagePort, '127.0.0.1');
                }
            }, delayMs);
        }
    };
    sockets.forEach((socket, page) => socket.on('message', (packet) => carry(page as 0 | 1, packet)));
    return {
        toOtherPage: async (fromPage, sdp) => {
            const port = /^a=candidate:\S+ 1 udp \d+ [\d.]+ (\d+) typ host/m.exec(sdp)?.[1];
            if (port === undefined) {
                throw new Error('The page gathered no UDP candidate');
            }
            pagePorts[fromPage] = Number(port);
            return sdp.replace(
                /^(a=candidate:\S+ 1 udp \d+ )[\d.]+ \d+( typ host)/gm,
                `$1127.0.0.1 ${sockets[fromPage]!.address().port}$2`
            );
        },
        apply: (next) => {
            change = next;
            if (next.kind !== 'stall') {
                draw = createSeededRandom(next.impairment.datagram.seed);
            }
        },
        packets,
        close: async () => {
            isClosed = true;
            sockets.forEach((socket) => socket.close());
        }
    };
}

async function bindSocket(): Promise<Socket> {
    const socket = createSocket('udp4');
    socket.bind(0, '127.0.0.1');
    await once(socket, 'listening');
    return socket;
}
