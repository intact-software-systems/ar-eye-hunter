import * as THREE from 'three';
import { ClayBody, type Point, type Point3 } from './clay.ts';
import { Attachments } from './play/attachments.ts';
import { catchRim } from './play/catch-rim.ts';
import { isEye } from './play/eyes.ts';
import { releaseTree } from './play/face.ts';
import { Puppet } from './play/puppet.ts';
import { solidEdit, type SculptMotion } from './play/solid-edit.ts';
import type { Creature, Limb } from './sketchbook.ts';

export interface TouchPoint {
    readonly at: Point3;
    readonly part?: Limb;
}
function vector(p: Point3) {
    return new THREE.Vector3(p.x, p.y, p.z);
}

export class Stage {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly camera = new THREE.OrthographicCamera(-3, 3, 3, -3, .1, 200);
    private readonly scene = new THREE.Scene();
    private readonly model = new THREE.Group();
    readonly puppet = new Puppet(() => this.draw());
    private readonly attachments = new Attachments(this.model);
    private body?: ClayBody;
    private outline?: readonly Point[];
    private skin?: THREE.Mesh;
    private center = new THREE.Vector3();
    private width = 1;
    private height = 1;
    private zoom = 1;
    private arrange = false;
    private frame = 0;
    private drawing?: Creature;
    private prepared?: ReturnType<typeof solidEdit>;
    constructor(canvas: HTMLCanvasElement) {
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        this.camera.position.z = 60;
        this.camera.updateMatrixWorld();
        const sun = new THREE.DirectionalLight(0xfff0dd, 2.05);
        sun.position.set(-4, 6, 5);
        const rim = new THREE.DirectionalLight(0xffefe2, 3);
        rim.position.set(3, 3, -4);
        this.puppet.group.add(this.model);
        this.scene.add(this.puppet.group, new THREE.HemisphereLight(0xfffaff, 0x9373ab, 1.78), sun, rim);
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
    frameForPlay() {
        this.arrange = true;
    }
    front() {
        this.arrange = true;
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

    shape(body: Creature, edit: SculptMotion) {
        this.prepared = solidEdit(body, edit);
        return this.prepared?.drawing ?? body;
    }
    depth(distance: number) {
        return new THREE.Vector3(0, 0, distance).applyQuaternion(this.model.quaternion.clone().invert());
    }
    show(creature: Creature, ghost?: Limb) {
        this.puppet.reset();
        this.puppet.group.updateMatrixWorld();
        const shaping = this.drawing?.raw === creature.raw && !!this.outline?.length && !!creature.outline.length;
        const changed = this.outline !== creature.outline || this.drawing?.strokes !== creature.strokes;
        this.drawing = creature;
        if (changed) {
            this.outline = creature.outline;
            if (this.skin) {
                releaseTree(this.skin);
            }
            this.skin = undefined;
            this.body = undefined;
            if (!shaping) {
                this.center.set(0, 0, 0);
            }
            if (creature.outline.length) {
                this.body = this.prepared?.drawing === creature
                    ? this.prepared.shell
                    : new ClayBody(creature.outline, 1, creature.strokes);
                const geometry = this.body.geometry;
                geometry.computeBoundingBox();
                if (!shaping) {
                    geometry.boundingBox!.getCenter(this.center);
                }
                this.skin = new THREE.Mesh(
                    geometry,
                    new THREE.MeshStandardMaterial({ color: creature.colour, roughness: .69 })
                );
                this.model.add(this.skin);
            }
            if (!shaping) {
                this.front();
            }
        }
        this.prepared = undefined;
        if (this.skin) {
            this.skin.scale.z = creature.fullness;
        }
        this.model.updateMatrixWorld();
        this.puppet.watch(this.attachments.show(creature, this.body, ghost));
        const bounds = new THREE.Box3().setFromObject(this.model);
        if (this.arrange) {
            const view = this.puppet.framing(bounds, this.width, this.height);
            if (view) {
                this.setZoom(view.zoom);
                this.camera.position.set(view.x, view.y, 60);
                this.camera.updateMatrixWorld();
            }
            this.arrange = false;
        }
        this.puppet.fit(bounds, this.camera, this.unit);
        this.draw();
    }
    get shell() {
        return this.body;
    }

    contact(point: Point): TouchPoint | undefined {
        // A tap can catch an eye in midair. Sculpt in the resting frame so edits never inherit a hop.
        const visible = this.hit(point);
        if (visible?.part && isEye(visible.part)) {
            return visible;
        }
        if (this.puppet.group.matrixWorld.equals(new THREE.Matrix4())) {
            return visible ?? catchRim(this, point);
        }
        this.puppet.reset();
        return this.hit(point) ?? catchRim(this, point);
    }
    hit(point: Point): TouchPoint | undefined {
        this.puppet.group.updateMatrixWorld();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(2 * point.x / this.width - 1, 1 - 2 * point.y / this.height), this.camera);
        const hit = ray.intersectObject(this.model)[0];
        if (!hit) {
            return;
        }
        const at = this.model.worldToLocal(hit.point);
        for (const { mesh, part } of this.attachments.parts.values()) {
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
        tip.z += this.attachments.parts.get(part.id)?.mesh.position.z ?? 0;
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
        this.puppet.dispose();
        this.attachments.dispose();
        if (this.skin) {
            releaseTree(this.skin);
        }
        this.renderer.dispose();
    }
}
