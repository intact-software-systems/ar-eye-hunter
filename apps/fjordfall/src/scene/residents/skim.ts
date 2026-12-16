import * as THREE from 'three';

import type { ResidentParts, ResidentPose } from './resident-parts.ts';

export class Skim {
    private readonly pool;
    private readonly body;
    private readonly fin;
    private readonly pellet;
    private readonly ripple;
    private readonly parts: ResidentParts;
    private readonly fins: THREE.Group[] = [];

    constructor(parts: ResidentParts) {
        this.parts = parts;
        this.pool = parts.piece(parts.root, { shape: 'round', at: [0, .01, 0], size: [2, .1, 2], color: 0x3096b6 });
        this.ripple = parts.piece(parts.root, {
            shape: 'ring',
            at: [0, .04, 0],
            size: [1.77, 1.77, .1],
            color: 0x91efe3
        });
        this.ripple.rotation.x = -Math.PI / 2;
        this.pellet = parts.joint(parts.root, [0, .23, .77], 'Pellet');
        parts.piece(this.pellet, { shape: 'stone', at: [0, 0, 0], size: [.21, .21, .21], color: 0xffb331 });

        const body = this.body = parts.joint(parts.root, [0, .41, -.23], 'Ray');
        parts.piece(body, { shape: 'fold', at: [0, .055, 0], size: [1.22, .55, .9], color: 0x206fb1 });
        parts.piece(body, { shape: 'round', at: [0, -.035, .14], size: [.79, .46, .66], color: 0xffefd5 });
        for (const side of [-1, 1]) {
            const fold = parts.joint(body, [side * .29, 0, 0], 'Fold');
            fold.scale.x = side;
            parts.piece(fold, { shape: 'fold', at: [.28, 0, 0], size: [.86, .21, .8], color: 0x52e4db });
            parts.piece(fold, { shape: 'fold', at: [.35, .035, .05], size: [.66, .18, .3], color: 0xffefbd });
            this.fins.push(fold);
        }
        this.fin = parts.joint(body, [0, .1, -.22], 'Tail');
        this.fin.scale.setScalar(.56);
        const fork = parts.piece(this.fin, { shape: 'fold', at: [0, .47, 0], size: [.8, 1, .24], color: 0xff8556 });
        parts.mount('fin', this.fin, fork);
        parts.face.root.position.set(0, .02, .441);
        body.add(parts.face.root);
    }

    pose({ tick, crossingMetres }: ResidentPose) {
        const home = crossingMetres === undefined;
        this.pool.visible = this.ripple.visible = home;
        const swim = THREE.MathUtils.smoothstep(tick, 10, 66) - THREE.MathUtils.smoothstep(tick, 110, 185);
        const bite = Math.sin(Math.PI * THREE.MathUtils.smoothstep(tick, 47, 87));
        const beat = home ? Math.min(tick / 30, 6) : crossingMetres;
        const wave = Math.sin(beat * Math.PI * 2);
        this.parts.flick(beat % 1);
        this.fin.rotation.x = -.82 + .31 * wave;
        for (const fold of this.fins) {
            fold.rotation.z = fold.scale.x * (home ? .2 + wave * .45 : .99 + wave * .15);
        }
        this.body.position.z = home ? -.23 + .53 * swim : 0;
        this.body.position.y = (home ? .41 : .265) + .035 * wave - .12 * bite;
        this.body.rotation.x = .22 * bite;
        this.pellet.visible = home && (tick < 65 || tick > 195);
        this.pellet.scale.setScalar(tick < 65 ? 1 : THREE.MathUtils.smoothstep(tick, 195, 220));
        this.ripple.scale.x = 1.77 + .12 * Math.sin(tick * Math.PI / 75);
    }
}
