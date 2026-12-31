import * as T from 'three';

import type { Point } from '../creature/clay.ts';
import { Explorer } from '../friend/explorer.ts';
import { Channel } from './channel.ts';
import { ClayFriend } from './clay-friend.ts';
import type { Voyage } from './voyage.ts';

export type Mode = 'home' | 'draw' | 'shape' | 'play';

const duration = .48;
const observerX = -3.1;
const shoreScale = .36;

function createShadow() {
    const shade = new T.Mesh(
        new T.CircleGeometry(1, 32),
        new T.MeshBasicMaterial({ color: 0x315239, transparent: true, opacity: .24, depthWrite: false })
    );
    shade.rotation.x = -Math.PI / 2;
    shade.position.y = .024;
    return shade;
}

export class Lagoon {
    readonly pet = new ClayFriend();
    readonly sea = new Channel();
    readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');
    readonly canvas: HTMLCanvasElement;
    readonly child = new Explorer();
    readonly camera = new T.OrthographicCamera(-1, 1, 1, -1, .1, 80);
    private readonly renderer: T.WebGLRenderer;
    private readonly scene = new T.Scene();
    private readonly ray = new T.Raycaster();
    private readonly person = new T.Group();
    private readonly animal = new T.Group();
    private readonly shade = createShadow();
    private readonly footprint = createShadow();
    private readonly ground = new T.Plane(new T.Vector3(0, 1, 0), 0);
    private readonly voyage: Voyage;
    mode: Mode = 'home';
    yaw = 0;
    held = false;
    previewBridge = false;
    previewStones = 0;
    joy = 0;
    private span = 0;
    private modeShown: Mode | undefined;
    private elapsed = duration;
    private start = { home: 0, draw: 0, shape: 0, play: 0, turn: 0 };
    private mix = this.start;
    private time = 0;
    private readonly centre = new T.Vector3();
    private readonly flowerPosition = new T.Vector3();

    constructor(canvas: HTMLCanvasElement, voyage: Voyage) {
        this.canvas = canvas;
        this.voyage = voyage;
        this.renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
        const sun = new T.DirectionalLight(0xfff3dd, 2.05);
        sun.position.set(-4, 8, 5);
        this.person.add(this.child.model);
        this.animal.add(this.pet.model);
        this.scene.add(
            this.sea.model,
            this.person,
            this.animal,
            this.shade,
            this.footprint,
            sun,
            new T.HemisphereLight(0xfffaff, 0xffe5e0, 1.88)
        );
        this.resize();
    }

    resize() {
        const w = this.canvas.clientWidth;
        const h = this.canvas.clientHeight;
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2, Math.sqrt(2200000 / (w * h))));
        this.renderer.setSize(w, h, false);
    }

    get scale() {
        return this.canvas.clientWidth / this.span;
    }
    localDrag(dx: number, dy: number, depth = 0) {
        const world = new T.Vector3(dx / this.scale, -dy / this.scale, depth).applyQuaternion(this.camera.quaternion);
        const inverse = new T.Matrix3().setFromMatrix4(this.pet.body.matrixWorld).invert();
        return world.applyMatrix3(inverse);
    }
    private aim(p: Point) {
        this.ray.setFromCamera(
            new T.Vector2(2 * p.x / this.canvas.clientWidth - 1, 1 - 2 * p.y / this.canvas.clientHeight),
            this.camera
        );
    }
    hit(p: Point) {
        if (this.mode === 'home' || this.mode === 'draw') {
            return;
        }
        this.aim(p);
        const hit = this.ray.intersectObject(this.pet.body, false)[0];
        if (hit) {
            return this.pet.body.worldToLocal(hit.point);
        }
    }
    land(p: Point) {
        this.aim(p);
        const point = new T.Vector3();
        this.ray.ray.intersectPlane(this.ground, point);
        return this.sea.model.worldToLocal(point);
    }

    get transitioning() {
        return this.elapsed < duration;
    }

    settle() {
        if (this.transitioning) {
            this.elapsed = duration;
            this.render(this.time, 0);
        }
    }

    private advance(dt: number) {
        if (this.mode !== this.modeShown) {
            this.start = this.mix;
            this.elapsed = this.modeShown ? 0 : duration;
            this.modeShown = this.mode;
        }
        if (this.reduced.matches) {
            this.elapsed = duration;
        }
        else if (!this.held) {
            this.elapsed = Math.min(duration, this.elapsed + dt);
        }
        const turn = this.mode === 'shape' ? T.MathUtils.euclideanModulo(this.yaw + Math.PI, 2 * Math.PI) - Math.PI : 0;
        // All transforms share the same easing, including a reversal partway through a move.
        const t = T.MathUtils.smoothstep(this.elapsed, 0, duration);
        this.mix = {
            home: this.start.home * (1 - t),
            draw: this.start.draw * (1 - t),
            shape: this.start.shape * (1 - t),
            play: this.start.play * (1 - t),
            turn: T.MathUtils.lerp(this.start.turn, turn, t)
        };
        this.mix[this.mode] += t;
    }

    private frame() {
        const aspect = this.canvas.clientWidth / this.canvas.clientHeight;
        const { home, draw, shape, play } = this.mix;
        const upright = aspect < .94;
        const wide = upright ? Math.max(11.4, 14.2 * aspect) : Math.max(18.7, 8.5 * aspect);
        const close = Math.max(4.4, 4.55 * aspect);
        this.span = home * Math.max(8.35, 8.1 * aspect) + play * wide + close * (shape + draw * 1.14);
        const pitch = play * .76 + home * .54;
        this.centre.set(-5 * home, .39 * home + .34 * play, 0);
        this.camera.position.set(0, Math.sin(pitch) * 25, Math.cos(pitch) * 25).add(this.centre);
        this.camera.lookAt(this.centre);
        this.camera.right = this.span / 2;
        this.camera.left = -this.camera.right;
        this.camera.top = this.span / 2 / aspect;
        this.camera.bottom = -this.camera.top;
        this.camera.updateProjectionMatrix();
        this.camera.updateMatrixWorld();

        // Tilt the shore behind the work area so the edit plane stays parallel to the glass.
        const edit = draw + shape;
        const shore = this.sea.model;
        shore.rotation.set(.38 * edit, upright ? 1.22 * play : 0, 0);
        shore.scale.setScalar(home + play + shoreScale * edit);
        const corner = close * (shape + draw * 1.14);
        shore.position.set(-.405 * corner - shoreScale * observerX * edit, -.18 * corner / aspect, -3 * edit);
        shore.updateMatrixWorld();
    }

    render(seconds: number, dt: number) {
        this.advance(dt);
        this.canvas.toggleAttribute('data-moving', this.transitioning);
        this.frame();
        if (!this.held || this.reduced.matches) {
            this.time = this.reduced.matches ? 0 : seconds;
        }
        const { play } = this.mix;
        const trip = this.voyage;
        this.sea.other.visible = play > 0;
        this.sea.flower.visible = play > 0;
        this.sea.pose(this.time, {
            bridge: play > 0 && (trip.bridge || this.previewBridge),
            stones: play > 0 ? Math.max(this.previewStones, trip.stones) : 0,
            found: trip.discovered
        });
        this.sea.other.scale.setScalar(.7 * play);
        this.sea.flower.scale.multiplyScalar(play);
        this.sea.planks.scale.setScalar(play);
        this.sea.stones.scale.setScalar(play);
        this.pet.rememberFlower(play > 0 && trip.discovered);
        this.pet.flower.scale.setScalar(.32 * play);
        this.poseExplorer();
        this.poseFriend();
        this.renderer.render(this.scene, this.camera);
    }

    private poseExplorer() {
        const { home, draw, shape, play } = this.mix;
        const edit = shape + draw;
        const trip = this.voyage;
        this.child.pose(this.time, play > 0 && trip.moving);
        this.person.scale.setScalar(home * 1.14 + play * .84 + edit * .45);
        this.person.rotation.y = home * .34 + play * (trip.away ? -.36 : .36) + edit * .63;
        this.person.position.set(
            -6.05 * home + observerX * edit + trip.explorer.x * play,
            trip.height * play,
            .25 * home + trip.explorer.z * play
        );
        this.sea.model.localToWorld(this.person.position);
        this.footprint.position.copy(this.person.position);
        this.footprint.position.y = this.sea.model.position.y + .026;
        this.footprint.rotation.x = -Math.PI / 2 + this.sea.model.rotation.x;
        this.footprint.scale.setScalar(.48 * this.sea.model.scale.x);
    }

    private computeExpression(): ClayFriend.Expression | undefined {
        const { play } = this.mix;
        if (!play || this.reduced.matches) {
            return;
        }
        const waking = this.mode === 'play' ? 4 * play * (1 - play) : 0;
        const delight = play * T.MathUtils.smoothstep(this.joy - this.time, 0, .55);
        const flower = this.sea.flower.getWorldPosition(this.flowerPosition);
        const curiosity = T.MathUtils.smoothstep(Math.sin(this.time * .9), -.6, .6);
        const explorerSide = Math.tanh(2 * (this.person.position.x - this.animal.position.x));
        const flowerSide = Math.tanh(2 * (flower.x - this.animal.position.x));
        const direction = T.MathUtils.lerp(explorerSide, flowerSide, curiosity * (1 - delight));
        const turn = this.voyage.moving ? 0 : .23 * play * direction;
        return { waking, delight, turn };
    }

    private poseFriend() {
        const { home, draw, shape, play } = this.mix;
        const trip = this.voyage;
        this.animal.scale.setScalar(home * .94 + play * .68 + shape + draw * .21);
        this.animal.rotation.set(-.15 * home - .2 * play, -.22 * home + this.mix.turn, 0);
        const position = this.animal.position;
        position.set(
            -4.03 * home - 1.78 * draw + play * trip.friend.x,
            play * trip.height,
            .25 * home + play * trip.friend.z
        );
        this.sea.model.localToWorld(position);
        position.multiplyScalar(1 - shape);
        const moving = play > 0 && trip.moving && !this.reduced.matches;
        this.pet.pose(
            home + play > 0 ? this.time : 0,
            { awake: play > 0, moving, flying: moving && trip.flying },
            this.computeExpression()
        );
        this.pet.model.position.y *= 1 - shape;
        this.pet.model.scale.y = T.MathUtils.lerp(this.pet.model.scale.y, 1, shape + draw);
        this.pet.model.rotation.z *= home + play;
        this.shade.position.copy(position);
        this.shade.position.y = this.sea.model.position.y + .025;
        this.shade.position.z -= .15 * home + .14 * play;
        this.shade.rotation.x = this.footprint.rotation.x;
        this.shade.scale.setScalar(.91 * home + .62 * play + .21 * draw);
        if (this.joy > this.time && !this.reduced.matches) {
            position.y += play * .22 * Math.sin(Math.min(Math.PI, (this.joy - this.time) * Math.PI / .88));
        }
    }
}
