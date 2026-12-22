import type { Page, WebSocket } from '@playwright/test';

import type {
    DirectorFrameRecord,
    DirectorMessageKind,
    FrameCarrier,
    FrameDirection,
    LaneSecondCount,
    OverloadedNackRecord
} from './compute-director-send-rates.ts';

/** An ALM message of one of the director topic's types, found anywhere in a frame's JSON. */
export interface DirectorMessageMatch {
    readonly msgId: string;
    readonly kind: DirectorMessageKind;
}

/** The first frames of each lane and direction, cut short, so a reader can see the wire shape the capture parsed. */
export interface FrameSample {
    readonly lane: string;
    readonly direction: FrameDirection;
    readonly text: string;
}

/** What one page's sockets moved, read out at the end of a run. */
export interface PageFrameCapture {
    readonly frames: readonly DirectorFrameRecord[];
    readonly lanes: readonly LaneSecondCount[];
    readonly nacks: readonly OverloadedNackRecord[];
    readonly samples: readonly FrameSample[];
}

interface PageCaptureRecords {
    readonly frames: Omit<DirectorFrameRecord, 'pageIndex'>[];
    readonly lanes: Map<string, { frames: number; bytes: number; channels: Set<number>; }>;
    readonly samples: FrameSample[];
}

const SAMPLES_PER_LANE = 3;
const SAMPLE_CHARACTERS = 1_200;

/** A decoded JSON frame. */
export type JsonValue = string | number | boolean | null | readonly JsonValue[] | JsonObject;

export interface JsonObject {
    readonly [key: string]: JsonValue;
}

/** An ALM message found in a frame: any object carrying `id.msgId` and `payload.typeId`. */
export interface AlmMessageMatch {
    readonly msgId: string;
    readonly typeId: string;
    readonly resource: JsonValue | undefined;
}

/** Must stay self-contained: the page receives its source text. */
export function isJsonObject(value: JsonValue | undefined): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Must stay self-contained apart from `isJsonObject`. Finds every ALM message at any depth of a JSON frame. */
export function findAlmMessages(text: string): AlmMessageMatch[] {
    let decoded: JsonValue;
    try {
        decoded = JSON.parse(text);
    }
    catch {
        return [];
    }
    const matches: AlmMessageMatch[] = [];
    const visit = (value: JsonValue, depth: number): void => {
        if (depth > 12 || typeof value !== 'object' || value === null) {
            return;
        }
        if (!Array.isArray(value) && isJsonObject(value)) {
            const id = value['id'];
            const payload = value['payload'];
            const msgId = isJsonObject(id) ? id['msgId'] : undefined;
            const typeId = isJsonObject(payload) ? payload['typeId'] : undefined;
            if (typeof msgId === 'string' && typeof typeId === 'string') {
                matches.push({ msgId, typeId, resource: isJsonObject(payload) ? payload['resource'] : undefined });
                return;
            }
        }
        for (const child of Object.values(value)) {
            visit(child, depth + 1);
        }
    };
    visit(decoded, 0);
    return matches;
}

/** Must stay self-contained apart from `findAlmMessages`. The director topic's messages in a frame, by kind. */
export function findDirectorMessages(text: string, topicId: string): DirectorMessageMatch[] {
    if (!text.includes(topicId)) {
        return [];
    }
    const kinds = ['event', 'snapshot', 'heartbeat', 'intent', 'live'] as const;
    return findAlmMessages(text).flatMap(({ msgId, typeId }) => {
        const kind = kinds.find((name) => typeId === `${topicId}.${name}.v1`);
        return kind === undefined ? [] : [{ msgId, kind }];
    });
}

function parseJsonValue(text: string): JsonValue | undefined {
    try {
        return JSON.parse(text);
    }
    catch {
        return undefined;
    }
}

/** Finds the first object at any depth, through JSON carried as a string, that `read` accepts. */
export function findInFrame<T>(
    value: JsonValue | undefined,
    read: (candidate: JsonObject) => T | undefined,
    depth = 0
): T | undefined {
    if (depth > 12) {
        return undefined;
    }
    if (typeof value === 'string') {
        return value.startsWith('{') ? findInFrame(parseJsonValue(value), read, depth + 1) : undefined;
    }
    if (typeof value !== 'object' || value === null) {
        return undefined;
    }
    const found = isJsonObject(value) ? read(value) : undefined;
    if (found !== undefined) {
        return found;
    }
    for (const child of Object.values(value)) {
        const nested = findInFrame(child, read, depth + 1);
        if (nested !== undefined) {
            return nested;
        }
    }
    return undefined;
}

/** The ids of the messages the frame's NACK controls refuse with reason `overloaded`. */
export function findOverloadedNackMsgIds(text: string): string[] {
    if (!text.includes('al.control.nack') || !text.includes('overloaded')) {
        return [];
    }
    return findAlmMessages(text).flatMap(({ typeId, resource }) => {
        if (!typeId.startsWith('al.control.nack') || typeof resource !== 'string') {
            return [];
        }
        const nack = parseJsonValue(resource);
        return isJsonObject(nack) && nack['reason'] === 'overloaded' && typeof nack['msgId'] === 'string'
            ? [nack['msgId']]
            : [];
    });
}

export type RtcFramePayload = string | Blob | ArrayBuffer | ArrayBufferView;

interface RtcLaneFrame {
    channel: RTCDataChannel;
    direction: 'sent' | 'received';
    atEpochMs: number;
    bytes: number;
}

// The four functions below run in the page: the init script carries their source, so each may use only its own
// arguments, the page's globals, and the other functions the init script defines beside it.

export function toRtcFrameText(payload: RtcFramePayload): string | undefined {
    if (typeof payload === 'string') {
        return payload;
    }
    return payload instanceof Blob ? undefined : new TextDecoder().decode(payload);
}

function toRtcFrameBytes(payload: RtcFramePayload): number {
    if (typeof payload === 'string') {
        return new TextEncoder().encode(payload).length;
    }
    return payload instanceof Blob ? payload.size : payload.byteLength;
}

/** Counts a frame under a label for its second and direction, with the data channels that carried the label. */
function createLaneFrameCounter(records: PageCaptureRecords): (frame: RtcLaneFrame, label: string) => void {
    const serials = new WeakMap<RTCDataChannel, number>();
    let nextSerial = 0;
    const serialOf = (channel: RTCDataChannel): number => {
        const known = serials.get(channel);
        if (known !== undefined) {
            return known;
        }
        nextSerial += 1;
        serials.set(channel, nextSerial);
        return nextSerial;
    };
    return (frame, label) => {
        const key = `${frame.direction}|${label}|${Math.floor(frame.atEpochMs / 1_000)}`;
        const lane = records.lanes.get(key) ?? { frames: 0, bytes: 0, channels: new Set<number>() };
        lane.frames += 1;
        lane.bytes += frame.bytes;
        lane.channels.add(serialOf(frame.channel));
        records.lanes.set(key, lane);
    };
}

/**
 * Calls `record` for every frame of every data channel the page opens or is offered. A received frame `record`
 * answers `withhold` to goes no further: the page's own handlers never see it.
 */
export function observeRtcChannels(
    record: (channel: RTCDataChannel, direction: 'sent' | 'received', payload: RtcFramePayload) => 'withhold' | void
): void {
    const observed = new WeakSet<RTCDataChannel>();
    const observe = (channel: RTCDataChannel): void => {
        if (observed.has(channel)) {
            return;
        }
        observed.add(channel);
        channel.addEventListener('message', (event) => {
            if (record(channel, 'received', event.data) === 'withhold') {
                event.stopImmediatePropagation();
            }
        });
    };
    const send = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, payload: never) {
        record(this, 'sent', payload);
        return send.call(this, payload);
    } as RTCDataChannel['send'];
    const createDataChannel = RTCPeerConnection.prototype.createDataChannel;
    RTCPeerConnection.prototype.createDataChannel = function (
        this: RTCPeerConnection,
        ...args: Parameters<RTCPeerConnection['createDataChannel']>
    ) {
        const channel = createDataChannel.apply(this, args);
        observe(channel);
        return channel;
    };
    const NativePeerConnection = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends NativePeerConnection {
        constructor(...args: ConstructorParameters<typeof RTCPeerConnection>) {
            super(...args);
            this.addEventListener('datachannel', (event) => observe(event.channel));
        }
    };
}

/**
 * Records every RTC data channel frame the page sends or receives: lane counts for all, a record per director
 * message, and the first frames of each lane as samples. Game lane frames are also counted by their envelope's kind;
 * their payloads are not kept.
 */
function installRtcFrameCapture(config: { topicId: string; samplesPerLane: number; sampleCharacters: number; }): void {
    const records: PageCaptureRecords = { frames: [], lanes: new Map(), samples: [] };
    Object.assign(window, { __directorFrameCapture: records });
    const countLaneFrame = createLaneFrameCounter(records);
    observeRtcChannels((channel, direction, payload) => {
        const frame: RtcLaneFrame = { channel, direction, atEpochMs: Date.now(), bytes: toRtcFrameBytes(payload) };
        const text = toRtcFrameText(payload);
        countLaneFrame(frame, channel.label);
        if (text === undefined) {
            return;
        }
        // A game lane frame opens with its envelope's protocol and kind: `input` is a pose intent to the director,
        // `presence` the same pose to every peer.
        const envelopeKind = /^\{"protocol":"[^"]*","kind":"([a-z-]+)"/.exec(text)?.[1];
        if (envelopeKind !== undefined) {
            countLaneFrame(frame, `${channel.label}:${envelopeKind}`);
        }
        if (
            records.samples.filter((sample) => sample.lane === channel.label && sample.direction === direction)
                .length < config.samplesPerLane
        ) {
            records.samples.push({ lane: channel.label, direction, text: text.slice(0, config.sampleCharacters) });
        }
        for (const match of findDirectorMessages(text, config.topicId)) {
            records.frames.push({
                atEpochMs: frame.atEpochMs,
                carrier: 'rtc',
                direction,
                kind: match.kind,
                msgId: match.msgId,
                frameBytes: frame.bytes
            });
        }
    });
}

/** Installs the RTC capture before the app's code runs, and records the page's WebSocket frames from outside. */
export function startPageFrameCapture(
    page: Page,
    pageIndex: number,
    topicId: string
): () => Promise<PageFrameCapture> {
    const config = { topicId, samplesPerLane: SAMPLES_PER_LANE, sampleCharacters: SAMPLE_CHARACTERS };
    const installed = page.addInitScript({
        content: [
            isJsonObject.toString(),
            findAlmMessages.toString(),
            findDirectorMessages.toString(),
            toRtcFrameText.toString(),
            toRtcFrameBytes.toString(),
            createLaneFrameCounter.toString(),
            observeRtcChannels.toString(),
            `(${installRtcFrameCapture.toString()})(${JSON.stringify(config)});`
        ].join(';\n')
    });
    const webSocket = observeWebSocketFrames(page, pageIndex, topicId);
    return async () => {
        await installed;
        const rtc = await page.evaluate(() => {
            const records = (window as Window & { __directorFrameCapture?: PageCaptureRecords; })
                .__directorFrameCapture;
            return records === undefined ? undefined : {
                frames: records.frames,
                samples: records.samples,
                lanes: [...records.lanes].map(([key, lane]) => ({
                    key,
                    frames: lane.frames,
                    bytes: lane.bytes,
                    channels: lane.channels.size
                }))
            };
        });
        if (rtc === undefined) {
            throw new Error('The page holds no RTC frame capture; its init script did not run.');
        }
        return {
            frames: [...rtc.frames.map((frame) => ({ pageIndex, ...frame })), ...webSocket.frames],
            lanes: [
                ...rtc.lanes.map(({ key, ...counts }) => toLaneSecondCount(pageIndex, key, counts)),
                ...webSocket.readLanes()
            ],
            nacks: webSocket.nacks,
            samples: [...rtc.samples, ...webSocket.samples]
        };
    };
}

function toLaneSecondCount(
    pageIndex: number,
    key: string,
    counts: Pick<LaneSecondCount, 'frames' | 'bytes' | 'channels'>
): LaneSecondCount {
    const [direction, lane, epochSecond] = key.split('|');
    return {
        pageIndex,
        epochSecond: Number(epochSecond),
        lane: lane!,
        direction: direction as FrameDirection,
        ...counts
    };
}

function observeWebSocketFrames(page: Page, pageIndex: number, topicId: string) {
    const frames: DirectorFrameRecord[] = [];
    const nacks: OverloadedNackRecord[] = [];
    const samples: FrameSample[] = [];
    const lanes = new Map<string, { frames: number; bytes: number; sockets: Set<WebSocket>; }>();
    const record = (socket: WebSocket, direction: FrameDirection, payload: string | Buffer): void => {
        const atEpochMs = Date.now();
        const text = typeof payload === 'string' ? payload : payload.toString('utf8');
        const bytes = Buffer.byteLength(payload);
        const key = `${direction}|${Math.floor(atEpochMs / 1_000)}`;
        const lane = lanes.get(key) ?? { frames: 0, bytes: 0, sockets: new Set<WebSocket>() };
        lane.frames += 1;
        lane.bytes += bytes;
        lane.sockets.add(socket);
        lanes.set(key, lane);
        if (samples.filter((sample) => sample.direction === direction).length < SAMPLES_PER_LANE) {
            samples.push({ lane: 'ws', direction, text: text.slice(0, SAMPLE_CHARACTERS) });
        }
        const carrier: FrameCarrier = 'ws';
        for (const match of findDirectorMessages(text, topicId)) {
            frames.push({ pageIndex, atEpochMs, carrier, direction, ...match, frameBytes: bytes });
        }
        if (direction === 'received') {
            nacks.push(
                ...findOverloadedNackMsgIds(text).map((refusedMsgId) => ({ pageIndex, atEpochMs, refusedMsgId }))
            );
        }
    };
    page.on('websocket', (socket) => {
        socket.on('framesent', ({ payload }) => record(socket, 'sent', payload));
        socket.on('framereceived', ({ payload }) => record(socket, 'received', payload));
    });
    return {
        frames,
        nacks,
        samples,
        readLanes: (): LaneSecondCount[] =>
            [...lanes].map(([key, lane]) => {
                const [direction, epochSecond] = key.split('|');
                return {
                    pageIndex,
                    epochSecond: Number(epochSecond),
                    lane: 'ws',
                    direction: direction as FrameDirection,
                    channels: lane.sockets.size,
                    frames: lane.frames,
                    bytes: lane.bytes
                };
            })
    };
}
