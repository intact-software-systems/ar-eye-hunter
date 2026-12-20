import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';

import {
    cameraViews,
    perspectiveView,
    type CameraView
} from './camera-framing.ts';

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
    inspect(workspace: string | undefined) {
        this.inspectionKey = workspace && workspace + '.perspective';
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

    read(key: string) {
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
    write(key: string, pose: CameraPose) {
        this.memory.set(key, pose);
        try {
            this.storage?.setItem(key, JSON.stringify(pose));
        }
        catch {
            // The in-memory pose remains usable until the stage unmounts.
        }
    }
}
