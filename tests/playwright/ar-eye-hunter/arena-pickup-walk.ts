import type { Page } from '@playwright/test';

import { pickPickupAnchor } from '../../../packages/ar-eye-hunter/arena-layout.ts';
import { createInitialArenaState } from '../../../packages/ar-eye-hunter/simulation.ts';
import { observeRtcChannels } from '../observe-rtc-channels.ts';
import { toFrameText, type FramePayload } from '../page-frame.ts';
import {
    findInFrame,
    isJsonObject,
    type JsonObject,
    type JsonValue
} from './director-frame-capture.ts';

type Vec3 = readonly [number, number, number];

interface ObservedPose {
    readonly position: Vec3;
    /** Pitch, yaw, roll. */
    readonly rotation: Vec3;
    readonly seq: number;
    readonly sentAtEpochMs: number;
}

/** The newest pose the page's data channels sent, undecoded. */
interface SentPoseText {
    pose: string | undefined;
}

const NEW_ARENA = createInitialArenaState(undefined, 0);
/**
 * Where the second weapon of every new arena drops, and several after it: 45 units from where a guest starts. A walk
 * after each new drop instead can miss them all, because a slowly drawn page walks 1 unit a second and a drop lies 12 s.
 */
export const PICKUP_WALK_PLACE: Vec3 = pickPickupAnchor(NEW_ARENA.layout, NEW_ARENA.seed, 1).position;

const POSE_MARK = 'player-pose-intent';
/** Half the horizontal reach of a pickup, so a stop inside it on both axes stands on the pickup. */
const ARRIVAL_DISTANCE = 0.5;
const SPRINT_DISTANCE = 8;
const WALK_KEYS = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft'] as const;

type WalkKey = typeof WALK_KEYS[number];

function isObservedPose(value: JsonValue | undefined): value is JsonObject & ObservedPose {
    return isJsonObject(value) && 'position' in value && 'rotation' in value;
}

function readPose(candidate: JsonObject): ObservedPose | undefined {
    const pose = candidate['pose'];
    return isObservedPose(pose) ? pose : undefined;
}

// Runs in the page: the init script carries its source beside `observeRtcChannels` and `toFrameText`.
function installSentPoseText(poseMark: string): void {
    const sent: SentPoseText = { pose: undefined };
    Object.assign(window, { __arenaSentPose: sent });
    observeRtcChannels((_channel: RTCDataChannel, direction: 'sent' | 'received', payload: FramePayload) => {
        const text = toFrameText(payload);
        if (direction === 'sent' && text?.includes(poseMark)) {
            sent.pose = text;
        }
    });
}

/** The keys that move a player at `pose` toward `target`: forward is `[sin yaw, cos yaw]`, right `[cos yaw, -sin yaw]`. */
export function toWalkKeys(pose: ObservedPose, target: Vec3): readonly WalkKey[] {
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
 * Walks one player's avatar to a place where pickups drop, with the keyboard a human uses. The page draws to a canvas,
 * so the walk steers by the pose the page itself last sent, which goes to the director over RTC alone.
 */
export class ArenaPickupWalk {
    private readonly page: Page;
    private readonly heldKeys = new Set<WalkKey>();

    private constructor(page: Page) {
        this.page = page;
    }

    /** Must run before the page loads the app, whose data channels it observes from their creation. */
    public static async observe(page: Page): Promise<ArenaPickupWalk> {
        await page.addInitScript({
            content: [
                toFrameText.toString(),
                observeRtcChannels.toString(),
                `(${installSentPoseText.toString()})(${JSON.stringify(POSE_MARK)});`
            ].join(';\n')
        });
        return new ArenaPickupWalk(page);
    }

    /** Walks to the pickup place, and waits there for the drops that come, until `taken` holds. */
    public async walkUntil(taken: () => Promise<boolean>, timeoutMs: number): Promise<void> {
        const deadline = Date.now() + timeoutMs;
        let pose: ObservedPose | undefined;
        try {
            while (!(await taken())) {
                if (Date.now() > deadline) {
                    throw new Error(
                        `The player took no pickup in ${timeoutMs} ms: its last sent pose is at ` +
                            `${JSON.stringify(pose?.position)}, sequence ${pose?.seq}, walking to ${
                                JSON.stringify(PICKUP_WALK_PLACE)
                            }.`
                    );
                }
                pose = findInFrame(await this.readSentPoseText(), readPose);
                await this.hold(pose === undefined ? [] : toWalkKeys(pose, PICKUP_WALK_PLACE));
                await this.page.waitForTimeout(40);
            }
        }
        finally {
            await this.hold([]);
        }
    }

    private async readSentPoseText(): Promise<string | undefined> {
        return await this.page.evaluate(() =>
            (window as Window & { __arenaSentPose?: SentPoseText; }).__arenaSentPose?.pose
        );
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
