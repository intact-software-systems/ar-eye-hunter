import * as THREE from 'three';

import { element } from '../elements.ts';
import { type Motion, pose } from './pose.ts';

export class Puppet {
    readonly group = new THREE.Group();
    private readonly shadow = element('shadow');
    private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');
    private readonly draw: () => void;
    private eyes: THREE.Mesh[] = [];
    private readonly anchor = new THREE.Vector3();
    private height = 0;
    private readonly size = new THREE.Vector2();
    private motion: Motion = 'hop';
    private readonly glints = new WakeGlints();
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
        this.size.set(size.x * unit, size.y * unit);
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
    start(motion: Motion) {
        this.stop();
        this.motion = motion;
        this.started = performance.now();
        if (motion === 'wake' && !this.reduced.matches && !document.hidden) {
            this.glints.show(this.shadow);
        }
        this.tick();
    }
    readonly reset = () => {
        this.stop();
        this.motion = 'hop';
        this.started = performance.now() - 1100;
        this.tick();
    };
    private readonly tick = () => {
        const elapsed = performance.now() - this.started;
        const settling = this.motion === 'settle';
        const active = (settling || this.eyes.length === 2) && !this.reduced.matches && !document.hidden;
        const { lift, stretch, tilt, open, gaze } = pose(elapsed, !active, this.motion);
        const moving = active && elapsed < (settling ? 420 : 950);
        if (
            moving || this.group.scale.y !== 1 || this.group.position.y !== 0 || open !== this.lastOpen ||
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
        if (moving) {
            if (this.motion === 'wake') {
                this.glints.draw(elapsed, this.size);
            }
            this.frame = requestAnimationFrame(this.tick);
        }
        else {
            if (this.motion === 'wake') {
                this.glints.hide();
                this.motion = 'hop';
            }
            if (active && !settling) {
                this.idle = window.setTimeout(this.tick, 42);
            }
        }
    };
    private stop() {
        this.glints.hide();
        cancelAnimationFrame(this.frame);
        clearTimeout(this.idle);
    }
    dispose() {
        this.stop();
        this.reduced.removeEventListener('change', this.reset);
        document.removeEventListener('visibilitychange', this.reset);
    }
}

class WakeGlints {
    private readonly burst = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    private readonly stars = Array.from({ length: 6 }, (_, i) => {
        const star = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        star.classList.add('wake-glint');
        star.setAttribute('d', 'M0 -16 Q2 -2 12 0 Q2 2 0 16 Q-2 2 -12 0 Q-2 -2 0 -16Z');
        star.setAttribute('fill', i % 2 ? '#ffe07b' : '#fff7b8');
        star.setAttribute('stroke', '#e99032');
        star.setAttribute('stroke-width', '1.6');
        star.setAttribute('stroke-linejoin', 'round');
        this.burst.append(star);
        return star;
    });

    show(shadow: HTMLElement) {
        this.burst.style.transform = 'translate(' + shadow.style.left + ', ' + shadow.style.top + ')';
        element('ink').append(this.burst);
    }

    draw(elapsed: number, size: THREE.Vector2) {
        for (const [i, star] of this.stars.entries()) {
            const side = i % 2 ? 1 : -1;
            const row = Math.floor(i / 2);
            const progress = THREE.MathUtils.clamp((elapsed - 120 - i * 28) / 680, 0, 1);
            const spread = 1 - (1 - progress) ** 3;
            const x = side * ((.3 + .23 * spread) * size.x + 22 * spread - (row - 1) ** 2 * 12);
            const y = -(.25 + .27 * row + .23 * spread) * size.y - spread * (i % 2 ? 18 : 4);
            const scale = Math.sin(progress * Math.PI) * (row === 1 ? 1.25 : .8);
            const angle = side * (progress - .5) * 55;
            star.setAttribute('transform', `translate(${x} ${y}) rotate(${angle}) scale(${scale})`);
        }
    }

    hide() {
        this.burst.remove();
    }
}
