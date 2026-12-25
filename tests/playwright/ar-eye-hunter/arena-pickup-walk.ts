import type { Page } from '@playwright/test';

import type { Vec3Tuple } from '../../../packages/ar-eye-hunter/arena-contracts.ts';
import { observeRtcChannels } from '../observe-rtc-channels.ts';
import { toFrameText, type FramePayload } from '../page-frame.ts';
import {
    computePickupWalkPlace,
    SPRINT_DISTANCE,
    toWalkKeys,
    toWalkTaps,
    type ObservedArena,
    type ObservedPose,
    type WalkKey
} from './compute-pickup-walk.ts';
import {
    findInFrame,
    isJsonObject,
    type JsonObject,
    type JsonValue
} from './director-frame-capture.ts';

/** The newest frame of each kind the page's data channels moved, undecoded. */
interface ArenaRtcFrameTexts {
    pose: string | undefined;
    snapshot: string | undefined;
}

const POSE_MARK = 'player-pose-intent';
const SNAPSHOT_MARK = 'pickups';
/** The frame rate is measured over this long, and taken for a slow one until two poses tell it. */
const FRAME_RATE_WINDOW_MS = 5_000;
const ASSUMED_FRAME_MS = 500;
const SHORTEST_LOOK_MS = 40;
const LONGEST_LOOK_MS = 500;

function isObservedPose(value: JsonValue | undefined): value is JsonObject & ObservedPose {
    return isJsonObject(value) && 'position' in value && 'rotation' in value && 'loadout' in value;
}

function readPose(candidate: JsonObject): ObservedPose | undefined {
    const pose = candidate['pose'];
    return isObservedPose(pose) ? pose : undefined;
}

function isObservedArena(value: JsonObject): value is JsonObject & ObservedArena {
    return Array.isArray(value['pickups']) && isJsonObject(value['layout']) &&
        typeof value['seed'] === 'number' && typeof value['sentAtEpochMs'] === 'number';
}

function readArena(candidate: JsonObject): ObservedArena | undefined {
    return isObservedArena(candidate) ? candidate : undefined;
}

function computeDistance(from: Vec3Tuple, to: Vec3Tuple): number {
    return Math.hypot(to[0] - from[0], to[2] - from[2]);
}

// Runs in the page: the init script carries its source beside `observeRtcChannels` and `toFrameText`.
function installArenaRtcFrameTexts(marks: { pose: string; snapshot: string; }): void {
    const texts: ArenaRtcFrameTexts = { pose: undefined, snapshot: undefined };
    Object.assign(window, { __arenaFrameTexts: texts });
    observeRtcChannels((_channel: RTCDataChannel, direction: 'sent' | 'received', payload: FramePayload) => {
        const text = toFrameText(payload);
        if (direction === 'sent' && text?.includes(marks.pose)) {
            texts.pose = text;
        }
        if (direction === 'received' && text?.includes(marks.snapshot)) {
            texts.snapshot = text;
        }
    });
}

/**
 * Walks one player's avatar onto a pickup with the keyboard a human uses. The page draws to a canvas, so the walk
 * steers by what the page itself puts on the wire: the pose it last sent, which goes to the director over RTC alone,
 * and the arena snapshot it last received, over RTC or the WebSocket, whichever carried the newer one.
 */
export class ArenaPickupWalk {
    private readonly page: Page;
    private readonly heldKeys = new Set<WalkKey>();
    private webSocketSnapshot: string | undefined;
    /** The poses of the last few seconds, oldest first. */
    private poses: readonly ObservedPose[] = [];
    private arena: ObservedArena | undefined;
    private place: Vec3Tuple | undefined;

    private constructor(page: Page) {
        this.page = page;
        page.on('websocket', (socket) => {
            socket.on('framereceived', ({ payload }) => {
                const text = payload.toString();
                this.webSocketSnapshot = text.includes(SNAPSHOT_MARK) ? text : this.webSocketSnapshot;
            });
        });
    }

    /** Must run before the page loads the app, whose data channels it observes from their creation. */
    public static async observe(page: Page): Promise<ArenaPickupWalk> {
        await page.addInitScript({
            content: [
                toFrameText.toString(),
                observeRtcChannels.toString(),
                `(${installArenaRtcFrameTexts.toString()})(${
                    JSON.stringify({ pose: POSE_MARK, snapshot: SNAPSHOT_MARK })
                });`
            ].join(';\n')
        });
        return new ArenaPickupWalk(page);
    }

    /** Walks to the pickup the player can stand on soonest, and plans anew when it is missed, until `taken` holds. */
    public async walkUntil(taken: () => Promise<boolean>, timeoutMs: number): Promise<void> {
        const deadline = Date.now() + timeoutMs;
        try {
            while (!(await this.look(taken))) {
                if (Date.now() > deadline) {
                    const pose = this.poses.at(-1);
                    throw new Error(
                        `The player took no pickup in ${timeoutMs} ms: its last sent pose is at ` +
                            `${JSON.stringify(pose?.position)}, sequence ${pose?.seq}, walking to ${
                                JSON.stringify(this.place)
                            } at ${Math.round(this.computeFrameMs())} ms a frame.`
                    );
                }
                await this.steer();
                await this.page.waitForTimeout(
                    Math.min(LONGEST_LOOK_MS, Math.max(SHORTEST_LOOK_MS, this.computeFrameMs()))
                );
            }
        }
        finally {
            await this.hold([]);
        }
    }

    /** Reads all at once: a slowly drawn page answers each question only after a frame or more. */
    private async look(taken: () => Promise<boolean>): Promise<boolean> {
        const [isTaken, rtc] = await Promise.all([
            taken(),
            this.page.evaluate(() => {
                const texts = (window as Window & { __arenaFrameTexts?: ArenaRtcFrameTexts; }).__arenaFrameTexts;
                return { pose: texts?.pose, snapshot: texts?.snapshot };
            })
        ]);
        this.recordFrames(rtc);
        return isTaken;
    }

    private recordFrames(rtc: ArenaRtcFrameTexts): void {
        const pose = findInFrame(rtc.pose, readPose);
        if (pose !== undefined && pose.seq !== this.poses.at(-1)?.seq) {
            this.poses = [
                ...this.poses.filter(({ sentAtEpochMs }) => sentAtEpochMs > pose.sentAtEpochMs - FRAME_RATE_WINDOW_MS),
                pose
            ];
        }
        for (const text of [rtc.snapshot, this.webSocketSnapshot]) {
            const arena = findInFrame(text, readArena);
            if (arena !== undefined && arena.sentAtEpochMs > (this.arena?.sentAtEpochMs ?? 0)) {
                this.arena = arena;
            }
        }
    }

    private async steer(): Promise<void> {
        const pose = this.poses.at(-1);
        if (pose === undefined || this.arena === undefined) {
            return;
        }
        this.place = computePickupWalkPlace({
            arena: this.arena,
            pose,
            frameMs: this.computeFrameMs(),
            nowEpochMs: Date.now(),
            heldPlace: this.place
        });
        if (this.place === undefined) {
            await this.hold([]);
        }
        else if (computeDistance(pose.position, this.place) > SPRINT_DISTANCE) {
            await this.hold(toWalkKeys(pose, this.place));
        }
        else {
            await this.hold([]);
            // A key held until the next look carries the player past the pickup and back, over and over.
            await Promise.all(
                toWalkTaps(pose, this.place, this.computeFrameMs())
                    .map(({ key, holdMs }) => this.page.keyboard.press(key, { delay: holdMs }))
            );
        }
    }

    private computeFrameMs(): number {
        const [oldest, newest] = [this.poses[0], this.poses.at(-1)];
        return oldest === undefined || newest === undefined || oldest.seq >= newest.seq
            ? ASSUMED_FRAME_MS
            : (newest.sentAtEpochMs - oldest.sentAtEpochMs) / (newest.seq - oldest.seq);
    }

    /** Presses a held key again while the player stands still: the page forgets its keys when it reconnects. */
    private async hold(keys: readonly WalkKey[]): Promise<void> {
        const [previous, latest] = this.poses.slice(-2);
        const standsStill = latest !== undefined && computeDistance(previous.position, latest.position) === 0;
        const released = [...this.heldKeys].filter((key) => !keys.includes(key));
        const pressed = keys.filter((key) => standsStill || !this.heldKeys.has(key));
        released.forEach((key) => this.heldKeys.delete(key));
        pressed.forEach((key) => this.heldKeys.add(key));
        await Promise.all([
            ...released.map((key) => this.page.keyboard.up(key)),
            ...pressed.map((key) => this.page.keyboard.down(key))
        ]);
    }
}
