import * as THREE from 'three';
import { verticalFovDegrees } from '../play/nearest-interaction.ts';

import { computeSize, computeVolume, type SceneHit, type Sketch } from '../drawing/extrusion.ts';
import type { PlayFrame } from '../play/solo-play.ts';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { createLandscape } from './landscape/create-landscape.ts';
import { createAtlas, createVoxelMesh } from './voxel-mesh.ts';

interface DisplayObject {
    light: string;
    readonly sketch: Sketch;
    readonly surface: ReturnType<typeof createVoxelMesh>;
}
export class FjordScene {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly scene = new THREE.Scene();
    private readonly camera = new THREE.PerspectiveCamera(verticalFovDegrees, 1, 0.025, 300);
    private readonly selection = new THREE.Box3Helper(new THREE.Box3(), 0x50ffd2);
    private readonly objects = new Map<string, DisplayObject>();
    private readonly material = createAtlas();
    private readonly center = new THREE.Vector3(0, 0, 3);
    private yaw = 0;
    private elevation = 0.63;
    private distance = 15;
    private slowFrames = 0;
    private disposed = false;
    private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    constructor(canvas: HTMLCanvasElement) {
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
        try {
            this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
            createLandscape(this.scene);
            this.scene.add(this.selection);
            this.resize();
        }
        catch (error) {
            this.dispose();
            throw error;
        }
    }
    resize() {
        const { clientWidth, clientHeight } = this.renderer.domElement;
        if (!clientWidth || !clientHeight) {
            return;
        }
        this.renderer.setSize(clientWidth, clientHeight, false);
        this.camera.aspect = clientWidth / clientHeight;
        this.camera.updateProjectionMatrix();
    }
    show(objects: readonly WorldObject[], selected: string, invalid: boolean) {
        const current = new Map(objects.map((item) => [item.id, item]));
        for (const [id, entry] of this.objects) {
            if (entry.sketch !== current.get(id)?.sketch) {
                this.scene.remove(entry.surface.mesh);
                entry.surface.mesh.geometry.dispose();
                entry.surface.mesh.material.dispose();
                this.objects.delete(id);
            }
        }
        this.selection.visible = false;
        for (const item of objects) {
            const entry = this.objects.get(item.id) ?? this.add(item);
            entry.light = item.light;
            const mesh = entry.surface.mesh;
            mesh.position.set(item.x, 0, item.z);
            mesh.rotation.y = item.turns * Math.PI / 2;
            mesh.visible = true;
            mesh.material.emissive.setHex(0);
            mesh.updateMatrixWorld();
            if (selected === item.id) {
                this.selection.visible = true;
                this.selection.box.setFromObject(mesh).expandByScalar(0.025);
                if (this.selection.material instanceof THREE.LineBasicMaterial) {
                    this.selection.material.color.setHex(invalid ? 0xff523e : 0x50ffd2);
                }
            }
        }
        this.orbit(0, 0, 1);
    }
    private add(item: WorldObject) {
        const surface = createVoxelMesh(item.sketch, this.material.clone());
        this.scene.add(surface.mesh);
        const entry = { surface, light: item.light, sketch: item.sketch };
        this.objects.set(item.id, entry);
        return entry;
    }
    focus(item: WorldObject | undefined) {
        if (item) {
            const { width, height, depth } = computeSize(computeVolume(item.sketch));
            this.center.set(item.x, height / 2, item.z);
            this.yaw = 0.48 + item.turns * Math.PI / 2;
            this.elevation = 0.33;
            this.distance = Math.max(1.3, Math.max(width, depth, height) * 1.75 / Math.min(this.camera.aspect, 1));
        }
        else {
            this.center.set(0, 0, -10);
            this.yaw = 0;
            this.distance = 48;
            this.elevation = 1.28;
        }
        this.orbit(0, 0, 1);
    }
    orbit(horizontal: number, vertical: number, zoom: number) {
        this.elevation = THREE.MathUtils.clamp(this.elevation + vertical, 0.07, 1.53);
        this.yaw += horizontal;
        this.distance = THREE.MathUtils.clamp(this.distance * zoom, 0.3, 95);
        this.camera.position.setFromSphericalCoords(this.distance, Math.PI / 2 - this.elevation, this.yaw).add(
            this.center
        );
        this.camera.lookAt(this.center);
        this.draw();
    }
    private ray(point: GroundPoint) {
        const rect = this.renderer.domElement.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(
            new THREE.Vector2((point.x - rect.left) / rect.width * 2 - 1, 1 - (point.z - rect.top) / rect.height * 2),
            this.camera
        );
        return ray;
    }
    ground(point: GroundPoint): GroundPoint | undefined {
        const hit = this.ray(point).ray.intersectPlane(
            new THREE.Plane(new THREE.Vector3(0, 1, 0)),
            new THREE.Vector3()
        );
        if (hit) {
            return { x: Math.round(hit.x * 10) / 10, z: Math.round(hit.z * 10) / 10 };
        }
    }
    pick(point: GroundPoint): SceneHit | undefined {
        const ray = this.ray(point);
        let distance = Infinity;
        let result: SceneHit | undefined;
        for (const [id, { surface }] of this.objects) {
            const hit = ray.intersectObject(surface.mesh)[0];
            if (!hit || hit.faceIndex == null || hit.distance >= distance) {
                continue;
            }
            distance = hit.distance;
            const code = surface.faces[Math.floor(hit.faceIndex / 2)];
            result = { id, block: Math.floor(code / 6), face: code % 6 };
        }
        return result;
    }
    play(frame: PlayFrame, elapsed: number) {
        if (this.renderer.getPixelRatio() > 0.65) {
            this.slowFrames = elapsed > 0.04 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
            if (this.slowFrames >= 20) {
                this.renderer.setPixelRatio(Math.max(0.65, this.renderer.getPixelRatio() * 0.8));
                this.slowFrames = 0;
            }
        }
        this.selection.visible = false;
        const { x, y, z, yaw, pitch } = frame.camera;
        this.camera.position.set(x, y, z);
        this.camera.rotation.set(pitch, yaw, 0, 'YXZ');
        for (const pose of frame.poses) {
            const entry = this.objects.get(pose.id);
            if (!entry) {
                continue;
            }
            const mesh = entry.surface.mesh;
            mesh.visible = pose.id !== frame.occupied;
            mesh.position.set(pose.x, pose.y, pose.z);
            mesh.rotation.y = pose.yaw;
            mesh.material.emissive.set(pose.lit && !this.reducedMotion.matches ? entry.light : 0);
        }
        this.draw();
    }
    draw() {
        if (!this.disposed) {
            this.renderer.render(this.scene, this.camera);
        }
    }
    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        const textures = new Set<THREE.Texture>();
        if (this.material.map) {
            textures.add(this.material.map);
        }
        this.scene.traverse((node) => disposePart(node, textures));
        for (const texture of textures) {
            texture.dispose();
        }
        this.material.dispose();
        this.objects.clear();
        this.renderer.dispose();
    }
}
function disposePart(node: THREE.Object3D, textures: Set<THREE.Texture>) {
    if (node instanceof THREE.InstancedMesh) {
        node.dispose();
    }
    if (node instanceof THREE.Mesh || node instanceof THREE.Line) {
        node.geometry.dispose();
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
            if (material.map) {
                textures.add(material.map);
            }
            material.dispose();
        }
    }
}
