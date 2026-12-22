import * as THREE from 'three';

import { centres, enamel } from './star.ts';

export class MarbleScene {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly scene = new THREE.Scene();
    private readonly camera = new THREE.OrthographicCamera(-7.5, 7.5, 7.5, -7.5, .1, 20);
    private readonly geometry = new THREE.SphereGeometry(.39, 36, 24);
    private readonly glaze = enamel.map((color) =>
        new THREE.MeshPhongMaterial({ color, specular: 0xffffed, shininess: 32 })
    );
    private readonly marbles = centres.map(({ x, y }) => {
        const marble = new THREE.Mesh(this.geometry, this.glaze[0]);
        marble.position.set(x, -y, 0);
        return marble;
    });
    private readonly observer: ResizeObserver;
    private disposed = false;

    constructor(canvas: HTMLCanvasElement) {
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        this.camera.position.z = 10;
        const key = new THREE.DirectionalLight(0xfff6e7, 2.7);
        key.position.set(-5, 6, 4);
        const fill = new THREE.DirectionalLight(0xffd6ad, .7);
        fill.position.set(1, -2, 0);
        this.scene.add(key, fill, new THREE.AmbientLight(0xfffdf8, 1.05), ...this.marbles);
        this.observer = new ResizeObserver(() => this.render());
        this.observer.observe(canvas);
    }

    draw(pieces: readonly number[]) {
        for (const [index, piece] of pieces.entries()) {
            const marble = this.marbles[index];
            marble.visible = piece !== -1;
            if (marble.visible) {
                marble.material = this.glaze[piece];
            }
        }
        this.render();
    }

    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.observer.disconnect();
        this.geometry.dispose();
        for (const material of this.glaze) {
            material.dispose();
        }
        this.scene.clear();
        this.renderer.dispose();
        this.renderer.forceContextLoss();
    }

    private render() {
        const canvas = this.renderer.domElement;
        if (this.disposed || !canvas.clientWidth) {
            return;
        }
        const size = Math.floor(canvas.clientWidth * Math.min(2, window.devicePixelRatio));
        if (size !== canvas.width || size !== canvas.height) {
            this.renderer.setSize(size, size, false);
        }
        this.renderer.render(this.scene, this.camera);
    }
}
