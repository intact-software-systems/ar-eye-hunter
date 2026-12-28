import * as THREE from 'three';

export class Butterfly extends THREE.Group {
    private readonly light = new THREE.Mesh(
        new THREE.IcosahedronGeometry(1, 1),
        new THREE.MeshBasicMaterial({ color: 0xffbd30 })
    );
    private readonly wing = new THREE.Mesh(
        new THREE.SphereGeometry(.7, 10, 6),
        new THREE.MeshBasicMaterial({ color: 0xfafff0 })
    );
    constructor() {
        super();
        this.wing.scale.set(.7, 1.45, .55);
        this.wing.position.set(.82, .92, 0);
        this.wing.rotation.z = -.55;
        const left = this.wing.clone();
        left.position.x = -.82;
        left.rotation.z = .55;
        this.add(this.light, this.wing, left);
    }
    hover(tick: number, reduced: boolean, level: number) {
        const phase = reduced ? 0 : Math.min(1, (tick % 420) / 185) * Math.PI * 2;
        this.position.set(.69 * Math.cos(phase), 1.19 + .22 * Math.sin(phase * 2), .72);
        this.rotation.z = level && !reduced ? .26 * Math.sin(phase * 6) : 0;
    }

    flutter(t: number, detail: boolean) {
        const smooth = THREE.MathUtils.smoothstep;
        const flight = 1 - smooth(t, .4, 3.2) + smooth(t, 6, 8) * (1 - smooth(t, 9, 12));
        this.visible = true;
        this.position.set(
            .08 + flight * .6 * Math.sin(2 * t),
            .058 + flight * (.57 + .14 * Math.sin(t * 6)),
            flight * .46 * Math.cos(t * 2)
        );
        this.rotation.z = .14 + flight * .31 * Math.sin(2 * t);
        const flap = detail ? Math.sin(t * (flight > 0 ? 25 : 5)) : 0;
        this.scale.set(.09 + .025 * flap, .084 - .024 * flap, .08);
    }

    dispose() {
        this.removeFromParent();
        this.light.geometry.dispose();
        this.light.material.dispose();
        this.wing.geometry.dispose();
        this.wing.material.dispose();
    }
}
