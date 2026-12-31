import * as THREE from 'three';
import { button } from '../creature/elements.ts';
import type { Creature } from '../creature/sketchbook.ts';
import { Butterfly } from './butterfly.ts';
import { Companion } from './companion.ts';
import { Explorer } from './explorer.ts';
import { Fetch } from './fetch.ts';
import { scenery } from './scenery.ts';
import { bindShore } from './shore-input.ts';
import { Walk, type Spot } from './walk.ts';

function shadow() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ink = canvas.getContext('2d')!;
    const fade = ink.createRadialGradient(32, 32, 3, 32, 32, 32);
    fade.addColorStop(0, '#54283e88');
    fade.addColorStop(1, '#69432200');
    ink.fillStyle = fade;
    ink.fillRect(0, 0, 64, 64);
    const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(2.1, 1.7),
        new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = .019;
    return mesh;
}

function move(actor: THREE.Group, { from, to, dt }: { from: Spot; to: Spot; dt: number; }) {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const moving = Math.hypot(dx, dz) > .0001;
    actor.position.set(to.x, 0, to.z);
    const turn = (moving ? Math.atan2(dx, dz) : 0) - actor.rotation.y;
    actor.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 9);
    actor.rotation.y = Math.atan2(Math.sin(actor.rotation.y), Math.cos(actor.rotation.y));
    return moving;
}

export class Playground {
    private readonly butterfly = new Butterfly();
    private readonly visitor = button('visitor');
    private body?: Creature;
    private readonly cancelHold: () => void;
    private readonly scene = new THREE.Scene();
    private readonly camera = new THREE.OrthographicCamera(-6, 6, 6, -6, .1, 50);
    private readonly renderer: THREE.WebGLRenderer;
    private readonly walk = new Walk();
    private readonly child = new Explorer();
    private readonly player = new THREE.Group();
    private readonly pet = new THREE.Group();
    private readonly ball = new THREE.Mesh(
        new THREE.SphereGeometry(.24, 24, 16),
        new THREE.MeshStandardMaterial({ color: 0xf63b55 })
    );
    private readonly marker = new THREE.Mesh(
        new THREE.RingGeometry(.21, .29, 32),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');
    private readonly canvas: HTMLCanvasElement;
    private readonly reaction: HTMLElement;
    private readonly hint: HTMLElement;
    private companion?: Companion;
    private game?: Fetch;
    private last = 0;
    private frame = 0;
    private joy = 0;
    private active = false;

    constructor(canvas: HTMLCanvasElement, edit: () => void) {
        this.canvas = canvas;
        this.hint = document.getElementById('prompt')!;
        this.reaction = document.getElementById('reaction')!;
        this.reaction.onclick = edit;
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        this.camera.position.set(0, 9, 12);
        this.camera.lookAt(0, 0, 0);
        const sun = new THREE.DirectionalLight(0xfff2d8, 2.05);
        sun.position.set(-4, 8, 4);
        this.player.add(this.child.model, shadow());
        this.pet.add(shadow());
        this.marker.rotation.x = -Math.PI / 2;
        this.scene.add(
            scenery(),
            this.butterfly.model,
            this.player,
            this.pet,
            this.ball,
            this.marker,
            new THREE.HemisphereLight(0xfffaff, 0xffe5e0, 1.88),
            sun
        );
        this.cancelHold = bindShore({
            canvas,
            edit,
            walk: this.walk,
            hitsFriend: (event) => this.hitsFriend(this.aim(event)),
            tap: (event) => this.tap(this.aim(event), edit)
        });
        this.visitor.onclick = () => {
            const { x, z } = this.butterfly.model.position;
            this.walk.go({ x, z });
        };
        new ResizeObserver(() => this.resize()).observe(canvas);
        document.addEventListener('visibilitychange', () => this.schedule());
    }

    private visit(dt: number) {
        const pet = this.companion;
        if (!pet) {
            return;
        }
        const perched = this.butterfly.perched;
        const y = (pet.height * pet.model.scale.y + pet.model.position.y) * this.pet.scale.y;
        const friend = { ...this.walk.friend, y };
        this.butterfly.step({ dt, friend, body: this.game ? undefined : this.body, reduced: this.reduced.matches });
        if (!perched && this.butterfly.perched) {
            this.joy = 2.4;
            this.hint.textContent = 'A new friend!';
        }
        const position = this.butterfly.model.position.clone().project(this.camera);
        this.visitor.hidden = !this.body || !!this.game || this.butterfly.perched;
        this.visitor.style.left = (1 + position.x) * 50 + '%';
        this.visitor.style.top = (1 - position.y) * 50 + '%';
    }

    private aim(event: MouseEvent) {
        const rect = this.canvas.getBoundingClientRect();
        const aim = new THREE.Vector2(
            2 * (event.clientX - rect.left) / rect.width - 1,
            1 - 2 * (event.clientY - rect.top) / rect.height
        );
        const ray = new THREE.Raycaster();
        ray.setFromCamera(aim, this.camera);
        return ray;
    }

    private hitsFriend(ray: THREE.Raycaster) {
        const centre = this.pet.position.clone();
        centre.y = .8 * this.pet.scale.y;
        return ray.ray.distanceToPoint(centre) < this.pet.scale.y;
    }

    private tap(ray: THREE.Raycaster, edit: () => void) {
        if (this.hitsFriend(ray)) {
            if (this.companion?.gait) {
                this.celebrate();
                if (!this.game) {
                    this.hint.textContent = 'Hold your friend to shape it';
                }
            }
            else {
                edit();
            }
            return;
        }
        const at = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0)), new THREE.Vector3());
        if (at) {
            this.walk.go(at);
        }
    }

    private resize() {
        const { clientWidth: w, clientHeight: h } = this.canvas;
        if (!w || !h) {
            return;
        }
        const height = Math.max(h < 530 ? 9.45 : 11.05, 11.7 * h / w);
        const width = height * w / h;
        const lift = h < 530 ? .55 : -.12;
        const scale = w < h ? 1.22 : 1;
        this.player.scale.setScalar(scale);
        this.pet.scale.setScalar(scale);
        Object.assign(this.camera, {
            left: -width / 2,
            right: width / 2,
            top: height / 2 + lift,
            bottom: -height / 2 + lift
        });
        this.camera.updateProjectionMatrix();
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2, Math.sqrt(2600000 / (w * h))));
        this.renderer.setSize(w, h, false);
        if (!this.active) {
            this.renderer.render(this.scene, this.camera);
        }
    }

    show(body: Creature) {
        const firstSteps = this.companion && !this.companion.gait;
        this.companion?.dispose();
        this.companion = new Companion(body);
        this.body = this.companion.gait ? body : undefined;
        this.pet.add(this.companion.model);
        this.canvas.dataset.gait = this.companion.gait ?? 'sleeping';
        this.hint.textContent = this.companion.gait ? 'Tap to walk together' : 'Tap the island to walk';
        this.game = undefined;
        this.joy = 0;
        if (firstSteps && this.companion.gait) {
            this.celebrate();
        }
        this.player.visible = this.pet.visible = true;
        this.active = true;
        this.resize();
        this.schedule();
    }

    pause() {
        this.cancelHold();
        this.player.visible = false;
        this.pet.visible = false;
        this.ball.visible = false;
        this.marker.visible = false;

        this.renderer.render(this.scene, this.camera);
        this.active = false;
        this.schedule();
    }

    private schedule() {
        cancelAnimationFrame(this.frame);
        this.last = performance.now();
        if (this.active && !document.hidden) {
            this.frame = requestAnimationFrame(this.render);
        }
    }

    play() {
        if (!this.companion?.gait || this.game) {
            return;
        }
        this.game = new Fetch(this.walk.explorer);
        this.hint.textContent = 'Catch!';
        this.joy = 0;
    }

    private celebrate() {
        this.joy = 1.45;
        if (!this.game) {
            this.hint.textContent = 'Best friends!';
            this.joy = 1.6;
        }
    }

    private advance(dt: number) {
        const gait = this.companion?.gait;
        if (this.game && gait) {
            this.game.step(dt, this.walk, gait);
            this.ball.position.set(this.game.ball.x, this.game.height, this.game.ball.z);
            if (this.game.done) {
                this.game = undefined;
                this.celebrate();
            }
        }
        else {
            this.walk.step(dt, gait);
        }
        this.ball.visible = !!this.game;
        if (this.joy > 0) {
            this.joy -= dt;
            if (this.joy <= 0 && !this.game) {
                this.hint.textContent = 'Tap to walk together';
            }
        }
    }

    private badge() {
        const sleeping = !this.companion?.gait;
        this.reaction.hidden = !sleeping && this.joy <= 0;
        if (this.reaction.hidden) {
            return;
        }
        const point = this.pet.position.clone();
        point.y = 2.25 * this.pet.scale.y;
        point.project(this.camera);
        this.reaction.style.left = (1 + point.x) * 50 + '%';
        this.reaction.style.top = (1 - point.y) * 50 + '%';
        this.reaction.classList.toggle('heart', !sleeping);
    }

    private readonly render = (now: number) => {
        this.frame = requestAnimationFrame(this.render);
        const elapsed = now - this.last;
        const moving = this.game || this.joy > 0 || this.walk.destination !== this.walk.explorer ||
            this.companion?.gait && !this.walk.together ||
            Math.abs(this.player.rotation.y) + Math.abs(this.pet.rotation.y) > .01;
        if (elapsed < (moving ? 30 : 95)) {
            return;
        }
        const dt = Math.min(.18, elapsed / 1000);
        this.last = now;
        const { explorer, friend, destination } = this.walk;
        this.advance(dt);
        const walking = move(this.player, { from: explorer, to: this.walk.explorer, dt });
        const following = move(this.pet, { from: friend, to: this.walk.friend, dt });
        const time = this.reduced.matches ? 0 : now / 1000;
        this.child.pose(time, walking);
        this.companion?.pose(time, following || this.joy > 0);
        this.marker.visible = walking;
        this.marker.position.set(destination.x, .03, destination.z);
        this.visit(dt);
        this.badge();
        this.renderer.render(this.scene, this.camera);
    };
}
