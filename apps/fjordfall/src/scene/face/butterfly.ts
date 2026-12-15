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
    dispose() {
        this.removeFromParent();
        this.light.geometry.dispose();
        this.light.material.dispose();
        this.wing.geometry.dispose();
        this.wing.material.dispose();
    }
}
