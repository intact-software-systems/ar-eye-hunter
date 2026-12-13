import * as THREE from 'three';

import { COVE_GROUND } from '../world/cove.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import {
    cameraBounds,
    fitFrame,
    tangent
} from './camera-fit.ts';
import { CameraPoses } from './camera-poses.ts';

export const cameraViews = [
    '3D',
    'Front',
    'Right',
    'Back',
    'Left',
    'Top',
    'Bottom',
    'Front top right',
    'Front top left',
    'Back top right',
    'Back top left',
    'Front bottom right',
    'Front bottom left',
    'Back bottom right',
    'Back bottom left'
] as const;
export type CameraView = typeof cameraViews[number];

const quarter = Math.PI / 2;

function signedTurn(angle: number) {
    return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function direction(view: CameraView, item: WorldObject) {
    const illustrated = item.turns * quarter;
    if (view === '3D') {
        return { yaw: illustrated + 0.48, elevation: 0.33 };
    }
    const front = illustrated + item.forward * quarter + Math.PI;
    const right = view.toLowerCase().includes('right') ? 1 : view.toLowerCase().includes('left') ? -1 : 0;
    const back = view.startsWith('Back') ? -1 : view.startsWith('Front') ? 1 : 0;
    const up = view.toLowerCase().includes('top') ? 1 : view.toLowerCase().includes('bottom') ? -1 : 0;
    return { yaw: front + Math.atan2(right, back), elevation: Math.atan2(up, Math.hypot(right, back)) };
}

export namespace BuildCamera {
    export interface Workspace {
        readonly worldId: string;
        readonly room?: string;
        readonly purpose?: 'placement' | 'target';
        readonly mode: 'Create' | 'Build';
        readonly item?: WorldObject;
        readonly floor?: number;
    }
}

export class BuildCamera {
    private readonly perspective: THREE.PerspectiveCamera;
    private readonly parallel = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 300);
    readonly center = new THREE.Vector3(0, 0, 3);
    private yaw = 0;
    private elevation = 0.63;
    private distance = 15;
    private zoom = 1;
    private mapVisible = false;
    private item?: WorldObject;
    private floor = 0;
    private bounds?: ReturnType<typeof cameraBounds>;
    private mode: 'Create' | 'Build' = 'Build';
    private key = '';
    private readonly poses: CameraPoses;
    private start?: { yaw: number; elevation: number; };
    private revealing = false;
    view: CameraView | 'Free' = 'Free';

    constructor(camera: THREE.PerspectiveCamera, storage?: Pick<Storage, 'getItem' | 'setItem'>) {
        this.perspective = camera;
        this.poses = new CameraPoses(storage);
    }
    get camera() {
        return this.view === 'Free' || this.view === '3D' ? this.perspective : this.parallel;
    }
    get angles() {
        const front = this.item ? (this.item.turns + this.item.forward) * quarter + Math.PI : 0;
        return { yaw: signedTurn(this.yaw - front), elevation: this.elevation };
    }
    open(workspace: BuildCamera.Workspace): 'fresh' | 'restored' | 'unchanged' {
        const { mode, worldId, room, purpose, item, floor = 0 } = workspace;
        const key = 'fjordfall.camera.v1.' + JSON.stringify([worldId, room, mode, purpose, item?.id]);
        if (key === this.key) {
            this.refresh(item, floor);
            this.resize();
            return 'unchanged';
        }
        this.key = key;
        this.mode = mode;
        this.item = item;
        this.floor = floor;
        this.start = undefined;
        this.revealing = false;
        const pose = this.poses.read(key, cameraViews);
        if (pose && (item || pose.framing !== 'object')) {
            this.bounds = pose.framing === 'object' && item ? cameraBounds(item) : undefined;
            this.view = pose.view;
            this.yaw = pose.yaw;
            this.elevation = pose.elevation;
            this.zoom = pose.zoom;
            this.distance = pose.distance;
            this.mapVisible = pose.framing === 'map';
            this.center.set(pose.x, pose.y, pose.z);
            if (this.bounds && item) {
                this.center.add(new THREE.Vector3(item.x, floor + this.bounds.height / 2, item.z));
            }
            this.resize();
            return 'restored';
        }
        if (item) {
            this.focus(item, floor);
        }
        else {
            this.mapVisible = false;
            this.bounds = undefined;
            this.center.set(0, 0, 3);
            this.view = 'Free';
            this.yaw = 0;
            this.elevation = 0.63;
            this.distance = 15;
            this.zoom = 1;
            this.project();
        }
        return 'fresh';
    }
    private refresh(item: WorldObject | undefined, floor: number) {
        const previous = this.item;
        if (!item || !previous) {
            return;
        }
        if (this.bounds) {
            const size = previous.sketch === item.sketch && previous.turns === item.turns
                ? this.bounds
                : cameraBounds(item);
            this.center.x += item.x - previous.x;
            this.center.y += floor - this.floor + (size.height - this.bounds.height) / 2;
            this.center.z += item.z - previous.z;
            this.bounds = size;
        }
        this.item = item;
        this.floor = floor;
        if (
            (previous.forward !== item.forward || previous.turns !== item.turns) && this.view !== 'Free' &&
            this.view !== '3D'
        ) {
            for (const name of cameraViews) {
                const face = direction(name, item);
                if (face.elevation === this.elevation && Math.abs(signedTurn(face.yaw - this.yaw)) < 1e-8) {
                    this.view = name;
                    break;
                }
            }
            this.flush();
        }
    }
    flush() {
        if (!this.key) {
            return;
        }
        const center = this.center.clone();
        if (this.bounds && this.item) {
            center.sub(new THREE.Vector3(this.item.x, this.floor + this.bounds.height / 2, this.item.z));
        }
        // A named view can keep its screen orientation when forward changes. Only an unfinished
        // transition needs the target angles instead of the actual ones.
        const angles = (this.start || this.revealing) && this.item && this.view !== 'Free'
            ? direction(this.view, this.item)
            : undefined;
        this.poses.write(this.key, {
            view: this.view,
            framing: this.mapVisible ? 'map' : this.bounds ? 'object' : 'world',
            x: center.x,
            y: center.y,
            z: center.z,
            yaw: angles?.yaw ?? this.yaw,
            elevation: angles?.elevation ?? this.elevation,
            distance: this.distance,
            zoom: this.zoom
        });
    }
    resize() {
        if (this.mapVisible) {
            this.focus(undefined);
        }
        else {
            this.project();
        }
    }
    pan(dx: number, dy: number, height: number) {
        const halfHeight = this.camera === this.parallel ? this.parallel.top : this.distance * tangent;
        const scale = 2 * halfHeight / height;
        if (this.mode === 'Build' && this.camera !== this.parallel) {
            const right = -dx * scale;
            const back = -dy * scale / Math.sin(this.elevation);
            this.center.x += right * Math.cos(this.yaw) + back * Math.sin(this.yaw);
            this.center.z += back * Math.cos(this.yaw) - right * Math.sin(this.yaw);
        }
        else {
            this.center.add(new THREE.Vector3(-dx * scale, dy * scale, 0).applyQuaternion(this.camera.quaternion));
        }
        this.mapVisible = false;
        this.project();
        this.flush();
    }
    releaseFrame() {
        if (this.mode === 'Build' && this.camera === this.perspective) {
            this.bounds = undefined;
            this.view = 'Free';
        }
    }
    focus(item: WorldObject | undefined, floor = 0) {
        if (item) {
            this.item = item;
            this.floor = floor;
            this.bounds = cameraBounds(item);
            this.snap('3D');
            return;
        }
        this.bounds = undefined;
        this.view = 'Free';
        const [near, , far] = COVE_GROUND;
        const halfLength = (near.maxZ - far.minZ) / 2;
        const halfWidth = (near.maxX - near.minX) / 2;
        this.center.set(0, 0, near.maxZ - halfLength);
        this.yaw = 0;
        this.elevation = 1.43;
        const visibleRadius = Math.max(halfLength, halfWidth / this.perspective.aspect);
        this.distance = halfLength * Math.cos(this.elevation) + visibleRadius * 1.14 / tangent;
        this.mapVisible = true;
        this.project();
        this.flush();
    }
    reveal(progress: number) {
        if (!this.item) {
            return;
        }
        this.revealing = progress < 1;
        this.yaw = this.item.turns * quarter + 0.48 * progress;
        this.elevation = 0.33 * progress;
        this.project();
    }
    snap(view: CameraView, progress = 1) {
        if (!this.item) {
            return;
        }
        const start = this.start ?? { yaw: this.yaw, elevation: this.elevation };
        this.bounds ??= cameraBounds(this.item);
        this.view = view;
        this.mapVisible = false;
        this.zoom = 1;
        this.center.set(this.item.x, this.floor + this.bounds.height / 2, this.item.z);
        const angles = direction(view, this.item);
        this.yaw = angles.yaw;
        this.elevation = angles.elevation;
        if (!this.start || progress === 1) {
            this.flush();
        }
        this.start = progress < 1 ? start : undefined;
        if (progress < 1) {
            this.yaw = start.yaw + signedTurn(angles.yaw - start.yaw) * progress;
            this.elevation = start.elevation + (angles.elevation - start.elevation) * progress;
        }
        this.project();
    }
    orbit(horizontal: number, vertical: number, zoom: number) {
        if (horizontal || vertical) {
            this.view = 'Free';
            const lower = this.mode === 'Create' ? -quarter : 0.07;
            this.elevation = THREE.MathUtils.clamp(this.elevation + vertical, lower, quarter);
            this.yaw += horizontal;
        }
        if (horizontal || vertical || zoom !== 1) {
            this.mapVisible = false;
            this.zoom = THREE.MathUtils.clamp(this.zoom * zoom, 0.05, 30);
            this.distance = THREE.MathUtils.clamp(this.distance * zoom, 0.3, 210);
        }
        this.project();
        if (horizontal || vertical || zoom !== 1) {
            this.flush();
        }
    }
    private project() {
        const camera = this.camera;
        if (this.bounds) {
            const aspect = this.perspective.aspect;
            const fit = fitFrame(this.bounds, { yaw: this.yaw, elevation: this.elevation, aspect });
            if (camera instanceof THREE.OrthographicCamera) {
                camera.top = fit.halfHeight * this.zoom;
                camera.bottom = -camera.top;
                camera.right = camera.top * aspect;
                camera.left = -camera.right;
                camera.updateProjectionMatrix();
                this.distance = 15;
            }
            else {
                this.distance = Math.min(210, fit.minimum + (fit.distance - fit.minimum) * this.zoom);
            }
        }
        camera.rotation.set(-this.elevation, this.yaw, 0, 'YXZ');
        camera.position.set(0, 0, this.distance).applyQuaternion(camera.quaternion).add(this.center);
        camera.updateMatrixWorld();
    }
}
