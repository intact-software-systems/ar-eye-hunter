import { KeyObject } from 'node:crypto';
import { openSync, writeSync } from 'node:fs';

import type { EdgeTrialPage } from '../edge-trial-contract.ts';
import type { SimulatedDataChannel, SimulatedPeerConnection } from './simulated-peer-connection.ts';
import type { SimulatedGlobals } from './simulated-realm.ts';
import { toCallPath } from './to-call-path.ts';

/** The calls by which the bench drives a page while the room runs. */
export type RecordedCallName = 'enter' | 'startSending' | 'stopSending';

/** A channel by the other end's connection, by who made it, and by its label. */
export interface RecordedChannel {
    readonly link: string | undefined;
    readonly label: string;
    readonly by: 'page' | 'peer';
}

interface RecordedSocketText {
    readonly socket: number;
    readonly text: string;
}

interface RecordedChannelText extends RecordedChannel {
    readonly text: string;
}

/** One thing that a page got from outside, sent or made up. */
export type RecordedEvent =
    | { readonly kind: 'opened'; readonly epochMs: number; }
    | { readonly kind: 'call'; readonly name: RecordedCallName; readonly input: readonly object[]; }
    | { readonly kind: 'id'; readonly path: string; readonly id: string; }
    | {
        readonly kind: 'key';
        readonly algorithm: EcKeyAlgorithm;
        readonly privateKey: JsonWebKey;
        readonly publicKey: JsonWebKey;
    }
    | {
        readonly kind: 'request';
        readonly request: number;
        readonly method: string;
        readonly path: string;
        readonly body: BodyInit | null | undefined;
    }
    | {
        readonly kind: 'answer';
        readonly request: number;
        readonly status: number;
        readonly headers: readonly (readonly [string, string])[];
        readonly body: string;
    }
    | { readonly kind: 'socket-made'; readonly socket: number; readonly url: string; }
    | { readonly kind: 'socket-open'; readonly socket: number; }
    | { readonly kind: 'socket-end'; readonly socket: number; }
    | { readonly kind: 'socket-in'; } & RecordedSocketText
    | { readonly kind: 'socket-out'; } & RecordedSocketText
    | { readonly kind: 'rtc-open'; } & RecordedChannel
    | { readonly kind: 'rtc-in'; } & RecordedChannelText
    | { readonly kind: 'rtc-out'; } & RecordedChannelText
    | { readonly kind: 'rtc-ended-by-peer'; readonly link: string | undefined; }
    | { readonly kind: 'rtc-closed-by-page'; readonly link: string | undefined; };

/** One line of a recording, with the room's time. */
export type RecordedNote = RecordedEvent & { readonly atMs: number; };

/** Writes all that one page of the bench gets from outside, and what it sends. It changes neither. */
export class PageRecorder {
    private readonly file: number;
    private readonly nowMs: () => number;

    constructor(path: string, nowMs: () => number) {
        this.file = openSync(path, 'w');
        this.nowMs = nowMs;
        this.note({ kind: 'opened', epochMs: nowMs() });
    }

    /** Puts the recorder between the page and its globals: call it before the page's program runs. */
    observeGlobals(globals: SimulatedGlobals): void {
        this.observeRequests(globals);
        this.observeSockets(globals);
        this.observeChannels(globals.RTCDataChannel as typeof SimulatedDataChannel, this.observeMadeChannels(globals));
        this.observeEndings(globals);
        this.observeRandomIds(globals.crypto as Crypto);
        this.observeKeys((globals.crypto as Crypto).subtle);
    }

    observePage(page: EdgeTrialPage): EdgeTrialPage {
        // The answered function has no name of its own, which would show in the paths of the ids.
        const observe =
            <Input extends object[], Result>(name: RecordedCallName, call: (...input: Input) => Result) =>
            (...input: Input): Result => {
                this.note({ kind: 'call', name, input });
                return call(...input);
            };
        return {
            ...page,
            enter: observe('enter', page.enter),
            startSending: observe('startSending', page.startSending),
            stopSending: observe('stopSending', page.stopSending)
        };
    }

    private note({ kind, ...values }: RecordedEvent): void {
        writeSync(this.file, `${JSON.stringify({ kind, atMs: this.nowMs(), ...values })}\n`);
    }

    private observeRequests(globals: SimulatedGlobals): void {
        const fetch = globals.fetch as typeof globalThis.fetch;
        let count = 0;
        globals.fetch = async (resource: RequestInfo, init?: RequestInit) => {
            const request = count += 1;
            const { pathname, search } = new URL(new Request(resource, init).url);
            const method = init?.method ?? 'GET';
            this.note({ kind: 'request', request, method, path: pathname + search, body: init?.body });
            const answer = await fetch(resource, init);
            const body = await answer.clone().text();
            this.note({ kind: 'answer', request, status: answer.status, headers: [...answer.headers], body });
            return answer;
        };
    }

    private observeSockets(globals: SimulatedGlobals): void {
        const note = this.note.bind(this);
        let count = 0;
        globals.WebSocket = class extends (globals.WebSocket as typeof WebSocket) {
            private readonly socket = count += 1;

            constructor(url: string) {
                super(url);
                const { socket } = this;
                note({ kind: 'socket-made', socket, url });
                this.addEventListener('open', () => note({ kind: 'socket-open', socket }));
                this.addEventListener('close', () => note({ kind: 'socket-end', socket }));
                this.addEventListener('message', ({ data }) => note({ kind: 'socket-in', socket, text: data }));
            }

            override send(text: string): void {
                note({ kind: 'socket-out', socket: this.socket, text });
                super.send(text);
            }
        };
    }

    /** Answers the channels that the page makes itself, as it makes them. */
    private observeMadeChannels(globals: SimulatedGlobals): WeakSet<SimulatedDataChannel> {
        const { prototype } = globals.RTCPeerConnection as typeof SimulatedPeerConnection;
        const { createDataChannel } = prototype;
        const made = new WeakSet<SimulatedDataChannel>();
        prototype.createDataChannel = function (label) {
            const channel = Reflect.apply(createDataChannel, this, [label]);
            made.add(channel);
            return channel;
        };
        return made;
    }

    private observeChannels(
        { prototype }: typeof SimulatedDataChannel,
        madeByPage: WeakSet<SimulatedDataChannel>
    ): void {
        const note = this.note.bind(this);
        const { send, accept, open } = prototype;
        const toChannel = (channel: SimulatedDataChannel): RecordedChannel => ({
            link: channel.connection.peer?.id,
            label: channel.label,
            by: madeByPage.has(channel) ? 'page' : 'peer'
        });
        prototype.send = function (text) {
            note({ kind: 'rtc-out', ...toChannel(this), text });
            Reflect.apply(send, this, [text]);
        };
        prototype.accept = function (text) {
            if (this.readyState === 'open') {
                note({ kind: 'rtc-in', ...toChannel(this), text });
            }
            Reflect.apply(accept, this, [text]);
        };
        prototype.open = function (outgoing) {
            note({ kind: 'rtc-open', ...toChannel(this) });
            Reflect.apply(open, this, [outgoing]);
        };
    }

    private observeEndings(globals: SimulatedGlobals): void {
        const note = this.note.bind(this);
        const { prototype } = globals.RTCPeerConnection as typeof SimulatedPeerConnection;
        const { endByPeer, close } = prototype;
        prototype.endByPeer = function () {
            note({ kind: 'rtc-ended-by-peer', link: this.peer?.id });
            Reflect.apply(endByPeer, this, []);
        };
        prototype.close = function () {
            note({ kind: 'rtc-closed-by-page', link: this.peer?.id });
            Reflect.apply(close, this, []);
        };
    }

    private observeRandomIds(crypto: Crypto): void {
        const { randomUUID } = crypto;
        crypto.randomUUID = () => {
            const id = randomUUID();
            this.note({ kind: 'id', path: toCallPath(new Error().stack!), id });
            return id;
        };
    }

    private observeKeys(subtle: SubtleCrypto): void {
        const { generateKey } = subtle as { generateKey: (...input: GenerateKeyInput) => Promise<CryptoKeyPair>; };
        const toJwk = (key: CryptoKey) => KeyObject.from(key).export({ format: 'jwk' });
        Reflect.set(subtle, 'generateKey', async (...input: GenerateKeyInput) => {
            const pair = await Reflect.apply(generateKey, subtle, input);
            const [algorithm] = input;
            this.note({ kind: 'key', algorithm, privateKey: toJwk(pair.privateKey), publicKey: toJwk(pair.publicKey) });
            return pair;
        });
    }
}

type GenerateKeyInput = [algorithm: EcKeyAlgorithm, extractable: boolean, usages: KeyUsage[]];
