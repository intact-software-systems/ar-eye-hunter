import type { Page } from '@playwright/test';

import { observeRtcChannels } from '../observe-rtc-channels.ts';
import { toFrameText, type FramePayload } from '../page-frame.ts';
import {
    findInFrame,
    isJsonObject,
    type JsonObject,
    type JsonValue
} from './director-frame-capture.ts';

type Vec3 = readonly [number, number, number];

/** A pickup as the director's arena snapshot names it on the wire. */
interface ObservedPickup {
    readonly position: Vec3;
    readonly expiresAtEpochMs: number;
    readonly pickedBySessionId?: string;
}

interface ObservedPose {
    readonly position: Vec3;
    /** Pitch, yaw, roll. */
    readonly rotation: Vec3;
    readonly seq: number;
    readonly sentAtEpochMs: number;
}

interface ObservedSnapshot {
    readonly pickups: readonly ObservedPickup[];
    readonly sentAtEpochMs: number;
}

/** The newest frame of each kind the page's data channels moved, undecoded. */
interface ArenaRtcFrameTexts {
    pose: string | undefined;
    snapshot: string | undefined;
}

const POSE_MARK = 'player-pose-intent';
const SNAPSHOT_MARK = 'pickups';
/** Half the horizontal reach of a pickup, so a stop inside it on both axes stands on the pickup. */
const ARRIVAL_DISTANCE = 0.5;
const SPRINT_DISTANCE = 8;
const WALK_KEYS = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft'] as const;

type WalkKey = typeof WALK_KEYS[number];

function isObservedPose(value: JsonValue | undefined): value is JsonObject & ObservedPose {
    return isJsonObject(value) && 'position' in value && 'rotation' in value;
}

function isObservedSnapshot(value: JsonObject): value is JsonObject & ObservedSnapshot {
    return Array.isArray(value['pickups']) && typeof value['sentAtEpochMs'] === 'number';
}

function readPose(candidate: JsonObject): ObservedPose | undefined {
    const pose = candidate['pose'];
    return isObservedPose(pose) ? pose : undefined;
}

function readSnapshot(candidate: JsonObject): ObservedSnapshot | undefined {
    return isObservedSnapshot(candidate) ? candidate : undefined;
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

function toNewestSnapshot(texts: readonly (string | undefined)[]): ObservedSnapshot | undefined {
    return texts.map((text) => findInFrame(text, readSnapshot)).reduce(
        (latest, candidate) =>
            candidate !== undefined && candidate.sentAtEpochMs >= (latest?.sentAtEpochMs ?? 0) ? candidate : latest,
        undefined
    );
}

function distance(from: Vec3, to: Vec3): number {
    return Math.hypot(to[0] - from[0], to[2] - from[2]);
}

/** The keys that move a player at `pose` toward `target`: forward is `[sin yaw, cos yaw]`, right `[cos yaw, -sin yaw]`. */
function toWalkKeys(pose: ObservedPose, target: Vec3 | undefined): readonly WalkKey[] {
    if (target === undefined) {
        return [];
    }
    const [dx, dz] = [target[0] - pose.position[0], target[2] - pose.position[2]];
    const yaw = pose.rotation[1];
    const ahead = dx * Math.sin(yaw) + dz * Math.cos(yaw);
    const aside = dx * Math.cos(yaw) - dz * Math.sin(yaw);
    return [
        ...(ahead > ARRIVAL_DISTANCE ? ['KeyW'] as const : ahead < -ARRIVAL_DISTANCE ? ['KeyS'] as const : []),
        ...(aside > ARRIVAL_DISTANCE ? ['KeyD'] as const : aside < -ARRIVAL_DISTANCE ? ['KeyA'] as const : []),
        ...(Math.hypot(dx, dz) > SPRINT_DISTANCE ? ['ShiftLeft'] as const : [])
    ];
}

/**
 * Walks one player's avatar onto pickups with the keyboard a human uses. The page draws to a canvas, so the walk
 * steers by what the page itself puts on the wire: the pose it last sent, which goes to the director over RTC alone,
 * and the arena snapshot it last received, over RTC or the WebSocket, whichever carried the newer one.
 */
export class ArenaPickupWalk {
    private readonly page: Page;
    private webSocketSnapshot: string | undefined;
    private readonly heldKeys = new Set<WalkKey>();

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

    /** Keeps walking to the nearest pickup in the arena, and waits where the last one lay, until `taken` holds. */
    public async walkUntil(taken: () => Promise<boolean>, timeoutMs: number): Promise<void> {
        const deadline = Date.now() + timeoutMs;
        let target: Vec3 | undefined;
        let pose: ObservedPose | undefined;
        try {
            while (!(await taken())) {
                if (Date.now() > deadline) {
                    throw new Error(
                        `The player took no pickup in ${timeoutMs} ms: its last sent pose is at ` +
                            `${JSON.stringify(pose?.position)}, sequence ${pose?.seq}, walking to ${
                                JSON.stringify(target)
                            }.`
                    );
                }
                const rtc = await this.readRtcFrameTexts();
                pose = findInFrame(rtc.pose, readPose);
                target = this.resolveTarget(pose, rtc.snapshot) ?? target;
                await this.hold(pose === undefined ? [] : toWalkKeys(pose, target));
                await this.page.waitForTimeout(40);
            }
        }
        finally {
            await this.hold([]);
        }
    }

    private async readRtcFrameTexts(): Promise<ArenaRtcFrameTexts> {
        return await this.page.evaluate(() => {
            const texts = (window as Window & { __arenaFrameTexts?: ArenaRtcFrameTexts; }).__arenaFrameTexts;
            return { pose: texts?.pose, snapshot: texts?.snapshot };
        });
    }

    /** The nearest pickup nobody has taken and that has not expired, from the newer of the two carriers' snapshots. */
    private resolveTarget(pose: ObservedPose | undefined, rtcSnapshot: string | undefined): Vec3 | undefined {
        const snapshot = toNewestSnapshot([rtcSnapshot, this.webSocketSnapshot]);
        if (pose === undefined || snapshot === undefined) {
            return undefined;
        }
        const now = Date.now();
        return snapshot.pickups
            .filter((pickup) => pickup.pickedBySessionId === undefined && pickup.expiresAtEpochMs > now)
            .sort((left, right) => distance(pose.position, left.position) - distance(pose.position, right.position))[0]
            ?.position;
    }

    /** Presses a held key again on each call, as a keyboard repeats it: the page forgets its keys when it reconnects. */
    private async hold(keys: readonly WalkKey[]): Promise<void> {
        for (const key of WALK_KEYS) {
            if (keys.includes(key)) {
                this.heldKeys.add(key);
                await this.page.keyboard.down(key);
            }
            else if (!keys.includes(key) && this.heldKeys.has(key)) {
                this.heldKeys.delete(key);
                await this.page.keyboard.up(key);
            }
        }
    }
}
