import type { Page } from '@playwright/test';

import { toALJsonText } from '../../../packages/shared-test/shared/to-al-json-text.ts';
import { bundlePageFrameScript } from '../bundle-page-frame-script.ts';
import { observeRtcChannels } from '../observe-rtc-channels.ts';
import { toFrameText, type FrameDirection } from '../page-frame.ts';
import { isJsonObject, type JsonValue } from './director-frame-capture.ts';

declare global {
    interface Window {
        recordArenaLaneOpen(lane: string): Promise<void>;
        recordArenaPoseFrame(direction: FrameDirection, carrier: string, text: string): Promise<void>;
        recordArenaSocketClose(reason: string): Promise<void>;
    }
}

/** A data channel of the page that opened. */
export interface ObservedLaneOpening {
    readonly kind: 'lane-open';
    readonly atEpochMs: number;
    readonly lane: string;
}

/**
 * A player's pose in a frame the page moved. The director publishes a player's pose only after accepting that player's
 * input; a player also sends their own pose to every other page.
 */
export interface ObservedPose {
    readonly kind: 'pose';
    readonly from: 'director' | 'player';
    readonly atEpochMs: number;
    /** By the page that recorded it. */
    readonly direction: FrameDirection;
    /** The data channel's label, or `ws`. */
    readonly carrier: string;
    readonly username: string;
    /** The player's page writes it once, so it also tells one pose of a player from another. */
    readonly sentAtEpochMs: number;
}

/** The page's room socket opened, closed for any cause, or was closed by the page itself, which names its reason. */
export interface ObservedSocketEvent {
    readonly kind: 'socket-opened' | 'socket-closed' | 'socket-closed-by-page';
    readonly atEpochMs: number;
    readonly reason: string;
}

export type ArenaPlayObservation = ObservedLaneOpening | ObservedPose | ObservedSocketEvent;

interface CarriedPose {
    readonly from: 'director' | 'player';
    readonly username: string;
    readonly sentAtEpochMs: number;
}

const ROOM_SOCKET_PATH = '/api/ws/';
const DIRECTOR_POSE_FRAME_KIND = 'director-pose-frame';
/** Every frame with a pose carries this property name, also inside JSON carried as a string. */
const POSE_FRAME_MARK = 'pose';

/**
 * Records the page's room sockets, the lanes it opens, and the poses in the frames it sends and receives over RTC and
 * WebSocket.
 */
export async function startArenaPlayCapture(page: Page): Promise<readonly ArenaPlayObservation[]> {
    const observations: ArenaPlayObservation[] = [];
    const recordFrame = (direction: FrameDirection, carrier: string, text: string): void => {
        if (!text.includes(POSE_FRAME_MARK)) {
            return;
        }
        const atEpochMs = Date.now();
        for (const pose of findPoses(text)) {
            observations.push({
                kind: 'pose',
                from: pose.from,
                atEpochMs,
                direction,
                carrier,
                username: pose.username,
                sentAtEpochMs: pose.sentAtEpochMs
            });
        }
    };
    await page.exposeFunction('recordArenaLaneOpen', (lane: string) => {
        observations.push({ kind: 'lane-open', atEpochMs: Date.now(), lane });
    });
    await page.exposeFunction('recordArenaPoseFrame', recordFrame);
    await page.exposeFunction('recordArenaSocketClose', (reason: string) => {
        observations.push({ kind: 'socket-closed-by-page', atEpochMs: Date.now(), reason });
    });
    await page.addInitScript(observeArenaSocketCloses, ROOM_SOCKET_PATH);
    await page.addInitScript(observeArenaLaneOpenings);
    await page.addInitScript({
        content: [
            await bundlePageFrameScript(),
            observeRtcChannels.toString(),
            `(${observeArenaPoseFrames.toString()})(${JSON.stringify(POSE_FRAME_MARK)});`
        ].join(';\n')
    });
    page.on('websocket', (socket) => {
        if (new URL(socket.url()).pathname.startsWith(ROOM_SOCKET_PATH)) {
            observations.push({ kind: 'socket-opened', atEpochMs: Date.now(), reason: '' });
            socket.on('close', () => observations.push({ kind: 'socket-closed', atEpochMs: Date.now(), reason: '' }));
        }
        socket.on('framesent', ({ payload }) => recordFrame('sent', 'ws', toALJsonText(payload.toString())));
        socket.on('framereceived', ({ payload }) => recordFrame('received', 'ws', toALJsonText(payload.toString())));
    });
    return observations;
}

/** Runs in the page before the app's code. The browser tells the other side of a close, not this one, its reason. */
function observeArenaSocketCloses(roomSocketPath: string): void {
    const { recordArenaSocketClose } = window;
    const close = WebSocket.prototype.close;
    WebSocket.prototype.close = function (this: WebSocket, code, reason) {
        if (this.readyState === WebSocket.OPEN && new URL(this.url).pathname.startsWith(roomSocketPath)) {
            void recordArenaSocketClose(reason ?? '');
        }
        return close.call(this, code, reason);
    };
}

/** Runs in the page before the app's code. `observeRtcChannels` tells the frames of a channel, not that it opened. */
function observeArenaLaneOpenings(): void {
    const { recordArenaLaneOpen } = window;
    const observe = (channel: RTCDataChannel): void => {
        const record = (): void => void recordArenaLaneOpen(channel.label);
        if (channel.readyState === 'open') {
            record();
            return;
        }
        channel.addEventListener('open', record, { once: true });
    };
    const createDataChannel = RTCPeerConnection.prototype.createDataChannel;
    RTCPeerConnection.prototype.createDataChannel = function (this: RTCPeerConnection, label, options) {
        const channel = createDataChannel.call(this, label, options);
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

/** Runs in the page: the init script carries its source beside `observeRtcChannels` and gives it `toFrameText`. */
function observeArenaPoseFrames(poseFrameMark: string): void {
    const { recordArenaPoseFrame } = window;
    observeRtcChannels((channel, direction, payload) => {
        const text = toFrameText(payload);
        if (text?.includes(poseFrameMark)) {
            void recordArenaPoseFrame(direction, channel.label, text);
        }
    });
}

/** Finds the poses at any depth, also through JSON carried as a string. */
function findPoses(value: JsonValue): readonly CarriedPose[] {
    if (typeof value === 'string') {
        return value.startsWith('{') && value.includes(POSE_FRAME_MARK) ? findPoses(parseJson(value)) : [];
    }
    if (typeof value !== 'object' || value === null) {
        return [];
    }
    if (isJsonObject(value)) {
        if (value['kind'] === DIRECTOR_POSE_FRAME_KIND && Array.isArray(value['poses'])) {
            return value['poses'].flatMap((pose) => readCarriedPose(pose, 'director'));
        }
        if ('pose' in value) {
            return readCarriedPose(value['pose'], 'player');
        }
    }
    return Object.values(value).flatMap(findPoses);
}

/** Empty when the value is no pose of a named player. */
function readCarriedPose(value: JsonValue | undefined, from: CarriedPose['from']): readonly CarriedPose[] {
    if (!isJsonObject(value)) {
        return [];
    }
    const { username, sentAtEpochMs } = value;
    return typeof username === 'string' && typeof sentAtEpochMs === 'number' ? [{ from, username, sentAtEpochMs }] : [];
}

/** Null for text that opens like JSON and is not: another part of the app may send such text. */
function parseJson(text: string): JsonValue {
    try {
        return JSON.parse(text);
    }
    catch {
        return null;
    }
}
