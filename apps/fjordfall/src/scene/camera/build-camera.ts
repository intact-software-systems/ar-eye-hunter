import * as THREE from 'three';

import type { Terrain } from '../../terrain/landscapes.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import {
    clearFocusYaws,
    computePreviewBounds,
    fitFrame,
    fitPerspective
} from './camera-fit.ts';
import {
    computeDrawingFrame,
    computeObjectFocus,
    computePan,
    direction,
    frameBounds,
    overview,
    perspectiveView,
    quarter,
    signedTurn,
    type CameraView
} from './camera-framing.ts';
import { CameraPoses, type CameraPose } from './camera-poses.ts';
import { captureCamera } from './capture-camera.ts';

export namespace BuildCamera {
    export interface Workspace {
        readonly worldId: string;
        readonly room?: string;
        readonly purpose?: 'placement' | 'target' | 'motion';
        readonly mode: 'Create' | 'Build';
        readonly item?: WorldObject;
        readonly floor?: number;
        readonly cove?: boolean;
        readonly terrain?: Terrain;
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
    private placement = false;
    private terrain?: Terrain;
    private fixedInspection = false;
    private companions?: BuildCamera.Workspace['companions'];
    private bounds?: ReturnType<typeof frameBounds>;
    private mode: 'Create' | 'Build' = 'Build';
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
    get terrainPlacement() {
        return this.placement && !this.cove;
    }
    get angles() {
        const front = this.item ? (this.item.turns + this.item.forward) * quarter + Math.PI : 0;
        return { yaw: signedTurn(this.yaw - front), elevation: this.elevation };
    }
    open(workspace: BuildCamera.Workspace): 'fresh' | 'restored' | 'unchanged' {
        const { mode, purpose, item, floor = 0 } = workspace;
        const leavingCovePlacement = this.cove && this.placement && this.item?.id === item?.id;
        this.companions = workspace.companions;
        this.cove = !!workspace.cove;
        this.placement = purpose === 'placement';
        this.terrain = workspace.terrain;
        const pose = this.poses.open(workspace);
        if (pose === 'unchanged') {
            this.refresh(item, floor);
            this.resize();
            return 'unchanged';
        }
        this.mode = mode;
        this.fixedInspection = false;
        this.item = item;
        this.floor = floor;
        this.start = undefined;
        this.revealing = false;
        if (purpose === 'motion' && item) {
            // Each move has its own extent. Never restore or save a preview as an editing pose.
            const size = computePreviewBounds(item);
            this.bounds = { ...size, x: item.x, y: floor + size.bottom + size.height / 2, z: item.z };
            this.snap('3D');
            return 'fresh';
        }
        if (pose) {
            this.restorePose(pose, leavingCovePlacement);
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
    private restorePose(pose: CameraPose, leavingCovePlacement = false) {
        const item = pose.framing === 'object' ? this.item : undefined;
        // A raised creation may no longer need the reverse view around a neighbour.
        // Object poses store the pan relative to the creation's center.
        const recheck = leavingCovePlacement || (this.terrain && pose.zoom === 1);
        if (
            item && this.mode === 'Build' && recheck && !this.placement &&
            pose.view === '3D' && pose.x === 0 && pose.y === 0 && pose.z === 0
        ) {
            this.focus(item, this.floor, pose.zoom);
            return;
        }
        this.bounds = item && frameBounds(item, this.floor, this.companions);
        this.view = pose.view;
        this.yaw = pose.yaw;
        this.elevation = pose.elevation;
        this.zoom = pose.zoom;
        this.distance = pose.distance;
        this.mapVisible = pose.framing === 'map';
        this.center.set(pose.x, pose.y, pose.z);
        if (this.bounds) {
            this.center.add(this.bounds);
        }
        this.resize();
    }
    private refresh(item: WorldObject | undefined, floor: number) {
        const previous = this.item;
        if (!item || !previous) {
            return;
        }
        const frame = computeDrawingFrame({
            previous,
            item,
            floor,
            previousFloor: this.floor,
            companions: this.companions,
            bounds: this.bounds,
            center: this.center,
            fixed: this.fixedInspection,
            terrainLens: this.terrainPlacement && !this.mapVisible ? this.camera : undefined,
            elevation: this.elevation,
            yaw: this.yaw,
            view: this.view
        });
        this.item = item;
        this.floor = floor;
        this.bounds = frame.bounds;
        this.center.copy(frame.center);
        this.view = frame.view;
        if (frame.poseChanged) {
            this.flush();
        }
    }
    flush() {
        this.poses.save(this.capture());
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
        this.center.add(computePan({
            dx,
            dy,
            height,
            camera: this.camera,
            mode: this.mode,
            distance: this.distance,
            elevation: this.elevation,
            yaw: this.yaw
        }));
        this.mapVisible = false;
        this.project();
        this.flush();
    }
    releaseFrame() {
        if (!this.placement) {
            return;
        }
        if (this.camera === this.parallel) {
            this.fixedInspection = true;
            return;
        }
        this.bounds = undefined;
        if (this.terrainPlacement) {
            this.mapVisible = false;
        }
        this.view = 'Free';
    }
    focus(item: WorldObject | undefined, floor = 0, restoredZoom?: number) {
        this.fixedInspection = false;
        if (item) {
            this.item = item;
            this.floor = floor;
            this.bounds = frameBounds(item, floor, this.companions);
            const focus = computeObjectFocus({
                item,
                placement: this.placement,
                cove: this.cove,
                terrain: this.mode === 'Build' ? this.terrain : undefined,
                companions: this.companions,
                bounds: this.bounds,
                aspect: this.perspective.aspect
            });
            this.mapVisible = false;
            this.center.set(this.bounds.x, this.bounds.y, this.bounds.z);
            this.view = focus.view;
            this.yaw = focus.yaw;
            this.elevation = focus.elevation;
            this.zoom = restoredZoom ?? focus.zoom;
            this.project();
            this.flush();
            return;
        }
        this.bounds = undefined;
        this.view = 'Free';
        const map = overview(this.perspective.aspect, this.terrainPlacement ? this.item : undefined, this.floor);
        this.center.set(map.x, map.y, map.z);
        this.yaw = 0;
        this.elevation = map.elevation;
        this.distance = map.distance;
        this.mapVisible = true;
        this.project();
        this.flush();
    }
    get selectionView() {
        if (this.view !== '3D' || !this.bounds || !this.item || !this.center.equals(this.bounds)) {
            return;
        }
        return {
            item: this.item,
            yaw: this.yaw,
            alternatives: clearFocusYaws({
                yaw: signedTurn(this.yaw + Math.PI),
                elevation: this.elevation,
                zoom: this.zoom,
                bounds: this.bounds,
                aspect: this.perspective.aspect,
                terrain: this.terrain
            })
        };
    }
    previewYaw(yaw: number) {
        this.yaw = yaw;
        this.project();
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
        this.fixedInspection = false;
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
        if (!rotate && zoom === 1) {
            this.project();
            return;
        }
        if (rotate) {
            this.fixedInspection = false;
            this.view = 'Free';
            const lower = this.mode === 'Create' ? -quarter : 0.07;
            this.elevation = THREE.MathUtils.clamp(this.elevation + vertical, lower, quarter);
            this.yaw += horizontal;
        }
        this.mapVisible = false;
        this.zoom = THREE.MathUtils.clamp(this.zoom * zoom, 0.05, 30);
        this.distance = THREE.MathUtils.clamp(this.distance * zoom, 0.3, 210);
        this.project();
        this.flush();
    }
    private fitLens(camera: THREE.PerspectiveCamera | THREE.OrthographicCamera) {
        if (!this.bounds) {
            return this.elevation;
        }
        const aspect = this.perspective.aspect;
        const projection = { yaw: this.yaw, elevation: this.elevation, aspect };
        if (camera instanceof THREE.OrthographicCamera) {
            const fit = fitFrame(this.bounds, projection);
            camera.top = fit.halfHeight * this.zoom;
            camera.bottom = -camera.top;
            camera.right = camera.top * aspect;
            camera.left = -camera.right;
            camera.updateProjectionMatrix();
            this.distance = 15;
            return this.elevation;
        }
        const fit = fitPerspective(this.bounds, {
            ...projection,
            zoom: this.zoom,
            center: this.center,
            cove: this.cove,
            floor: this.floor
        });
        this.distance = fit.distance;
        return fit.elevation;
    }
    private project() {
        const camera = this.camera;
        const elevation = this.fitLens(camera);
        camera.rotation.set(-elevation, this.yaw, 0, 'YXZ');
        camera.position.set(0, 0, this.distance).applyQuaternion(camera.quaternion).add(this.center);
        camera.updateMatrixWorld();
    }
}
