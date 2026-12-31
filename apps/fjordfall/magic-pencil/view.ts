import * as T from 'three';
import type { Point } from '../creature/clay.ts';
import { Carving } from './carving.ts';
import { Explorer } from './explorer.ts';
import { Fjord } from './fjord.ts';
import { Island } from './island.ts';
import { Lagoon } from './lagoon.ts';
import type { Outing } from './outing.ts';
import { PaperModel } from './sketch/paper-model.ts';

function shadow() {
    const blob = new T.Mesh(
        new T.CircleGeometry(1, 24),
        new T.MeshBasicMaterial({ color: 0x142d39, opacity: .23, transparent: true, depthWrite: false })
    );
    blob.rotation.x = -Math.PI / 2;
    blob.scale.set(.53, .29, 1);
    return blob;
}

export class View {
    readonly paper: PaperModel;
    private readonly pageCamera = new T.OrthographicCamera(-2, 2, 2, -2, .1, 50);
    get sheetUnit() {
        return Math.min(this.canvas.clientWidth, this.canvas.clientHeight) / 4.3;
    }
    onPaper(p: Point): Point {
        return {
            x: (p.x - this.canvas.clientWidth / 2) / this.sheetUnit,
            y: (this.canvas.clientHeight / 2 - p.y) / this.sheetUnit
        };
    }
    pickPart(p: Point) {
        const { clientWidth: w, clientHeight: h } = this.canvas;
        this.ray.setFromCamera(new T.Vector2(2 * p.x / w - 1, 1 - 2 * p.y / h), this.pageCamera);
        return this.paper.hit(this.ray);
    }
    readonly canvas = document.querySelector('canvas')!;
    readonly pet = new Carving();
    readonly island = new Island();
    readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');
    private readonly lagoon = new Lagoon();
    private drawing = 0;
    private sculpt = 0;
    private flying = false;
    private get shaping() {
        return Number(this.game.pencil && !this.game.book && this.game.onIsland && this.friend.visible);
    }
    private get companionX() {
        const x = this.game.position.x;
        return x > 2.6 ? x - 1.13 : x + 1.13;
    }
    readonly fjord = new Fjord();
    readonly explorer = new Explorer();
    readonly camera = new T.OrthographicCamera(-5, 5, 5, -5, .1, 100);
    private readonly scene = new T.Scene();
    private readonly renderer = new T.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true });
    private readonly friend = new T.Group();
    private readonly feet = shadow();
    private readonly shade = shadow();
    private readonly ray = new T.Raycaster();
    private readonly ground = new T.Plane(new T.Vector3(0, 1, 0), -.22);
    private readonly game: Outing;
    private scale = 1;
    private time = 0;
    private focus = 0;
    private joy = 0;
    yaw = 0;
    held = false;
    constructor(game: Outing) {
        this.game = game;
        this.paper = new PaperModel(game.sketchbook);
        this.pageCamera.position.z = 10;
        this.scene.add(this.paper.group);
        this.friend.add(this.pet.model);
        const sun = new T.DirectionalLight(0xffefca, 2);
        sun.position.set(-5, 9, 5);
        this.scene.add(
            this.lagoon.model,
            this.fjord.model,
            this.island.group,
            this.explorer.model,
            this.friend,
            this.feet,
            this.shade,
            sun,
            new T.HemisphereLight(0xfff9ed, 0xa1defb, 1.9)
        );
        this.camera.position.set(0, 25 * Math.sin(.74), 25 * Math.cos(.74));
        this.camera.lookAt(0, 0, 0);
        this.resize();
    }
    resize() {
        const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
        const page = this.pageCamera;
        page.right = w / (2 * this.sheetUnit);
        page.left = -page.right;
        page.top = h / (2 * this.sheetUnit);
        page.bottom = -page.top;
        page.updateProjectionMatrix();
        this.scale = Math.min(w, h) / 10.5;
        const width = w / this.scale, height = h / this.scale;
        this.camera.right = width / 2;
        this.camera.left = -width / 2;
        this.camera.top = height / 2;
        this.camera.bottom = -height / 2;
        this.camera.updateProjectionMatrix();
        this.renderer.setPixelRatio(Math.min(2, devicePixelRatio, Math.sqrt(2000000 / (w * h))));
        this.renderer.setSize(w, h, false);
        this.fjord.frame(width, height);
    }
    private aim(p: Point) {
        this.ray.setFromCamera(
            new T.Vector2(2 * p.x / this.canvas.clientWidth - 1, 1 - 2 * p.y / this.canvas.clientHeight),
            this.camera
        );
    }
    land(p: Point) {
        this.aim(p);
        return this.ray.ray.intersectPlane(this.ground, new T.Vector3())!;
    }
    hit(p: Point) {
        if (!this.friend.visible) {
            return;
        }
        this.aim(p);
        const hit = this.ray.intersectObject(this.pet.body, false)[0];
        return hit && this.pet.body.worldToLocal(hit.point);
    }
    drag(dx: number, dy: number) {
        const pixels = this.scale * this.camera.zoom;
        return new T.Vector3(dx / pixels, -dy / pixels, 0).applyQuaternion(this.camera.quaternion).applyMatrix3(
            new T.Matrix3().setFromMatrix4(this.pet.body.matrixWorld).invert()
        );
    }
    refresh() {
        const game = this.game;
        this.island.show(game);
        this.paper.build();
        const clay = game.clayPreview ?? game.friend;
        this.friend.visible = !!clay && !game.sheets;
        if (clay) {
            this.flying = game.awake && clay.canFly;
            this.pet.show(clay.volume, clay.ink, { awake: game.awake });
        }
    }
    celebrate() {
        this.joy = this.time + 1.2;
    }
    get animated() {
        return this.sculpt !== this.shaping || this.drawing !== Number(this.game.pencil && !this.game.book) ||
            this.joy > this.time ||
            this.island.lifting || this.focus !== Number(this.game.book);
    }
    private frameCamera(dt: number) {
        const goal = Number(this.game.pencil && !this.game.book);
        const step = this.reduced.matches ? 1 : 3 * dt;
        this.drawing += T.MathUtils.clamp(goal - this.drawing, -step, step);
        const draw = T.MathUtils.smoothstep(this.drawing, 0, 1);
        const close = T.MathUtils.smoothstep(this.focus, 0, 1);
        this.sculpt += T.MathUtils.clamp(this.shaping - this.sculpt, -step, step);
        const focus = T.MathUtils.smoothstep(this.sculpt, 0, 1);
        const angle = T.MathUtils.lerp(.45 + .41 * draw - .49 * focus, .74, close);
        this.camera.zoom = 1 + 1.95 * focus;
        this.camera.updateProjectionMatrix();
        const width = this.camera.right * 2, height = this.camera.top * 2;
        const shift = .085 * height * (1 - draw) * (1 - close);
        this.camera.position.set(0, 25 * Math.sin(angle), 25 * Math.cos(angle));
        this.camera.lookAt(0, 0, 0);
        this.camera.translateY(shift * (1 - focus));
        this.camera.position.x += this.companionX * focus;
        this.camera.position.z += this.game.position.z * focus;
        this.camera.position.y += .85 * focus;
        this.camera.updateMatrixWorld();
        this.lagoon.pose(this.reduced.matches ? 0 : this.time, draw, width / height);
        if (this.sculpt === this.shaping && this.drawing === goal && this.focus === Number(this.game.book)) {
            this.canvas.dataset.camera = this.game.book ? 'close' : this.shaping ? 'sculpt' : goal ? 'draw' : 'explore';
        }
    }
    render(time: number, dt: number) {
        const game = this.game;
        if (!this.held) {
            this.time = time;
            const target = Number(game.book);
            this.focus += T.MathUtils.clamp(target - this.focus, -dt * 3, dt * 3);
            if (this.reduced.matches || Math.abs(this.focus - target) < .001) {
                this.focus = target;
            }
            this.frameCamera(dt);
            this.island.pose(this.reduced.matches ? 1 : dt);
        }
        const clock = this.reduced.matches ? 0 : this.time;
        const world = !game.book;
        this.lagoon.model.visible = world;
        this.fjord.model.visible = world;
        this.explorer.model.visible = world && this.sculpt < .5;
        this.island.group.visible = world;
        this.feet.visible = this.explorer.model.visible;
        this.shade.visible = world && this.friend.visible;
        this.fjord.pose(clock);
        this.posePair(clock);
        this.paper.pose(game, clock);
        this.renderer.render(this.scene, game.sheets ? this.pageCamera : this.camera);
    }
    private posePair(clock: number) {
        const { moving, awake, position, book, pencil } = this.game;
        const { x, z } = position;
        const explorer = this.explorer.model;
        this.explorer.pose(clock, moving);
        explorer.scale.setScalar(1.1);
        explorer.position.set(x, .23, z);
        explorer.rotation.y = this.friend.visible && !moving ? -.55 : .12;
        this.feet.position.set(x, .238, z);
        if (!this.friend.visible) {
            return;
        }
        const joy = Math.max(0, this.joy - this.time);
        const playing = awake && !book && !pencil;
        this.pet.pose(playing ? clock : 0, { awake, moving: playing && moving, flying: playing && this.flying }, {
            waking: 0,
            delight: playing ? Math.min(1, joy) : 0,
            turn: playing ? -.15 : 0
        });
        const f = T.MathUtils.smoothstep(this.focus, 0, 1);
        const size = T.MathUtils.lerp(.77, 2.52 / this.camera.zoom, f);
        const px = this.companionX;
        this.friend.position.set(px * (1 - f), .22 * (1 - f), z * (1 - f));
        this.friend.rotation.set(-.38 - .36 * f, this.yaw, 0);
        this.friend.scale.setScalar(size);
        this.pet.model.position.y *= 1 - f;
        this.shade.position.set(px, .238, z);
        if (playing && joy && !this.reduced.matches) {
            this.friend.position.y += .35 * Math.abs(Math.sin(joy * 6));
        }
    }
}
