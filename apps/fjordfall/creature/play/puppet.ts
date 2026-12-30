import * as THREE from 'three';
import { element } from '../elements.ts';
import { pose } from './pose.ts';

export class Puppet {
    readonly group = new THREE.Group();
    private readonly shadow = element('shadow');
    private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');
    private readonly draw: () => void;
    private eyes: THREE.Mesh[] = [];
    private readonly anchor = new THREE.Vector3();
    private height = 0;
    private started = 0;
    private frame = 0;
    private idle = 0;
    private lastOpen = 1;
    private lastGaze = 0;

    constructor(draw: () => void) {
        this.draw = draw;
        this.reduced.addEventListener('change', this.reset);
        document.addEventListener('visibilitychange', this.reset);
    }

    framing(bounds: THREE.Box3, width: number, height: number) {
        if (this.eyes.length !== 2 || bounds.isEmpty()) {
            return;
        }
        // Reserve the hint and the play button. Leave space above the ears for spring, lift and tilt.
        const hint = 38;
        const controls = 62;
        const size = bounds.getSize(new THREE.Vector3());
        const top = .26 * size.y + .07 * size.x;
        const room = Math.max(1, height - hint - controls);
        const unit = Math.min(
            Math.min(width, height) / 6,
            Math.max(1, width - 20) / (size.x * 1.12 + size.y * .28),
            room / (size.y + top)
        );
        const center = bounds.getCenter(new THREE.Vector3());
        return {
            zoom: 6 * unit / Math.min(width, height),
            x: center.x,
            y: center.y + top / 2 + (hint - controls) / (2 * unit)
        };
    }
    fit(bounds: THREE.Box3, camera: THREE.OrthographicCamera, unit: number) {
        this.shadow.hidden = bounds.isEmpty();
        if (bounds.isEmpty()) {
            return;
        }
        bounds.getCenter(this.anchor);
        this.anchor.y = bounds.min.y;
        const size = bounds.getSize(new THREE.Vector3());
        this.height = size.y;
        const screen = this.anchor.clone().project(camera);
        this.shadow.style.left = (screen.x + 1) * 50 + '%';
        this.shadow.style.top = (1 - screen.y) * 50 + '%';
        this.shadow.style.width = size.x * unit * .94 + 'px';
        this.shadow.style.height = Math.min(56, size.x * unit * .16) + 'px';
    }
    watch(eyes: THREE.Mesh[]) {
        if (this.eyes.length === eyes.length && eyes.every((eye, i) => eye === this.eyes[i])) {
            return;
        }
        this.eyes = eyes;
        this.reset();
    }
    hop() {
        this.stop();
        this.started = performance.now();
        this.tick();
    }
    readonly reset = () => {
        this.stop();
        this.started = performance.now() - 1100;
        this.tick();
    };
    private readonly tick = () => {
        const elapsed = performance.now() - this.started;
        const active = this.eyes.length === 2 && !this.reduced.matches && !document.hidden;
        const { lift, stretch, tilt, open, gaze } = pose(elapsed, !active);
        const jumping = elapsed < 1000 && active;
        if (
            jumping || this.group.scale.y !== 1 || this.group.position.y !== 0 || open !== this.lastOpen ||
            gaze !== this.lastGaze
        ) {
            this.group.rotation.z = tilt;
            this.group.scale.set(1 / Math.sqrt(stretch), stretch, 1);
            const foot = this.anchor.clone().multiply(this.group.scale).applyQuaternion(this.group.quaternion);
            this.group.position.copy(this.anchor).sub(foot);
            this.group.position.y += lift * this.height * .7;
            this.shadow.style.opacity = String(1 - lift * 2.2);
            for (const eye of this.eyes) {
                eye.scale.y = eye.scale.z * 1.08 * open;
                eye.rotation.y = gaze;
            }
            this.lastOpen = open;
            this.lastGaze = gaze;
            this.draw();
        }
        if (jumping) {
            this.frame = requestAnimationFrame(this.tick);
        }
        else if (active) {
            this.idle = window.setTimeout(this.tick, 42);
        }
    };
    stop() {
        cancelAnimationFrame(this.frame);
        clearTimeout(this.idle);
    }
    dispose() {
        this.stop();
        this.reduced.removeEventListener('change', this.reset);
        document.removeEventListener('visibilitychange', this.reset);
    }
}
