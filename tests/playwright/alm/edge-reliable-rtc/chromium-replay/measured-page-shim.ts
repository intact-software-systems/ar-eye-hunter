import { EDGE_TRIAL_GLOBAL, type EdgeTrialPage } from '../edge-trial-contract.ts';
import { createSimulatedDate, createSimulatedTemporal } from '../room-bench/simulated-time.ts';
import { toCallPath, toPathWithinPage } from '../room-bench/to-call-path.ts';
import type { MeasuredPageCounts } from './page-replay.ts';
import {
    HANDSHAKE_PATH,
    MEASURED_PAGE_GIVEN_GLOBAL,
    MEASURED_PAGE_GLOBAL,
    type HandshakeInput,
    type HandshakeStep,
    type MeasuredPageControl,
    type MeasuredPageGiven
} from './replay-pages-contract.ts';

/**
 * Runs in the measured page before its own code. Puts the recorded clock, ids and key in place, and lets its real
 * peer connections shake hands with the neighbours' page in place of the recorded neighbours.
 */
const CONNECTION_ID = /a=simulated-connection:(\S+)/;
/** The product's `highWatermarkBytes`: a channel that holds as much gets no more. */
const UNSENT_LIMIT_BYTES = 64 * 1_024;

/** The room's clock: it stands at the page's opening until `start`. */
class RecordedClock {
    private readonly epochMs: number;
    private startedAtMs: number | undefined;

    constructor(epochMs: number) {
        this.epochMs = epochMs;
    }

    start(delayMs: number): void {
        this.startedAtMs = performance.now() + delayMs;
    }

    nowMs(): number {
        return this.epochMs + (this.startedAtMs === undefined ? 0 : performance.now() - this.startedAtMs);
    }
}

// The page is empty before it is opened, and the script runs there too.
if (location.protocol !== 'about:') {
    prepareMeasuredPage(Reflect.get(globalThis, MEASURED_PAGE_GIVEN_GLOBAL) as MeasuredPageGiven);
}

function prepareMeasuredPage({ epochMs, idsByPath, signingKey }: MeasuredPageGiven): void {
    const counts: MeasuredPageCounts = {
        pinned: 0,
        unpinned: {},
        tries: {},
        sent: 0,
        sentPastLimit: 0,
        sentOverLimit: 0,
        mostUnsent: 0
    };
    const clock = new RecordedClock(epochMs);
    globalThis.Date = createSimulatedDate(clock);
    Reflect.set(globalThis, 'Temporal', createSimulatedTemporal(clock));
    pinRandomIds(idsByPath, counts);
    pinSigningKey(signingKey);
    countSends(counts);
    globalThis.RTCPeerConnection = createNeighbourConnection(fetch.bind(globalThis));
    Reflect.set(globalThis, MEASURED_PAGE_GLOBAL, createControl(clock, counts));
}

function createControl(clock: RecordedClock, counts: MeasuredPageCounts): MeasuredPageControl {
    return {
        start: (calls, atMsSince1970) => {
            // The browser's own clock: `Date` tells the recorded time.
            const delayMs = atMsSince1970 - (performance.timeOrigin + performance.now());
            const page = Reflect.get(globalThis, EDGE_TRIAL_GLOBAL) as EdgeTrialPage;
            clock.start(delayMs);
            for (const { atMs, name, input } of calls) {
                const call = page[name] as (...input: readonly object[]) => Promise<string> | void;
                setTimeout(() => {
                    void Promise.resolve(call(...input)).catch((error) => console.error(name, String(error)));
                }, delayMs + atMs);
            }
        },
        readCounts: () => counts,
        countTry: (channel, status, reason) => {
            const answer = `${channel} ${status}: ${reason ?? ''}`;
            counts.tries[answer] = (counts.tries[answer] ?? 0) + 1;
        }
    };
}

function pinRandomIds(idsByPath: MeasuredPageGiven['idsByPath'], counts: MeasuredPageCounts): void {
    const createRandomId = crypto.randomUUID.bind(crypto);
    crypto.randomUUID = () => {
        const path = toPathWithinPage(toCallPath(new Error().stack!));
        const id = idsByPath[path]?.shift();
        if (id === undefined) {
            counts.unpinned[path] = (counts.unpinned[path] ?? 0) + 1;
            return createRandomId();
        }
        counts.pinned += 1;
        return id as ReturnType<Crypto['randomUUID']>;
    };
}

/** The page signs with the recorded key, since the recorded answers and neighbours know no other. */
function pinSigningKey({ privateKey, publicKey }: MeasuredPageGiven['signingKey']): void {
    const { generateKey } = SubtleCrypto.prototype as {
        generateKey: (...input: GenerateKeyInput) => Promise<CryptoKeyPair>;
    };
    Reflect.set(SubtleCrypto.prototype, 'generateKey', async function (this: SubtleCrypto, ...input: GenerateKeyInput) {
        const [algorithm] = input;
        if (algorithm.name !== 'ECDSA') {
            return await Reflect.apply(generateKey, this, input);
        }
        return {
            privateKey: await this.importKey('jwk', privateKey, algorithm, false, ['sign']),
            publicKey: await this.importKey('jwk', publicKey, algorithm, true, ['verify'])
        };
    });
}

type GenerateKeyInput = [algorithm: EcKeyAlgorithm, extractable: boolean, usages: KeyUsage[]];

/** Under every other layer of the page, so it sees the frames as they leave: joined ones as one. */
function countSends(counts: MeasuredPageCounts): void {
    const { send } = RTCDataChannel.prototype;
    // The browser's own, since the page's joining puts one of its own over it.
    const { get: getBufferedAmount } = Object.getOwnPropertyDescriptor(RTCDataChannel.prototype, 'bufferedAmount')!;
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, frame: string | ArrayBuffer) {
        const held: number = Reflect.apply(getBufferedAmount!, this, []);
        const bytes = typeof frame === 'string' ? frame.length : frame.byteLength;
        counts.sent += 1;
        counts.sentPastLimit += held >= UNSENT_LIMIT_BYTES ? 1 : 0;
        counts.sentOverLimit += held + bytes > UNSENT_LIMIT_BYTES ? 1 : 0;
        counts.mostUnsent = Math.max(counts.mostUnsent, held + bytes);
        Reflect.apply(send, this, [frame]);
    } as RTCDataChannel['send'];
}

/** A real connection to the neighbours' page. The page and its signalling still see the recorded neighbour's descriptions. */
function createNeighbourConnection(fetch: typeof globalThis.fetch): typeof RTCPeerConnection {
    const shakeHands = async (step: HandshakeStep, input: HandshakeInput): Promise<RTCSessionDescriptionInit> => {
        const answer = await fetch(`${HANDSHAKE_PATH}${step}`, { method: 'POST', body: JSON.stringify(input) });
        return await answer.json() as RTCSessionDescriptionInit;
    };
    return class extends RTCPeerConnection {
        #link = '';

        constructor() {
            // The recorded addresses of the servers that help a connection lead nowhere.
            super({});
        }

        override async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
            const link = CONNECTION_ID.exec(description.sdp ?? '')?.[1];
            if (link === undefined) {
                return await super.setRemoteDescription(description);
            }
            this.#link = link;
            await super.setRemoteDescription(
                description.type === 'offer'
                    ? await shakeHands('offer', { link, sdp: '' })
                    : await shakeHands('answer', { link, sdp: this.localDescription!.sdp })
            );
        }

        override async setLocalDescription(description?: RTCLocalSessionDescriptionInit): Promise<void> {
            await super.setLocalDescription(description);
            if (this.localDescription?.type === 'answer') {
                void shakeHands('acceptAnswer', { link: this.#link, sdp: this.localDescription.sdp });
            }
        }

        override async addIceCandidate(): Promise<void> {}
    };
}
