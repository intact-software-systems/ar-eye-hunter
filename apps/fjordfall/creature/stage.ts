import * as THREE from 'three';
import { ClayBody, tailGeometry, type Point, type Point3 } from './clay.ts';
import { isEye } from './play/eyes.ts';
import { eyeMesh, makeSmile, releaseTree } from './play/face.ts';
import { softLimb } from './play/pulls.ts';
import type { Creature, Limb } from './sketchbook.ts';

interface PartMesh {
    readonly part: Limb;
    readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
}

export interface TouchPoint {
    readonly at: Point3;
    readonly part?: Limb;
}
function vector(p: Point3) {
    return new THREE.Vector3(p.x, p.y, p.z);
}

function makePart(part: Limb): PartMesh {
    if (isEye(part)) {
        return { part, mesh: eyeMesh(part) };
    }
    const dot = part.points.length === 1;
    const geometry = dot
        ? new THREE.SphereGeometry(part.radius, 24, 16)
        : part.radius > .14
        ? softLimb(part.points, part.radius)
        : tailGeometry(part.points, part.radius);
    if (dot) {
        geometry.translate(part.points[0].x, part.points[0].y, part.points[0].z);
    }
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: part.colour, roughness: .54 }));
    return { part, mesh };
}

export class Stage {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly camera = new THREE.OrthographicCamera(-3, 3, 3, -3, .1, 200);
    private readonly scene = new THREE.Scene();
    private readonly model = new THREE.Group();
    private readonly parts = new Map<string, PartMesh>();
    private body?: ClayBody;
    private outline?: readonly Point[];
    private skin?: PartMesh['mesh'];
    private smile?: THREE.Mesh;
    private eyes: Limb[] = [];
    private center = new THREE.Vector3();
    private width = 1;
    private height = 1;
    private zoom = 1;
    private frame = 0;
    private drawing?: Creature;
    constructor(canvas: HTMLCanvasElement) {
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        this.camera.position.z = 60;
        this.camera.updateMatrixWorld();
        const sun = new THREE.DirectionalLight(0xfff0dd, 2.05);
        sun.position.set(-4, 6, 5);
        const rim = new THREE.DirectionalLight(0xffefe2, 3);
        rim.position.set(3, 3, -4);
        this.scene.add(this.model, new THREE.HemisphereLight(0xfffaff, 0x9373ab, 1.78), sun, rim);
    }

    resize(width: number, height: number) {
        const turned = (this.width > this.height) !== (width > height);
        this.width = Math.max(1, width);
        this.height = Math.max(1, height);
        this.renderer.setSize(this.width, this.height, false);
        if (turned) {
            this.front();
        }
        else {
            this.setZoom(this.zoom);
        }
    }
    get magnification() {
        return this.zoom;
    }
    get unit() {
        return Math.min(this.width, this.height) * this.zoom / 6;
    }
    setZoom(value: number) {
        this.zoom = THREE.MathUtils.clamp(value, .05, 3);
        const camera = this.camera;
        camera.right = this.width / 2 / this.unit;
        camera.top = this.height / 2 / this.unit;
        camera.left = -camera.right;
        camera.bottom = -camera.top;
        camera.updateProjectionMatrix();
        this.draw();
    }
    turn(dx: number, dy: number) {
        const rotation = this.model.rotation;
        rotation.order = 'YXZ';
        rotation.x = THREE.MathUtils.clamp(rotation.x + dy, -1.32, 1.32);
        rotation.y += dx;
        this.model.position.copy(this.center).sub(this.center.clone().applyQuaternion(this.model.quaternion));
        this.draw();
    }
    front() {
        this.model.rotation.set(0, 0, 0);
        this.model.position.set(0, 0, 0);
        this.camera.position.set(0, 0, 60);
        this.setZoom(1);
        const drawing = this.drawing;
        if (drawing?.raw.length) {
            const bounds = new THREE.Box2();
            for (const point of drawing.raw) {
                bounds.expandByPoint(new THREE.Vector2(point.x, point.y));
            }
            for (const part of drawing.parts) {
                for (const point of part.points) {
                    bounds.expandByPoint(new THREE.Vector2(point.x, point.y));
                }
            }
            const { right, top } = this.camera;
            if (bounds.max.x > right || bounds.min.x < -right || bounds.max.y > top || bounds.min.y < -top) {
                const center = bounds.getCenter(new THREE.Vector2());
                const size = bounds.getSize(new THREE.Vector2());
                this.camera.position.set(center.x, center.y, 60);
                this.setZoom(Math.min(1, 1.7 * right / size.x, 1.7 * top / size.y));
            }
        }
        this.camera.updateMatrixWorld();
    }

    show(creature: Creature, ghost?: Limb) {
        this.drawing = creature;
        if (this.outline !== creature.outline) {
            this.outline = creature.outline;
            if (this.skin) {
                releaseTree(this.skin);
            }
            this.skin = undefined;
            this.body = undefined;
            this.center.set(0, 0, 0);
            if (creature.outline.length) {
                this.body = new ClayBody(creature.outline, 1);
                const geometry = this.body.geometry;
                geometry.computeBoundingBox();
                geometry.boundingBox!.getCenter(this.center);
                this.skin = new THREE.Mesh(
                    geometry,
                    new THREE.MeshStandardMaterial({ color: creature.colour, roughness: .69 })
                );
                this.model.add(this.skin);
            }
            this.front();
        }
        if (this.skin) {
            this.skin.scale.z = creature.fullness;
        }
        this.expression(creature);
        const keep = new Set<string>();
        for (const part of ghost ? [...creature.parts, ghost] : creature.parts) {
            keep.add(part.id);
            let entry = this.parts.get(part.id);
            if (!entry || entry.part !== part) {
                if (entry) {
                    releaseTree(entry.mesh);
                }
                entry = makePart(part);
                this.parts.set(part.id, entry);
                this.model.add(entry.mesh);
            }
            const material = entry.mesh.material;
            material.opacity = part === ghost ? .45 : 1;
            material.transparent = part === ghost;
            material.depthWrite = part !== ghost;
            entry.mesh.position.z = part.points[0].z * (creature.fullness - (isEye(part) ? 0 : 1));
        }
        for (const [id, entry] of this.parts) {
            if (!keep.has(id)) {
                releaseTree(entry.mesh);
                this.parts.delete(id);
            }
        }
        this.model.updateMatrixWorld();
        this.draw();
    }
    private expression(creature: Creature) {
        const eyes = creature.parts.filter(isEye);
        if (this.eyes.length !== eyes.length || eyes.some((p, i) => p !== this.eyes[i])) {
            this.eyes = eyes;
            if (this.smile) {
                releaseTree(this.smile);
            }
            this.smile = eyes.length === 2 && this.body ? makeSmile(this.body, eyes) : undefined;
            if (this.smile) {
                this.model.add(this.smile);
            }
        }
        if (this.smile) {
            this.smile.scale.z = creature.fullness;
        }
    }
    get shell() {
        return this.body;
    }
    hit(point: Point): TouchPoint | undefined {
        this.model.updateMatrixWorld();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(2 * point.x / this.width - 1, 1 - 2 * point.y / this.height), this.camera);
        const hit = ray.intersectObject(this.model)[0];
        if (!hit) {
            return;
        }
        const at = this.model.worldToLocal(hit.point);
        for (const { mesh, part } of this.parts.values()) {
            if (mesh === hit.object) {
                return { at, part };
            }
        }
        return { at };
    }
    screen(p: Point3): Point {
        const v = this.model.localToWorld(vector(p)).project(this.camera);
        return { x: (v.x + 1) * this.width / 2, y: (1 - v.y) * this.height / 2 };
    }
    paper(p: Point): Point {
        return {
            x: this.camera.position.x + (p.x - this.width / 2) / this.unit,
            y: this.camera.position.y + (this.height / 2 - p.y) / this.unit
        };
    }
    offset(dx: number, dy: number) {
        return new THREE.Vector3(dx / this.unit, -dy / this.unit, 0).applyQuaternion(
            this.model.quaternion.clone().invert()
        );
    }
    grip(part?: Limb): Point {
        if (!part) {
            return this.screen(this.center);
        }
        const tip = vector(part.points[part.points.length - 1]);
        tip.z += this.parts.get(part.id)?.mesh.position.z ?? 0;
        return this.screen(tip);
    }
    private draw() {
        if (this.frame) {
            return;
        }
        this.frame = requestAnimationFrame(() => {
            this.frame = 0;
            this.renderer.render(this.scene, this.camera);
        });
    }
    dispose() {
        cancelAnimationFrame(this.frame);
        for (const { mesh } of this.parts.values()) {
            releaseTree(mesh);
        }
        if (this.skin) {
            releaseTree(this.skin);
        }
        if (this.smile) {
            releaseTree(this.smile);
        }
        this.renderer.dispose();
    }
}
