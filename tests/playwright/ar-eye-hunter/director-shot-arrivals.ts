import type { Page } from '@playwright/test';

import type { FrameCarrier } from './compute-director-send-rates.ts';
import {
    findInFrame,
    isJsonObject,
    observeRtcChannels,
    toRtcFrameText,
    type JsonObject,
    type RtcFramePayload
} from './director-frame-capture.ts';

/** A shot the director put out, as the frame that brought it to the page states it. */
export interface DirectorShotArrival {
    readonly carrier: FrameCarrier;
    readonly shotSeq: number;
    /** What was left of the shot's own lifetime when it reached the page; past it a shot is dropped whatever its order. */
    readonly remainingMs: number;
    /** The sender's stream and the shot's position in it; undefined when the frame states no edge order. */
    readonly edgeOrder: { readonly stream: string; readonly position: number; } | undefined;
}

interface ShotFrame {
    readonly carrier: FrameCarrier;
    readonly atEpochMs: number;
    readonly text: string;
}

/** What the page keeps of the shot frames its data channels receive. */
interface RtcShotFrames {
    readonly received: ShotFrame[];
    overtakeNext: boolean;
}

type RtcShotFramesWindow = Window & typeof globalThis & { __directorShotFrames: RtcShotFrames; };

const SHOT_MARK = 'director-shot-accepted';

// Runs in the page: the init script carries its source beside `observeRtcChannels` and `toRtcFrameText`.
function installRtcShotFrames(shotMark: string): void {
    const frames: RtcShotFrames = { received: [], overtakeNext: false };
    let releaseOvertaken: (() => void) | undefined;
    Object.assign(window, { __directorShotFrames: frames });
    observeRtcChannels((channel: RTCDataChannel, direction: 'sent' | 'received', payload: RtcFramePayload) => {
        const text = toRtcFrameText(payload);
        if (direction !== 'received' || !text?.includes(shotMark)) {
            return;
        }
        if (frames.overtakeNext) {
            frames.overtakeNext = false;
            releaseOvertaken = () => channel.dispatchEvent(new MessageEvent('message', { data: payload }));
            return 'withhold';
        }
        frames.received.push({ carrier: 'rtc', atEpochMs: Date.now(), text });
        if (releaseOvertaken !== undefined) {
            setTimeout(releaseOvertaken, 0);
            releaseOvertaken = undefined;
        }
    });
}

function readEdgeOrder(candidate: JsonObject): DirectorShotArrival['edgeOrder'] {
    const stated = candidate['edgeOrder'];
    const stream = isJsonObject(stated) ? stated['stream'] : undefined;
    const position = isJsonObject(stated) ? stated['position'] : undefined;
    return typeof stream === 'string' && typeof position === 'number' ? { stream, position } : undefined;
}

function toDirectorShotArrival(frame: ShotFrame): DirectorShotArrival {
    const shotSeq = findInFrame(frame.text, (candidate) => {
        const accepted = candidate['accepted'];
        const shot = isJsonObject(accepted) ? accepted['shot'] : undefined;
        const seq = isJsonObject(shot) ? shot['seq'] : undefined;
        return candidate['kind'] === SHOT_MARK && typeof seq === 'number' ? seq : undefined;
    });
    if (shotSeq === undefined) {
        throw new Error(`A director shot frame names no shot: ${frame.text}`);
    }
    const edgeOrder = findInFrame(frame.text, readEdgeOrder);
    const message: { readonly constraints: { readonly expiresAtMs: number; }; } = JSON.parse(frame.text);
    return {
        carrier: frame.carrier,
        shotSeq,
        remainingMs: message.constraints.expiresAtMs - frame.atEpochMs,
        edgeOrder
    };
}

/** The director's shots as they reach one page, over either carrier, and a network that can deliver one out of order. */
export class DirectorShotArrivals {
    private readonly page: Page;
    private readonly webSocketFrames: ShotFrame[] = [];

    private constructor(page: Page) {
        this.page = page;
        page.on('websocket', (socket) => {
            socket.on('framereceived', ({ payload }) => {
                const text = payload.toString();
                if (text.includes(SHOT_MARK)) {
                    this.webSocketFrames.push({ carrier: 'ws', atEpochMs: Date.now(), text });
                }
            });
        });
    }

    /** Must run before the page loads the app, whose data channels it observes from their creation. */
    public static async observe(page: Page): Promise<DirectorShotArrivals> {
        await page.addInitScript({
            content: [
                toRtcFrameText.toString(),
                observeRtcChannels.toString(),
                `(${installRtcShotFrames.toString()})(${JSON.stringify(SHOT_MARK)});`
            ].join(';\n')
        });
        return new DirectorShotArrivals(page);
    }

    /** Every shot frame the page was handed, in the order it was handed them. */
    public async read(): Promise<readonly DirectorShotArrival[]> {
        const rtcFrames = await this.page.evaluate(() => (window as RtcShotFramesWindow).__directorShotFrames.received);
        return [...rtcFrames, ...this.webSocketFrames]
            .sort((left, right) => left.atEpochMs - right.atEpochMs)
            .map(toDirectorShotArrival);
    }

    /** The network delivers the next RTC shot late: right behind the one fired after it. */
    public async overtakeNextRtcShot(): Promise<void> {
        await this.page.evaluate(() => {
            (window as RtcShotFramesWindow).__directorShotFrames.overtakeNext = true;
        });
    }
}
