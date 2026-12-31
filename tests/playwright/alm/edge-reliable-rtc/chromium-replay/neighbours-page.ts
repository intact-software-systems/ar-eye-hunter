import type { NeighbourFrame, NeighbourNotes } from './page-replay.ts';
import {
    NEIGHBOURS_GLOBAL,
    type NeighbourFrameToSend,
    type NeighbourLink,
    type NeighboursControl
} from './replay-pages-contract.ts';
import { toMessageKey } from './to-message-key.ts';

/** How often the frames of a link are looked through, and how far ahead. */
const PLAN_EVERY_MS = 200;
const PLAN_AHEAD_MS = 500;

/**
 * The second page: all neighbours of the measured page. Sends the recorded frames as they are, and notes what arrives.
 */
const notes: NeighbourNotes = {
    sent: 0,
    sentBytes: 0,
    lateMs: [],
    unsent: 0,
    held: 0,
    neverFreed: 0,
    opened: [],
    copies: []
};
const got: NeighbourFrame[] = [];
let startedAtMs = 0;
const nowMs = (): number => performance.timeOrigin + performance.now() - startedAtMs;

interface Channel {
    channel: RTCDataChannel | undefined;
    /** Frames whose time came before the channel opened. */
    readonly waiting: NeighbourFrameToSend[];
}

/** One neighbour's end of its link to the measured page. */
class Neighbour {
    private readonly link: NeighbourLink;
    private readonly certificate: RTCCertificate;
    /** Undefined until the measured page wants the link, which it may never. */
    private connection: RTCPeerConnection | undefined;
    private readonly channels = new Map<string, Channel>();
    /** When each message of the measured page came first. */
    private readonly arrivedAtMs = new Map<string, number>();
    /** Answers to a copy that has not come. */
    private readonly held = new Map<string, NeighbourFrameToSend[]>();
    private lastAnswerAtMs = 0;
    private planned = 0;

    constructor(link: NeighbourLink, certificate: RTCCertificate) {
        this.link = link;
        this.certificate = certificate;
    }

    async offer(): Promise<RTCSessionDescriptionInit> {
        const connection = this.connect();
        await connection.setLocalDescription(await connection.createOffer());
        return await readReachableDescription(connection);
    }

    async answer(sdp: string): Promise<RTCSessionDescriptionInit> {
        const connection = this.connect();
        await connection.setRemoteDescription({ type: 'offer', sdp });
        await connection.setLocalDescription();
        return await readReachableDescription(connection);
    }

    async acceptAnswer(sdp: string): Promise<void> {
        await this.connect().setRemoteDescription({ type: 'answer', sdp });
    }

    start(): void {
        this.planNext();
        const { endsAtMs } = this.link;
        if (endsAtMs !== undefined) {
            setTimeout(() => this.connection?.close(), endsAtMs - nowMs());
        }
    }

    readUnfreedCount(): number {
        return [...this.held.values()].flat().length;
    }

    private connect(): RTCPeerConnection {
        if (this.connection !== undefined) {
            return this.connection;
        }
        const connection = new RTCPeerConnection({ certificates: [this.certificate] });
        this.connection = connection;
        this.link.madeByPeer.forEach((label) => this.watch(connection.createDataChannel(label), 'peer'));
        connection.addEventListener('datachannel', ({ channel }) => {
            this.watch(channel, 'page');
            if (channel.readyState === 'open') {
                channel.dispatchEvent(new Event('open'));
            }
        });
        return connection;
    }

    private watch(channel: RTCDataChannel, by: 'page' | 'peer'): void {
        const name = `${by}/${channel.label}`;
        const known = this.getChannel(name);
        known.channel = channel;
        channel.binaryType = 'arraybuffer';
        channel.addEventListener('open', () => {
            notes.opened.push([this.link.id, name, nowMs()]);
            known.waiting.splice(0).forEach((frame) => transmit(channel, frame));
        });
        channel.addEventListener('message', ({ data }) => this.acceptText(name, data as string | ArrayBuffer));
    }

    private getChannel(name: string): Channel {
        const known = this.channels.get(name) ?? { channel: undefined, waiting: [] };
        this.channels.set(name, known);
        return known;
    }

    private planNext(): void {
        const { frames } = this.link;
        while (this.planned < frames.length && frames[this.planned]!.atMs < nowMs() + PLAN_AHEAD_MS) {
            this.plan(frames[this.planned]!);
            this.planned += 1;
        }
        if (this.planned < frames.length) {
            setTimeout(() => this.planNext(), PLAN_EVERY_MS);
        }
    }

    private plan(frame: NeighbourFrameToSend): void {
        const { answers } = frame;
        const copyAtMs = this.arrivedAtMs.get(answers?.messageKey ?? '');
        if (answers === undefined) {
            this.sendAt(frame, frame.atMs);
        }
        else if (copyAtMs !== undefined) {
            this.sendAnswer(frame, copyAtMs + answers.afterMs);
        }
        else {
            notes.held += 1;
            this.held.set(answers.messageKey, [...this.held.get(answers.messageKey) ?? [], frame]);
        }
    }

    /** As long after the page's copy as on the bench, never before its time there, and in the order of the others. */
    private sendAnswer(frame: NeighbourFrameToSend, earliestAtMs: number): void {
        this.lastAnswerAtMs = Math.max(frame.atMs, earliestAtMs, this.lastAnswerAtMs);
        this.sendAt(frame, this.lastAnswerAtMs);
    }

    private sendAt(frame: NeighbourFrameToSend, atMs: number): void {
        const send = (): void => {
            const { channel, waiting } = this.getChannel(frame.channel);
            notes.lateMs.push(nowMs() - frame.atMs);
            if (channel?.readyState === 'open' && waiting.length === 0) {
                transmit(channel, frame);
            }
            else {
                waiting.push(frame);
            }
        };
        const delayMs = atMs - nowMs();
        if (delayMs <= 0) {
            send();
        }
        else {
            setTimeout(send, delayMs);
        }
    }

    private acceptText(channel: string, data: string | ArrayBuffer): void {
        const atMs = nowMs();
        const text = typeof data === 'string' ? data : '(binary)';
        got.push({ link: this.link.id, channel, atMs, text });
        const messageKey = toMessageKey(text);
        if (messageKey === undefined || this.arrivedAtMs.has(messageKey)) {
            return;
        }
        this.arrivedAtMs.set(messageKey, atMs);
        const held = this.held.get(messageKey) ?? [];
        this.held.delete(messageKey);
        held.forEach((frame) => this.sendAnswer(frame, atMs + frame.answers!.afterMs));
    }
}

/** With the first way to reach it, which is all that one machine needs; the end of the search comes seconds later. */
async function readReachableDescription(connection: RTCPeerConnection): Promise<RTCSessionDescriptionInit> {
    while (!connection.localDescription!.sdp.includes('a=candidate:')) {
        await new Promise((resolve) => connection.addEventListener('icecandidate', resolve, { once: true }));
    }
    return connection.localDescription!.toJSON();
}

function transmit(channel: RTCDataChannel, { text }: NeighbourFrameToSend): void {
    if (channel.readyState !== 'open') {
        notes.unsent += 1;
        return;
    }
    channel.send(text);
    notes.sent += 1;
    notes.sentBytes += text.length;
    const messageKey = toMessageKey(text);
    if (messageKey !== undefined) {
        notes.copies.push([messageKey, nowMs()]);
    }
}

const neighbours = new Map<string, Neighbour>();

function getNeighbour(link: string): Neighbour {
    const neighbour = neighbours.get(link);
    if (neighbour === undefined) {
        throw new Error(`no recorded link ${link}`);
    }
    return neighbour;
}

const control: NeighboursControl = {
    load: async (links) => {
        // Made before it is needed: an answer that overtakes the making of its certificate fails.
        const certificate = await RTCPeerConnection.generateCertificate(
            { name: 'ECDSA', namedCurve: 'P-256' } as EcKeyAlgorithm
        );
        links.forEach((link) => neighbours.set(link.id, new Neighbour(link, certificate)));
    },
    offer: async ({ link }) => await getNeighbour(link).offer(),
    answer: async ({ link, sdp }) => await getNeighbour(link).answer(sdp),
    acceptAnswer: async ({ link, sdp }) => {
        await getNeighbour(link).acceptAnswer(sdp);
        return undefined;
    },
    start: (atMs) => {
        startedAtMs = atMs;
        neighbours.forEach((neighbour) => neighbour.start());
    },
    readOpenedLinks: () => notes.opened.map(([link]) => link),
    read: () => {
        notes.neverFreed = [...neighbours.values()].reduce((sum, neighbour) => sum + neighbour.readUnfreedCount(), 0);
        return { notes, got };
    }
};

Reflect.set(globalThis, NEIGHBOURS_GLOBAL, control);
