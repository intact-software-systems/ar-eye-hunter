import * as THREE from 'three';

import type { Seat } from '../table-match.ts';

export interface Stack {
    readonly index: number;
    readonly column: number;
    readonly bottom: boolean;
    readonly owner: Seat;
    readonly count: number;
}

export class BackgammonScene {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly camera = new THREE.OrthographicCamera(0, 13, 12, 0, .1, 20);
    private readonly scene = new THREE.Scene();
    private readonly pieces = new THREE.Group();
    private readonly geometry = new THREE.LatheGeometry([
        new THREE.Vector2(.438, 0),
        new THREE.Vector2(.448, .064),
        new THREE.Vector2(.428, .115),
        new THREE.Vector2(.375, .14),
        new THREE.Vector2(.34, .13),
        new THREE.Vector2(.31, .08),
        new THREE.Vector2(.28, .075),
        new THREE.Vector2(0, .075)
    ], 48).rotateX(Math.PI / 2);
    private readonly materials = [
        new THREE.MeshStandardMaterial({ color: 0xffedce, roughness: .43 }),
        new THREE.MeshStandardMaterial({ color: 0x202b38, roughness: .34 })
    ];
    private readonly observer: ResizeObserver;

    constructor(canvas: HTMLCanvasElement) {
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        this.camera.position.z = 10;
        const key = new THREE.DirectionalLight(0xfff4e6, 2.2);
        key.position.set(-4, 5, 5);
        const rim = new THREE.DirectionalLight(0xffe9cc, 1.4);
        rim.position.set(3, -6, 2);
        this.scene.add(new THREE.AmbientLight(0xffffff, 1.4), key, rim, this.pieces);
        this.observer = new ResizeObserver(() => this.render());
        this.observer.observe(canvas);
    }

    draw(stacks: readonly Stack[]) {
        this.pieces.clear();
        for (const stack of stacks) {
            for (let i = 0; i < Math.min(5, stack.count); i++) {
                const checker = new THREE.Mesh(this.geometry, this.materials[stack.owner]);
                checker.position.set(stack.column + .5, stack.bottom ? .5 + i : 11.5 - i, 0);
                this.pieces.add(checker);
            }
        }
        this.render();
    }

    dispose() {
        this.observer.disconnect();
        this.geometry.dispose();
        for (const material of this.materials) {
            material.dispose();
        }
        this.scene.clear();
        this.renderer.dispose();
        this.renderer.forceContextLoss();
    }

    private render() {
        const canvas = this.renderer.domElement;
        if (!canvas.clientWidth || !canvas.clientHeight) {
            return;
        }
        const ratio = Math.min(window.devicePixelRatio, 2);
        const width = Math.floor(canvas.clientWidth * ratio);
        const height = Math.floor(canvas.clientHeight * ratio);
        if (canvas.width !== width || canvas.height !== height) {
            this.renderer.setSize(width, height, false);
        }
        this.renderer.render(this.scene, this.camera);
    }
}
