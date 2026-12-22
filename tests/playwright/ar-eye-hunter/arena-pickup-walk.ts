import type { Page } from '@playwright/test';

import { observeRtcChannels, toRtcFrameText, type RtcFramePayload } from './director-frame-capture.ts';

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

/** The newest frame of each kind one carrier moved, undecoded. */
interface ArenaFrameTexts {
    pose: string | undefined;
    snapshot: string | undefined;
}

type JsonRecord = Readonly<Record<string, unknown>>;

const POSE_MARK = 'player-pose-intent';
const SNAPSHOT_MARK = 'pickups';
/** Half the horizontal reach of a pickup, so a stop inside it on both axes stands on the pickup. */
const ARRIVAL_DISTANCE = 0.5;
const SPRINT_DISTANCE = 8;
const WALK_KEYS = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft'] as const;

type WalkKey = typeof WALK_KEYS[number];

/** Finds the first object at any depth, through JSON carried as a string, that `read` accepts. */
export function findInFrame<T>(
    value: unknown,
    read: (candidate: JsonRecord) => T | undefined,
    depth = 0
): T | undefined {
    if (depth > 12) {
        return undefined;
    }
    if (typeof value === 'string') {
        return value.startsWith('{') ? findInFrame(parseJson(value), read, depth + 1) : undefined;
    }
    if (typeof value !== 'object' || value === null) {
        return undefined;
    }
    const found = Array.isArray(value) ? undefined : read(value as JsonRecord);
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

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text);
    }
    catch {
        return undefined;
    }
}

function readPose(candidate: JsonRecord): ObservedPose | undefined {
    const pose = candidate['pose'];
    return typeof pose === 'object' && pose !== null && 'position' in pose && 'rotation' in pose
        ? pose as ObservedPose
        : undefined;
}

function readSnapshot(candidate: JsonRecord): ObservedSnapshot | undefined {
    return Array.isArray(candidate['pickups']) && typeof candidate['sentAtEpochMs'] === 'number'
        ? candidate as unknown as ObservedSnapshot
        : undefined;
}

// Runs in the page: the init script carries its source beside `observeRtcChannels` and `toRtcFrameText`.
function installArenaRtcFrameTexts(marks: { pose: string; snapshot: string; }): void {
    const texts: ArenaFrameTexts = { pose: undefined, snapshot: undefined };
    Object.assign(window, { __arenaFrameTexts: texts });
    observeRtcChannels((_channel: RTCDataChannel, direction: 'sent' | 'received', payload: RtcFramePayload) => {
        const text = toRtcFrameText(payload);
        if (direction === 'sent' && text?.includes(marks.pose)) {
            texts.pose = text;
        }
        if (direction === 'received' && text?.includes(marks.snapshot)) {
            texts.snapshot = text;
        }
    });
}

function newest<T extends { readonly sentAtEpochMs: number; }>(candidates: readonly (T | undefined)[]): T | undefined {
    return candidates.reduce<T | undefined>(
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
 * steers by what the page itself puts on the wire: the pose it last sent and the arena snapshot it last received,
 * over RTC or the WebSocket, whichever carried the newer one.
 */
export class ArenaPickupWalk {
    private readonly page: Page;
    private readonly webSocketTexts: ArenaFrameTexts = { pose: undefined, snapshot: undefined };
    private readonly heldKeys = new Set<WalkKey>();

    private constructor(page: Page) {
        this.page = page;
        page.on('websocket', (socket) => {
            socket.on('framesent', ({ payload }) => {
                const text = payload.toString();
                this.webSocketTexts.pose = text.includes(POSE_MARK) ? text : this.webSocketTexts.pose;
            });
            socket.on('framereceived', ({ payload }) => {
                const text = payload.toString();
                this.webSocketTexts.snapshot = text.includes(SNAPSHOT_MARK) ? text : this.webSocketTexts.snapshot;
            });
        });
    }

    /** Must run before the page loads the app, whose data channels it observes from their creation. */
    public static async observe(page: Page): Promise<ArenaPickupWalk> {
        await page.addInitScript({
            content: [
                toRtcFrameText.toString(),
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
                pose = newest([rtc.pose, this.webSocketTexts.pose].map((text) => findInFrame(text, readPose)));
                target = this.resolveTarget(pose, rtc.snapshot) ?? target;
                await this.hold(pose === undefined ? [] : toWalkKeys(pose, target));
                await this.page.waitForTimeout(40);
            }
        }
        finally {
            await this.hold([]);
        }
    }

    private async readRtcFrameTexts(): Promise<ArenaFrameTexts> {
        return await this.page.evaluate(() => {
            const texts = (window as Window & { __arenaFrameTexts?: ArenaFrameTexts; }).__arenaFrameTexts;
            return { pose: texts?.pose, snapshot: texts?.snapshot };
        });
    }

    /** The nearest pickup nobody has taken and that has not expired, from the newer of the two carriers' snapshots. */
    private resolveTarget(pose: ObservedPose | undefined, rtcSnapshot: string | undefined): Vec3 | undefined {
        const snapshot = newest(
            [rtcSnapshot, this.webSocketTexts.snapshot].map((text) => findInFrame(text, readSnapshot))
        );
        if (pose === undefined || snapshot === undefined) {
            return undefined;
        }
        const now = Date.now();
        return snapshot.pickups
            .filter((pickup) => pickup.pickedBySessionId === undefined && pickup.expiresAtEpochMs > now)
            .sort((left, right) => distance(pose.position, left.position) - distance(pose.position, right.position))[0]
            ?.position;
    }

    private async hold(keys: readonly WalkKey[]): Promise<void> {
        for (const key of WALK_KEYS) {
            if (keys.includes(key) && !this.heldKeys.has(key)) {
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
