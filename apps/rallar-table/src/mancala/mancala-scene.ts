import * as THREE from 'three';

const glass = [0x1ac6bb, 0xffb333, 0x529bdd, 0xe9dfbf, 0xcd5336, 0x79b863];

export class MancalaScene {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly camera = new THREE.OrthographicCamera(0, 8, 3.6, 0, .1, 20);
    private readonly scene = new THREE.Scene();
    private readonly hollow = createHollow();
    private readonly walnut = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .46 });
    private readonly seed = new THREE.SphereGeometry(1, 24, 16);
    private readonly glaze = glass.map((color) =>
        new THREE.MeshPhongMaterial({ color, specular: 0xffffff, shininess: 46 })
    );
    private readonly seeds: THREE.Mesh[] = [];
    private readonly bowls: THREE.Mesh[] = [];
    private readonly observer: ResizeObserver;
    private disposed = false;

    constructor(canvas: HTMLCanvasElement) {
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        this.camera.position.z = 10;
        const light = new THREE.DirectionalLight(0xfff1d9, 2.2);
        light.position.set(-4, 5, 6);
        const rim = new THREE.DirectionalLight(0xffdfb1, .8);
        rim.position.set(2, -3, 2);
        this.scene.add(light, rim, new THREE.AmbientLight(0xfff4ed, 1));
        for (let cell = 0; cell < 14; cell++) {
            const bowl = new THREE.Mesh(this.hollow, this.walnut);
            bowl.rotation.x = Math.PI / 2;
            bowl.scale.z = cell < 12 ? 1 : 3.05;
            bowl.position.set(
                cell < 12 ? 1.5 + cell % 6 : cell === 12 ? .5 : 7.5,
                cell < 6 ? 2.7 : cell < 12 ? .9 : 1.8,
                0
            );
            this.bowls.push(bowl);
            this.scene.add(bowl);
        }
        for (let index = 0; index < 48; index++) {
            const bead = new THREE.Mesh(this.seed, this.glaze[0]);
            this.seeds.push(bead);
            this.scene.add(bead);
        }
        this.observer = new ResizeObserver(() => this.resize());
        this.observer.observe(canvas);
    }

    draw(counts: readonly number[]) {
        let index = 0;
        for (const [cell, count] of counts.entries()) {
            const bowl = this.bowls[cell];
            const { x, y } = bowl.position;
            const radius = Math.min(.134, .36 * Math.sqrt(bowl.scale.z / (count + 1)));
            for (let slot = 0; slot < count; slot++) {
                const bead = this.seeds[index++];
                const angle = cell * 1.6 + slot * 2.4;
                const distance = (.415 - radius) * Math.sqrt((slot + .5) / count);
                bead.position.set(
                    x + Math.cos(angle) * distance,
                    y + Math.sin(angle) * distance * bowl.scale.z,
                    .08
                );
                bead.scale.set(radius, radius * .85, radius * .82);
                bead.rotation.z = angle;
                bead.material = this.glaze[(slot + cell) % glass.length];
            }
        }
        this.resize();
    }

    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.observer.disconnect();
        this.hollow.dispose();
        this.walnut.dispose();
        this.seed.dispose();
        for (const material of this.glaze) {
            material.dispose();
        }
        this.scene.clear();
        this.renderer.dispose();
        this.renderer.forceContextLoss();
    }

    private resize() {
        const canvas = this.renderer.domElement;
        if (this.disposed || !canvas.clientWidth) {
            return;
        }
        const scale = Math.min(window.devicePixelRatio, 2);
        const width = Math.floor(canvas.clientWidth * scale);
        const height = Math.floor(canvas.clientHeight * scale);
        if (canvas.width !== width || canvas.height !== height) {
            this.renderer.setSize(width, height, false);
        }
        this.renderer.render(this.scene, this.camera);
    }
}

function createHollow() {
    const profile = [
        [.47, 0, 0x562717],
        [.455, .02, 0xe3a05e],
        [.43, .02, 0x995526],
        [.41, -.03, 0x632d16],
        [.35, -.14, 0x492210],
        [.27, -.2, 0x371708],
        [0, -.24, 0x30110a]
    ];
    const hollow = new THREE.LatheGeometry(profile.map(([radius, height]) => new THREE.Vector2(radius, height)), 64);
    const colours = profile.map(([, , colour]) => new THREE.Color(colour));
    const shading = new THREE.BufferAttribute(new Float32Array(hollow.attributes.position.count * 3), 3);
    for (let vertex = 0; vertex < shading.count; vertex++) {
        const colour = colours[vertex % profile.length];
        shading.setXYZ(vertex, colour.r, colour.g, colour.b);
    }
    hollow.setAttribute('color', shading);
    return hollow;
}
