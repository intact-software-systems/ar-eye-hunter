import type { Page } from '@playwright/test';

import { toALJsonText } from '../../../packages/shared-test/shared/to-al-json-text.ts';
import { findInFrame, isJsonObject, type JsonObject, type JsonValue } from './director-frame-capture.ts';

type Vec3 = readonly [number, number, number];

/** One player's pose as a pose frame states it. */
export interface DirectorFramePose {
    readonly username: string;
    readonly position: Vec3;
    readonly vitals: { readonly health: number; };
}

/** What a pose frame's message declares of its own delivery. */
export interface PoseFrameDelivery {
    readonly topicId: string;
    readonly resourceId: string | undefined;
    readonly reliability: string;
    readonly ack: string;
    readonly durability: string | undefined;
    readonly supersedence: string | undefined;
    readonly lifetimeMs: number;
}

/** The director's frame of every player's newest pose, as one WebSocket frame brought it to the page. */
export interface DirectorPoseFrameArrival {
    readonly atEpochMs: number;
    readonly poses: readonly DirectorFramePose[];
    readonly delivery: PoseFrameDelivery;
    /** The stream of which this message is the newest value; undefined when the message supersedes none. */
    readonly stream: string | undefined;
}

interface PoseFrameMessage {
    readonly id: { readonly ts: number; };
    readonly route: { readonly topicId: string; readonly resourceId?: string; };
    readonly constraints: { readonly expiresAtMs: number; };
    readonly qos?: {
        readonly durability?: { readonly algo: string; };
        readonly supersedence?: { readonly algo: string; readonly opts?: { readonly supersedenceKey?: string; }; };
    };
    readonly delivery: { readonly reliability: string; readonly ack: string; };
}

const POSE_FRAME_MARK = 'director-pose-frame';

function isDirectorFramePose(value: JsonValue): value is JsonObject & DirectorFramePose {
    return isJsonObject(value) && typeof value['username'] === 'string' && Array.isArray(value['position']) &&
        isJsonObject(value['vitals']);
}

function readFramePoses(candidate: JsonObject): readonly DirectorFramePose[] | undefined {
    const poses = candidate['poses'];
    return candidate['kind'] === POSE_FRAME_MARK && Array.isArray(poses)
        ? poses.filter(isDirectorFramePose)
        : undefined;
}

function toDirectorPoseFrameArrival(text: string): DirectorPoseFrameArrival {
    const message: PoseFrameMessage = JSON.parse(text);
    return {
        atEpochMs: Date.now(),
        poses: findInFrame(text, readFramePoses) ?? [],
        delivery: {
            topicId: message.route.topicId,
            resourceId: message.route.resourceId,
            reliability: message.delivery.reliability,
            ack: message.delivery.ack,
            durability: message.qos?.durability?.algo,
            supersedence: message.qos?.supersedence?.algo,
            lifetimeMs: message.constraints.expiresAtMs - message.id.ts
        },
        stream: message.qos?.supersedence?.opts?.supersedenceKey
    };
}

/** Every pose frame the page's WebSocket receives from now on, in order. Call it before the page loads the app. */
export function observeDirectorPoseFrames(page: Page): readonly DirectorPoseFrameArrival[] {
    const arrivals: DirectorPoseFrameArrival[] = [];
    page.on('websocket', (socket) => {
        socket.on('framereceived', ({ payload }) => {
            const text = toALJsonText(payload.toString());
            if (text.includes(POSE_FRAME_MARK)) {
                arrivals.push(toDirectorPoseFrameArrival(text));
            }
        });
    });
    return arrivals;
}
