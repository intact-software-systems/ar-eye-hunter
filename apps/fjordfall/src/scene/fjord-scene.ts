import * as THREE from 'three';

import { type SceneHit, type Sketch } from '../drawing/extrusion.ts';
import type { PlayFrame } from '../play/solo-play.ts';
import { nearClip, verticalFovDegrees } from '../play/visibility.ts';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { BuildCamera } from './build-camera.ts';
import { createLandscape } from './landscape/create-landscape.ts';
import { PlayerAvatars } from './player-avatars.ts';
import { createAtlas, createVoxelMesh, type VoxelMesh } from './voxel-mesh.ts';

interface DisplayObject {
    light: string;
    readonly sketch: Sketch;
    readonly surface: VoxelMesh;
}
export class FjordScene {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly scene = new THREE.Scene();
    private readonly camera = new THREE.PerspectiveCamera(verticalFovDegrees, 1, nearClip, 300);
    private readonly selection = new THREE.Box3Helper(new THREE.Box3(), 0x50ffd2);
    private readonly avatars = new PlayerAvatars(disposeTree);
    private readonly objects = new Map<string, DisplayObject>();
    private readonly material = createAtlas();
    private readonly build = new BuildCamera(this.camera);
    private fog: THREE.Scene['fog'] = null;
    private slowFrames = 0;
    private disposed = false;
    private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    constructor(canvas: HTMLCanvasElement) {
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
        try {
            this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
            createLandscape(this.scene);
            this.fog = this.scene.fog;
            this.scene.add(this.selection, this.avatars);
            this.resize();
        }
        catch (error) {
            this.dispose();
            throw error;
        }
    }
    get aspect() {
        return this.camera.aspect;
    }
    resize() {
        const { clientWidth, clientHeight } = this.renderer.domElement;
        if (!clientWidth || !clientHeight) {
            return;
        }
        this.renderer.setSize(clientWidth, clientHeight, false);
        this.camera.aspect = clientWidth / clientHeight;
        this.camera.updateProjectionMatrix();
        if (!this.scene.fog) {
            this.build.resize();
        }
    }
    show(objects: readonly WorldObject[], selected: string, invalid: boolean) {
        this.avatars.show([]);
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
            mesh.rotation.set(0, item.turns * Math.PI / 2, 0);
            mesh.visible = true;
            mesh.material.emissive.setHex(0);
            mesh.updateMatrixWorld();
            if (selected === item.id) {
                this.showSelection(mesh, invalid);
            }
        }
        this.orbit(0, 0, 1);
    }

    private showSelection(mesh: THREE.Mesh, invalid: boolean) {
        this.selection.visible = true;
        this.selection.box.setFromObject(mesh).expandByScalar(0.025);
        if (this.selection.material instanceof THREE.LineBasicMaterial) {
            this.selection.material.color.setHex(invalid ? 0xff523e : 0x50ffd2);
        }
    }

    private add(item: WorldObject) {
        const surface = createVoxelMesh(item.sketch, this.material.clone());
        this.scene.add(surface.mesh);
        const entry = { surface, light: item.light, sketch: item.sketch };
        this.objects.set(item.id, entry);
        return entry;
    }
    focus(item: WorldObject | undefined) {
        this.build.focus(item);
        this.scene.fog = item ? this.fog : null;
        this.draw();
    }
    orbit(horizontal: number, vertical: number, zoom: number) {
        this.build.orbit(horizontal, vertical, zoom);
        this.draw();
    }
    pinch(dx: number, dy: number, zoom: number) {
        this.build.pan(dx, dy, this.renderer.domElement.clientHeight);
        this.orbit(0, 0, zoom);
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
        if (this.disposed) {
            return;
        }
        if (this.renderer.getPixelRatio() > 0.65) {
            this.slowFrames = elapsed > 0.04 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
            if (this.slowFrames >= 20) {
                this.renderer.setPixelRatio(Math.max(0.65, this.renderer.getPixelRatio() * 0.8));
                this.slowFrames = 0;
            }
        }
        this.scene.fog = this.fog;
        this.selection.visible = false;
        this.avatars.show(frame.players);
        const { x, y, z, yaw, pitch } = frame.camera;
        this.camera.position.set(x, y, z);
        this.camera.rotation.set(pitch, yaw, 0, 'YXZ');
        for (const entry of this.objects.values()) {
            entry.surface.mesh.visible = false;
        }
        for (const pose of frame.poses) {
            const entry = this.objects.get(pose.id);
            if (!entry) {
                continue;
            }
            const mesh = entry.surface.mesh;
            mesh.visible = pose.id !== frame.occupied ||
                Math.hypot(frame.camera.x - pose.x, frame.camera.z - pose.z) > 0.2;
            mesh.position.set(pose.x, pose.y, pose.z);
            mesh.rotation.set(pose.rx, pose.yaw, pose.rz, 'YXZ');
            mesh.material.emissive.set(pose.lit && !this.reducedMotion.matches ? entry.light : 0);
        }
        this.draw();
    }

    link?: { from: WorldObject; to: WorldObject; overlay: SVGSVGElement; };
    private drawLink() {
        if (!this.link) {
            return;
        }
        const { from, to, overlay } = this.link;
        const { clientWidth, clientHeight } = this.renderer.domElement;
        const points = [from, to].map((item) => new THREE.Vector3(item.x, 1, item.z).project(this.camera));
        const line = overlay.querySelector('line')!;
        const labels = overlay.querySelectorAll('text');
        points.forEach((point, index) => {
            const x = (point.x + 1) * clientWidth / 2, y = (1 - point.y) * clientHeight / 2;
            line.setAttribute('x' + (index + 1), String(x));
            line.setAttribute('y' + (index + 1), String(y));
            labels[index].setAttribute('x', String(Math.min(clientWidth - 50, Math.max(50, x))));
            labels[index].setAttribute('y', String(y + (index ? -16 : 24)));
        });
    }
    draw() {
        if (!this.disposed) {
            this.renderer.render(this.scene, this.camera);
            this.drawLink();
        }
    }
    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        disposeTree(this.scene, this.material.map);
        this.avatars.clear();
        this.material.dispose();
        this.objects.clear();
        this.renderer.dispose();
    }
}

function disposeTree(root: THREE.Object3D, atlas?: THREE.Texture | null) {
    const textures = new Set<THREE.Texture>();
    if (atlas) {
        textures.add(atlas);
    }
    root.traverse((node) => disposePart(node, textures));
    for (const texture of textures) {
        texture.dispose();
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
