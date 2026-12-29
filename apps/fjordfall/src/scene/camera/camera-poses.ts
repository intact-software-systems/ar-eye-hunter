import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { BuildCamera } from './build-camera.ts';
import {
    cameraViews,
    perspectiveView,
    type CameraView
} from './camera-framing.ts';

function workspaceKey({ worldId, room, mode, purpose, item, companions = [] }: BuildCamera.Workspace) {
    return 'fjordfall.camera.v1.' +
        JSON.stringify([worldId, room, mode, purpose, item?.id, ...companions.map((member) => member.item.id)]);
}

export interface CameraPose {
    readonly view: CameraView | 'Free';
    readonly framing: 'object' | 'map' | 'world';
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly yaw: number;
    readonly elevation: number;
    readonly zoom: number;
    readonly distance: number;
}

// Object poses store pan relative to the creation. Only an automatic, centered
// Build view should reconsider obstructions when the workspace opens.
export function shouldRefocus(workspace: BuildCamera.Workspace, pose: CameraPose, leavingCovePlacement: boolean) {
    return workspace.mode === 'Build' && workspace.purpose !== 'placement' &&
        pose.framing === 'object' && pose.view === '3D' && pose.x === 0 && pose.y === 0 && pose.z === 0 &&
        (leavingCovePlacement || (!!workspace.terrain && pose.zoom === 1));
}

function inRange(n: ApiJsonValue, min: number, max: number) {
    return typeof n === 'number' && n >= min && n <= max;
}

function isPose(pose: ApiJsonValue, views: readonly CameraView[]): pose is CameraPose & ApiJsonValue {
    return isApiJsonObject(pose) && (pose.view === 'Free' || views.some((name) => name === pose.view)) &&
        (pose.framing === 'object' || (pose.view === 'Free' && (pose.framing === 'world' || pose.framing === 'map'))) &&
        inRange(pose.x, -2000, 2000) && inRange(pose.y, -2000, 2000) && inRange(pose.z, -2000, 2000) &&
        inRange(pose.yaw, -10000, 10000) && inRange(pose.elevation, -Math.PI / 2, Math.PI / 2) &&
        inRange(pose.zoom, 0.05, 30) && inRange(pose.distance, 0.05, 300);
}

// These view preferences are tab-local. A disabled or full session store must not stop navigation.
export class CameraPoses {
    private key?: string;
    private inspectionKey?: string;
    private readonly memory = new Map<string, CameraPose>();
    private readonly storage?: Pick<Storage, 'getItem' | 'setItem'>;
    constructor(storage?: Pick<Storage, 'getItem' | 'setItem'>) {
        try {
            this.storage = storage ?? (typeof window === 'undefined' ? undefined : window.sessionStorage);
        }
        catch {
            this.storage = undefined;
        }
    }
    open(workspace: BuildCamera.Workspace) {
        const key = workspaceKey(workspace);
        if (this.key === key) {
            return 'unchanged' as const;
        }
        this.inspectionKey = workspace.purpose === 'placement' ? key + '.perspective' : undefined;
        this.key = workspace.purpose === 'motion' && workspace.item ? undefined : key;
        if (this.key) {
            const pose = this.read(this.key);
            if (workspace.item || pose?.framing !== 'object') {
                return pose;
            }
        }
    }
    save(pose: CameraPose) {
        if (this.key) {
            this.write(this.key, pose);
        }
    }

    beginInspection(view: CameraView, from: CameraPose['view'], capture: () => CameraPose) {
        if (!this.inspectionKey) {
            return;
        }
        const perspective = perspectiveView(from);
        if (view === '3D' && !perspective) {
            return this.read(this.inspectionKey);
        }
        if (view !== '3D' && perspective) {
            const current = capture();
            if (current.framing !== 'map') {
                this.write(this.inspectionKey, current);
            }
        }
    }

    private read(key: string) {
        const saved = this.memory.get(key);
        if (saved) {
            return saved;
        }
        try {
            const text = this.storage?.getItem(key);
            if (text && text.length < 1024) {
                const value: ApiJsonValue = JSON.parse(text);
                return isPose(value, cameraViews) ? value : undefined;
            }
        }
        catch {
            return;
        }
    }
    private write(key: string, pose: CameraPose) {
        this.memory.set(key, pose);
        try {
            this.storage?.setItem(key, JSON.stringify(pose));
        }
        catch {
            // The in-memory pose remains usable until the stage unmounts.
        }
    }
}
