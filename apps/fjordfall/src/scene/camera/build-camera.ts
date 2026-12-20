import * as THREE from 'three';

import {
    direction,
    followDrawing,
    frameBounds,
    matchingView,
    needsViewUpdate,
    perspectiveView,
    quarter,
    signedTurn,
    type CameraView
} from './camera-framing.ts';
import { captureCamera } from './capture-camera.ts';

import { COVE_GROUND } from '../../world/cove.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import {
    computePreviewBounds,
    fitFrame,
    fitPerspective,
    tangent
} from './camera-fit.ts';
import { CameraPoses, type CameraPose } from './camera-poses.ts';

function workspaceKey({ worldId, room, mode, purpose, item, companions = [] }: BuildCamera.Workspace) {
    return 'fjordfall.camera.v1.' +
        JSON.stringify([worldId, room, mode, purpose, item?.id, ...companions.map((member) => member.item.id)]);
}

export namespace BuildCamera {
    export interface Workspace {
        readonly worldId: string;
        readonly room?: string;
        readonly purpose?: 'placement' | 'target' | 'motion';
        readonly mode: 'Create' | 'Build';
        readonly item?: WorldObject;
        readonly floor?: number;
        readonly cove?: boolean;
        readonly companions?: readonly { item: WorldObject; floor: number; }[];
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
    private cove = false;
    private companions?: BuildCamera.Workspace['companions'];
    private bounds?: ReturnType<typeof frameBounds>;
    private mode: 'Create' | 'Build' = 'Build';
    private key = '';
    private readonly poses: CameraPoses;
    private start?: { yaw: number; elevation: number; previous?: CameraPose; };
    private revealing = false;
    view: CameraView | 'Free' = 'Free';

    constructor(camera: THREE.PerspectiveCamera, storage?: Pick<Storage, 'getItem' | 'setItem'>) {
        this.perspective = camera;
        this.poses = new CameraPoses(storage);
    }
    get camera() {
        return perspectiveView(this.view) ? this.perspective : this.parallel;
    }
    get angles() {
        const front = this.item ? (this.item.turns + this.item.forward) * quarter + Math.PI : 0;
        return { yaw: signedTurn(this.yaw - front), elevation: this.elevation };
    }
    open(workspace: BuildCamera.Workspace): 'fresh' | 'restored' | 'unchanged' {
        const { mode, purpose, item, floor = 0 } = workspace;
        this.companions = workspace.companions;
        this.cove = !!workspace.cove;
        const key = workspaceKey(workspace);
        if (key === this.key) {
            this.refresh(item, floor);
            this.resize();
            return 'unchanged';
        }
        this.key = key;
        this.poses.inspect(purpose === 'placement' ? key : undefined);
        this.mode = mode;
        this.item = item;
        this.floor = floor;
        this.start = undefined;
        this.revealing = false;
        if (purpose === 'motion' && item) {
            // Each move has its own extent. Never restore or save a preview as an editing pose.
            this.key = '';
            const size = computePreviewBounds(item);
            this.bounds = { ...size, x: item.x, y: floor + size.bottom + size.height / 2, z: item.z };
            this.snap('3D');
            return 'fresh';
        }
        const pose = this.poses.read(key);
        if (pose && (item || pose.framing !== 'object')) {
            this.restorePose(pose);
            return 'restored';
        }
        if (item) {
            this.focus(item, floor);
            return 'fresh';
        }
        this.mapVisible = false;
        this.bounds = undefined;
        this.center.set(0, 0, 3);
        this.view = 'Free';
        this.yaw = 0;
        this.elevation = 0.63;
        this.distance = 15;
        this.zoom = 1;
        this.project();
        return 'fresh';
    }
    private restorePose(pose: CameraPose) {
        this.bounds = pose.framing === 'object' && this.item
            ? frameBounds(this.item, this.floor, this.companions)
            : undefined;
        this.view = pose.view;
        this.yaw = pose.yaw;
        this.elevation = pose.elevation;
        this.zoom = pose.zoom;
        this.distance = pose.distance;
        this.mapVisible = pose.framing === 'map';
        this.center.set(pose.x, pose.y, pose.z);
        if (this.bounds) {
            this.center.add(new THREE.Vector3(this.bounds.x, this.bounds.y, this.bounds.z));
        }
        this.resize();
    }
    private refresh(item: WorldObject | undefined, floor: number) {
        const previous = this.item;
        if (!item || !previous) {
            return;
        }
        this.bounds = followDrawing({
            previous,
            item,
            floor,
            previousFloor: this.floor,
            companions: this.companions,
            bounds: this.bounds,
            center: this.center
        });
        this.item = item;
        this.floor = floor;
        if (needsViewUpdate(previous, item, this.view)) {
            this.view = matchingView(item, this.elevation, this.yaw) ?? this.view;
            this.flush();
        }
    }
    flush() {
        if (!this.key) {
            return;
        }
        this.poses.write(this.key, this.capture());
    }
    private capture() {
        return captureCamera({
            center: this.center,
            bounds: this.bounds,
            item: this.item,
            transitioning: !!this.start || this.revealing,
            mapVisible: this.mapVisible,
            view: this.view,
            yaw: this.yaw,
            elevation: this.elevation,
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
            this.bounds = frameBounds(item, floor, this.companions);
            this.view = 'Free';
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
        const start = this.start ?? {
            yaw: this.yaw,
            elevation: this.elevation,
            previous: this.poses.beginInspection(view, this.view, () => this.capture())
        };
        if (start.previous) {
            this.restorePose(start.previous);
        }
        else {
            this.bounds ??= frameBounds(this.item, this.floor, this.companions);
            this.view = view;
            this.mapVisible = false;
            this.zoom = 1;
            this.center.set(this.bounds.x, this.bounds.y, this.bounds.z);
        }
        const angles = start.previous ?? direction(view, this.item, this.cove);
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
        const rotate = horizontal || vertical;
        const changed = rotate || zoom !== 1;
        if (rotate) {
            this.view = 'Free';
            const lower = this.mode === 'Create' ? -quarter : 0.07;
            this.elevation = THREE.MathUtils.clamp(this.elevation + vertical, lower, quarter);
            this.yaw += horizontal;
        }
        if (changed) {
            this.mapVisible = false;
            this.zoom = THREE.MathUtils.clamp(this.zoom * zoom, 0.05, 30);
            this.distance = THREE.MathUtils.clamp(this.distance * zoom, 0.3, 210);
        }
        this.project();
        if (changed) {
            this.flush();
        }
    }
    private project() {
        const camera = this.camera;
        let elevation = this.elevation;
        if (this.bounds) {
            const aspect = this.perspective.aspect;
            const projection = { yaw: this.yaw, elevation, aspect };
            if (camera instanceof THREE.OrthographicCamera) {
                const fit = fitFrame(this.bounds, projection);
                camera.top = fit.halfHeight * this.zoom;
                camera.bottom = -camera.top;
                camera.right = camera.top * aspect;
                camera.left = -camera.right;
                camera.updateProjectionMatrix();
                this.distance = 15;
            }
            else {
                const fit = fitPerspective(this.bounds, {
                    ...projection,
                    zoom: this.zoom,
                    center: this.center,
                    cove: this.cove,
                    floor: this.floor
                });
                this.distance = fit.distance;
                elevation = fit.elevation;
            }
        }
        camera.rotation.set(-elevation, this.yaw, 0, 'YXZ');
        camera.position.set(0, 0, this.distance).applyQuaternion(camera.quaternion).add(this.center);
        camera.updateMatrixWorld();
    }
}
