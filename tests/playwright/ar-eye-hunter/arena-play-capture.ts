import type { Page } from '@playwright/test';

import { observeRtcChannels } from '../observe-rtc-channels.ts';
import { toFrameText, type FrameDirection } from '../page-frame.ts';
import type { JsonValue } from './director-frame-capture.ts';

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
            toFrameText.toString(),
            observeRtcChannels.toString(),
            `(${observeArenaPoseFrames.toString()})(${JSON.stringify(POSE_FRAME_MARK)});`
        ].join(';\n')
    });
    page.on('websocket', (socket) => {
        if (new URL(socket.url()).pathname.startsWith(ROOM_SOCKET_PATH)) {
            observations.push({ kind: 'socket-opened', atEpochMs: Date.now(), reason: '' });
            socket.on('close', () => observations.push({ kind: 'socket-closed', atEpochMs: Date.now(), reason: '' }));
        }
        socket.on('framesent', ({ payload }) => recordFrame('sent', 'ws', payload.toString()));
        socket.on('framereceived', ({ payload }) => recordFrame('received', 'ws', payload.toString()));
    });
    return observations;
}

/** Runs in the page before the app's code. The browser tells the other side of a close, not this one, its reason. */
function observeArenaSocketCloses(roomSocketPath: string): void {
    const { recordArenaSocketClose } = window as unknown as {
        recordArenaSocketClose: (reason: string) => Promise<void>;
    };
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
    const { recordArenaLaneOpen } = window as unknown as { recordArenaLaneOpen: (lane: string) => Promise<void>; };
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

/** Runs in the page: the init script carries its source beside `observeRtcChannels` and `toFrameText`. */
function observeArenaPoseFrames(poseFrameMark: string): void {
    const { recordArenaPoseFrame } = window as unknown as {
        recordArenaPoseFrame: (direction: FrameDirection, carrier: string, text: string) => Promise<void>;
    };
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
    if ('kind' in value && value.kind === DIRECTOR_POSE_FRAME_KIND) {
        return (value.poses as unknown as readonly CarriedPose[]).map((pose) => ({ ...pose, from: 'director' }));
    }
    if ('pose' in value) {
        return [{ ...(value.pose as unknown as CarriedPose), from: 'player' }];
    }
    return Object.values(value).flatMap(findPoses);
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
