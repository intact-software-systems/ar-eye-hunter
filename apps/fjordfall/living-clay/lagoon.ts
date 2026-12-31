import * as T from 'three';
import type { Point } from '../creature/clay.ts';
import { Explorer } from '../friend/explorer.ts';
import { Channel } from './channel.ts';
import { ClayFriend } from './clay-friend.ts';
import type { Voyage } from './voyage.ts';

export type Mode = 'home' | 'draw' | 'shape' | 'play';

function shadow() {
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
    private readonly shade = shadow();
    private readonly footprint = shadow();
    private readonly ground = new T.Plane(new T.Vector3(0, 1, 0), 0);
    private readonly voyage: Voyage;
    mode: Mode = 'home';
    yaw = 0;
    held = false;
    previewBridge = false;
    previewStones = 0;
    joy = 0;
    private span = 0;
    private centre = new T.Vector3();

    constructor(canvas: HTMLCanvasElement, voyage: Voyage) {
        this.canvas = canvas;
        this.voyage = voyage;
        this.renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
        const sun = new T.DirectionalLight(0xfff3dd, 2.05);
        sun.position.set(-4, 8, 5);
        this.person.add(this.child.model);
        this.animal.add(this.pet.model);
        this.footprint.scale.setScalar(.48);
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
        this.span = 0;
    }

    get scale() {
        return this.canvas.clientWidth / this.span;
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

    private frame(dt: number) {
        const aspect = this.canvas.clientWidth / this.canvas.clientHeight;
        const play = this.mode === 'play';
        const home = this.mode === 'home';
        const upright = play && aspect < .94;
        this.sea.model.rotation.y = upright ? 1.22 : 0;
        this.sea.model.visible = play || home;
        this.sea.other.visible = this.sea.flower.visible = play;
        const centre = new T.Vector3();
        const pitch = play ? .76 : home ? .54 : 0;
        let width = Math.max(4.4, 4.55 * aspect);
        if (home) {
            width = Math.max(8.35, 8.1 * aspect);
            centre.set(-5, .39, 0);
        }
        else if (play) {
            width = upright ? Math.max(11.4, 14.2 * aspect) : Math.max(18.7, 8.5 * aspect);
            centre.y = .34;
        }
        const rate = !this.span || this.reduced.matches || this.held ? 1 : Math.min(1, dt * 10);
        this.span += (width - this.span) * rate;
        this.centre.lerp(centre, rate);
        this.camera.position.set(0, Math.sin(pitch) * 25, Math.cos(pitch) * 25).add(this.centre);
        this.camera.lookAt(this.centre);
        this.camera.right = this.span / 2;
        this.camera.left = -this.camera.right;
        this.camera.top = this.span / 2 / aspect;
        this.camera.bottom = -this.camera.top;
        this.camera.updateProjectionMatrix();
        this.camera.updateMatrixWorld();
    }

    render(seconds: number, dt: number) {
        this.frame(dt);
        const time = this.reduced.matches || this.held ? 0 : seconds;
        const play = this.mode === 'play';
        const home = this.mode === 'home';
        const trip = this.voyage;
        this.sea.pose(time, {
            bridge: play && (trip.bridge || this.previewBridge),
            stones: play ? Math.max(this.previewStones, trip.stones) : 0,
            found: trip.discovered
        });
        this.pet.rememberFlower(play && trip.discovered);
        this.sea.model.updateMatrixWorld();
        const onIsland = play || home;
        this.person.visible = this.footprint.visible = onIsland;
        this.animal.visible = this.mode !== 'draw';
        this.shade.visible = onIsland;
        this.child.pose(time, play && trip.moving);
        this.person.scale.setScalar(home ? 1.14 : .84);
        this.animal.scale.setScalar(home ? .94 : play ? .68 : 1);
        this.animal.rotation.set(home ? -.15 : play ? -.2 : 0, home ? -.22 : play ? .14 : this.yaw, 0);
        this.person.rotation.y = home ? .34 : trip.away ? -.36 : .36;
        if (onIsland) {
            this.poseIsland(time, seconds);
        }
        else {
            this.animal.position.set(0, 0, 0);
            this.pet.pose(0, { awake: false, moving: false });
            this.pet.model.position.y = 0;
        }
        this.renderer.render(this.scene, this.camera);
    }
    private poseIsland(time: number, seconds: number) {
        const play = this.mode === 'play';
        const home = !play;
        const trip = this.voyage;
        this.pet.pose(time, { awake: play, moving: trip.moving, flying: trip.flying });
        this.person.position.set(
            home ? -6.05 : trip.explorer.x,
            home ? 0 : trip.height,
            home ? .25 : trip.explorer.z
        );
        this.animal.position.set(home ? -4.03 : trip.friend.x, home ? 0 : trip.height, home ? .25 : trip.friend.z);
        this.sea.model.localToWorld(this.person.position);
        this.sea.model.localToWorld(this.animal.position);
        this.shade.position.copy(this.animal.position);
        this.shade.position.y = .025;
        this.shade.position.z -= home ? .15 : .14;
        this.shade.scale.setScalar(home ? .91 : .62);
        this.footprint.position.copy(this.person.position);
        this.footprint.position.y = .026;
        if (play && this.joy > seconds && !this.reduced.matches) {
            this.animal.position.y += .5 * Math.abs(Math.sin((this.joy - seconds) * 7));
        }
    }
}
