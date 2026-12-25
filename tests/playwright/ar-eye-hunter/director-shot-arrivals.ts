import type { Locator, Page } from '@playwright/test';

import { MarkedPageFrames, type MarkedPageFrame } from '../marked-page-frames.ts';
import type { FrameCarrier } from '../page-frame.ts';
import { findInFrame, isJsonObject, type JsonObject } from './director-frame-capture.ts';

/** A shot the director put out, as the frame that brought it to the page states it. */
export interface DirectorShotArrival {
    readonly carrier: FrameCarrier;
    readonly shotSeq: number;
    readonly expiresAtEpochMs: number;
    /** The sender's stream and the shot's position in it; undefined when the frame states no edge order. */
    readonly edgeOrder: { readonly stream: string; readonly position: number; } | undefined;
}

export interface LateShotHandOver {
    readonly shownShots: Locator;
    /** How many shots the page counts before the first step. */
    readonly shown: number;
    readonly stepTimeoutMs: number;
}

const SHOT_MARK = 'director-shot-accepted';
const DIRECTOR_OUTPUT_TYPE = 'room.ar-eye-hunter.director.event.v1';

function readEdgeOrder(candidate: JsonObject): DirectorShotArrival['edgeOrder'] {
    const stated = candidate['edgeOrder'];
    const stream = isJsonObject(stated) ? stated['stream'] : undefined;
    const position = isJsonObject(stated) ? stated['position'] : undefined;
    return typeof stream === 'string' && typeof position === 'number' ? { stream, position } : undefined;
}

function toDirectorShotArrival(frame: MarkedPageFrame): DirectorShotArrival {
    // A player's request to the director states the shot too, and only a page that directs the arena is handed one.
    if (!frame.text.includes(DIRECTOR_OUTPUT_TYPE)) {
        throw new Error('The page was handed a shot as a request: it directs the arena now, so its director changed.');
    }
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
        expiresAtEpochMs: message.constraints.expiresAtMs,
        edgeOrder
    };
}

/**
 * The director's shots as they reach one page, over either carrier. It can also hand the page one shot late.
 * Between two directly connected players the data channel is ordered and reliable, so no shot overtakes another there:
 * the late frame stands in for a copy that came through a relaying player or over the other carrier.
 */
export class DirectorShotArrivals {
    private readonly frames: MarkedPageFrames;

    private constructor(frames: MarkedPageFrames) {
        this.frames = frames;
    }

    /** Must run before the page loads the app, whose transports it observes from their creation. */
    public static async observe(page: Page): Promise<DirectorShotArrivals> {
        return new DirectorShotArrivals(
            await MarkedPageFrames.observe(page, { marks: [SHOT_MARK], withheldMarks: [] })
        );
    }

    /** Every shot frame the page was handed, in the order it was handed them. */
    public async read(): Promise<readonly DirectorShotArrival[]> {
        return (await this.frames.read()).filter(({ direction }) => direction === 'received')
            .map(toDirectorShotArrival);
    }

    /** The page is handed no shot until `handOverFirstShotLate`. Shots withheld before are given up: the page never sees them. */
    public async withholdShots(): Promise<void> {
        await this.frames.withholdEvery([SHOT_MARK]);
    }

    /**
     * Hands the page the second withheld shot, the first once the second is counted, and then the third. Answers what was
     * left of the first one's own lifetime once the third was counted; past it a shot is dropped whatever its order.
     */
    public async handOverFirstShotLate(input: LateShotHandOver): Promise<{ readonly remainingMs: number; }> {
        const { shownShots, shown, stepTimeoutMs } = input;
        const { endedAtEpochMs } = await this.frames.handOverWithheld({
            shownCount: shownShots,
            steps: [
                { arrival: 2, untilCount: shown + 1 },
                { arrival: 1, untilCount: shown + 1 },
                { arrival: 3, untilCount: shown + 2 }
            ],
            stepTimeoutMs
        });
        const [late] = (await this.frames.readWithheld()).map(toDirectorShotArrival);
        return { remainingMs: late.expiresAtEpochMs - endedAtEpochMs };
    }
}
