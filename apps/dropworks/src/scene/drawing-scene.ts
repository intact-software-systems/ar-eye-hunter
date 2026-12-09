import * as THREE from 'three';

import type {
    BodyPose,
    ChallengeWorld,
    WorldMotion
} from '../challenges/challenge-world.ts';
import { BOARD_SIZE } from '../drawing/ink.ts';
import type { BoardStroke } from '../drawing/ink.ts';
import { addChallengePieces } from './add-challenge-pieces.ts';
import { paintStroke } from './paint-stroke.ts';

export type SceneEdition = 'painted' | 'blueprint' | 'print';

interface PaintedProp {
    readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    readonly painted: THREE.Color;
    readonly outline: THREE.LineSegments<THREE.EdgesGeometry, THREE.LineBasicMaterial>;
}

const INK_Z = 0.65;

/** Renders the board: scenery and props from the challenge, accepted ink, and each frame's poses. */
export class DrawingScene {
    readonly renderer: THREE.WebGLRenderer;
    private readonly camera: THREE.OrthographicCamera;
    private readonly scene = new THREE.Scene();
    private readonly pieces = new THREE.Group();
    private strokes: THREE.Group[] = [];
    private moving = new Map<string, THREE.Group>();
    private props: PaintedProp[] = [];
    private preview: ChallengeWorld | undefined = undefined;

    constructor(canvas: HTMLCanvasElement) {
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        this.camera = new THREE.OrthographicCamera(0, BOARD_SIZE.width, BOARD_SIZE.height, 0, 0.1, 30);
        this.camera.position.z = 12;
        this.scene.add(new THREE.HemisphereLight(0xfff6de, 0xb8936b, 2.15));
        const light = new THREE.DirectionalLight(0xfff1c9, 2.35);
        light.position.set(-3, 6, 9);
        this.scene.add(light);
        this.scene.add(this.pieces);
    }

    /** The preview is the challenge's world before any drop; it poses the props while nothing runs. */
    setChallenge(key: string, preview: ChallengeWorld): void {
        disposeObjects(this.pieces);
        this.pieces.clear();
        this.preview = preview;
        this.moving = addChallengePieces(this.pieces, key, preview);
        const meshes: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] = [];
        this.pieces.traverse((object) => {
            if (object instanceof THREE.Mesh && object.material instanceof THREE.MeshStandardMaterial) {
                meshes.push(object);
            }
        });
        this.props = meshes.map((mesh) => {
            const outline = new THREE.LineSegments(
                new THREE.EdgesGeometry(mesh.geometry, 32),
                new THREE.LineBasicMaterial({ color: '#c5ece8' })
            );
            outline.visible = false;
            mesh.add(outline);
            return { mesh, painted: mesh.material.color.clone(), outline };
        });
    }

    setEdition(edition: SceneEdition): void {
        for (const { mesh, painted, outline } of this.props) {
            outline.visible = edition !== 'painted';
            mesh.material.color.copy(painted);
            if (edition === 'blueprint') {
                mesh.material.color.set('#295776');
                outline.material.color.set('#c5ece8');
            }
            else if (edition === 'print') {
                const light = painted.r * 0.3 + painted.g * 0.59 + painted.b * 0.11;
                mesh.material.color.setRGB(light, light * 0.92, light * 0.78);
                outline.material.color.set('#392f2c');
            }
        }
    }

    setStrokes(strokes: readonly BoardStroke[]): void {
        for (const group of this.strokes) {
            this.scene.remove(group);
            disposeObjects(group);
        }
        this.strokes = strokes.map((stroke) => createStrokeGroup(stroke));
        for (const group of this.strokes) {
            this.scene.add(group);
        }
    }

    /** Poses the props from the running world, or from the preview while nothing runs. */
    draw(simulation: ChallengeWorld | undefined): void {
        const world = simulation ?? this.preview;
        for (const [name, group] of this.moving) {
            const body = world?.props.get(name);
            if (body === undefined) {
                throw new Error('The board has no physics body for its ' + name + ' prop.');
            }
            const at = body.getPosition();
            applyPose(group, [at.x, at.y, body.getAngle(), body.isActive()]);
        }
        if (simulation !== undefined) {
            for (const [index, body] of simulation.ink.entries()) {
                const position = body.getPosition();
                this.strokes[index].position.set(position.x, position.y, INK_Z);
                this.strokes[index].rotation.z = body.getAngle();
            }
        }
        this.renderer.render(this.scene, this.camera);
    }

    drawMotion(motion: WorldMotion): void {
        for (const [name, group] of this.moving) {
            applyPose(group, motion.props[name]);
        }
        this.strokes.forEach((group, index) => applyPose(group, motion.ink[index]));
        this.renderer.render(this.scene, this.camera);
    }

    resize(width: number, height: number): void {
        this.renderer.setSize(width, height, false);
    }

    dispose(): void {
        disposeObjects(this.scene);
        this.renderer.dispose();
    }
}

function applyPose(group: THREE.Object3D, [x, y, angle, visible]: BodyPose): void {
    group.position.x = x;
    group.position.y = y;
    group.rotation.z = angle;
    group.visible = visible;
}

/** Ink is a textured plane whose group origin is the stroke's first point, matching the ink body's origin. */
function createStrokeGroup(stroke: BoardStroke): THREE.Group {
    const xs = stroke.points.map((point) => point.x);
    const ys = stroke.points.map((point) => point.y);
    const margin = BOARD_SIZE.strokeRadius * 1.3;
    const left = Math.min(...xs) - margin;
    const top = Math.max(...ys) + margin;
    const width = Math.max(...xs) + margin - left;
    const height = top - Math.min(...ys) + margin;
    const texture = new THREE.CanvasTexture(createStrokeCanvas(stroke, { left, top, width, height }));
    texture.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(width, height),
        new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false })
    );
    const origin = stroke.points[0];
    mesh.position.set(left + width / 2 - origin.x, top - height / 2 - origin.y, 0);
    const group = new THREE.Group();
    group.position.set(origin.x, origin.y, INK_Z);
    group.add(mesh);
    return group;
}

interface StrokeBounds {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
}

function createStrokeCanvas(stroke: BoardStroke, bounds: StrokeBounds): HTMLCanvasElement {
    const { left, top, width, height } = bounds;
    const canvas = document.createElement('canvas');
    const scale = Math.min(130, 1400 / Math.max(width, height));
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    const context = canvas.getContext('2d');
    if (context === null) {
        throw new Error('A new canvas has no 2D context.');
    }
    context.setTransform(
        canvas.width / width,
        0,
        0,
        -canvas.height / height,
        -left * canvas.width / width,
        top * canvas.height / height
    );
    paintStroke(context, stroke);
    return canvas;
}

function disposeObjects(root: THREE.Object3D): void {
    root.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
            object.geometry.dispose();
            for (const material of [object.material].flat()) {
                if (material instanceof THREE.MeshBasicMaterial) {
                    material.map?.dispose();
                }
                material.dispose();
            }
        }
    });
}
