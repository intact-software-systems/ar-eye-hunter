import * as THREE from 'three';

import { enamel, type PawnStack } from './ludo-track.tsx';

export class LudoScene {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly scene = new THREE.Scene();
    private readonly camera = new THREE.OrthographicCamera(0, 15, 15, 0, .1, 20);
    private readonly pawn = new THREE.LatheGeometry(
        [
            [0, 0],
            [.42, 0],
            [.46, .06],
            [.45, .14],
            [.41, .18],
            [.37, .17],
            [.37, .22],
            [.34, .28],
            [.28, .31],
            [0, .32]
        ].map(([radius, height]) => new THREE.Vector2(radius, height)),
        48
    ).rotateX(Math.PI / 2);
    private readonly materials = enamel.map((color) =>
        new THREE.MeshPhongMaterial({ color, shininess: 35, specular: 0xaaa186 })
    );
    private readonly pieces = new THREE.Group();
    private readonly observer: ResizeObserver;
    private disposed = false;

    constructor(canvas: HTMLCanvasElement) {
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        this.camera.position.z = 10;
        const key = new THREE.DirectionalLight(0xfff7e4, 2.4);
        key.position.set(-4, 5, 6);
        this.scene.add(key, new THREE.AmbientLight(0xfff8ed, 1.35), this.pieces);
        this.observer = new ResizeObserver(() => this.render());
        this.observer.observe(canvas);
    }

    draw(stacks: readonly PawnStack[]) {
        this.pieces.clear();
        for (const { x, y, scale, home } of stacks) {
            const piece = new THREE.Mesh(this.pawn, this.materials[home]);
            piece.position.set(x, 15 - y, 0);
            piece.scale.setScalar(scale);
            this.pieces.add(piece);
        }
        this.render();
    }

    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.observer.disconnect();
        this.pawn.dispose();
        for (const material of this.materials) {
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
        if (canvas.width !== size || canvas.height !== size) {
            this.renderer.setSize(size, size, false);
        }
        this.renderer.render(this.scene, this.camera);
    }
}
