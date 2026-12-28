import * as THREE from 'three';

import { height, width, type Position } from './four-in-a-row.ts';

export class FourInARowScene {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly scene = new THREE.Scene();
    private readonly camera = new THREE.OrthographicCamera(0, width, height, 0, .1, 20);
    private readonly disc = new THREE.LatheGeometry([
        new THREE.Vector2(.46, 0),
        new THREE.Vector2(.45, .06),
        new THREE.Vector2(.4, .09),
        new THREE.Vector2(.35, .09),
        new THREE.Vector2(.32, .06),
        new THREE.Vector2(.30, .05),
        new THREE.Vector2(.28, .07),
        new THREE.Vector2(0, .075)
    ], 48);
    private readonly paints = [0xbf2113, 0xffb718].map((color) =>
        new THREE.MeshStandardMaterial({ color, roughness: .32 })
    );
    private readonly discs: THREE.Mesh[] = [];
    private readonly observer: ResizeObserver;
    private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    private previous: Position['columns'] | undefined;
    private frame = 0;
    private disposed = false;

    constructor(canvas: HTMLCanvasElement) {
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        this.camera.position.z = 10;
        const light = new THREE.DirectionalLight(0xfff3d8, 2.3);
        light.position.set(-4, 6, 8);
        this.scene.add(light, new THREE.AmbientLight(0xfff8ee, 1.5));
        for (let index = 0; index < width * height; index++) {
            const mesh = new THREE.Mesh(this.disc, this.paints[0]);
            mesh.rotation.x = Math.PI / 2;
            mesh.visible = false;
            this.discs.push(mesh);
            this.scene.add(mesh);
        }
        this.observer = new ResizeObserver(() => this.resize());
        this.observer.observe(canvas);
    }

    draw(columns: Position['columns']) {
        if (this.disposed || columns.every((stack, index) => stack.length === this.previous?.[index].length)) {
            return;
        }
        cancelAnimationFrame(this.frame);
        let dropped: THREE.Mesh | undefined;
        let added = 0;
        for (const [index, mesh] of this.discs.entries()) {
            const column = Math.floor(index / height);
            const row = index % height;
            const seat = columns[column][row];
            mesh.visible = seat !== undefined;
            if (!mesh.visible) {
                continue;
            }
            mesh.position.set(column + .5, row + .5, 0);
            mesh.material = this.paints[seat];
            if (this.previous && this.previous[column][row] === undefined) {
                dropped = mesh;
                added++;
            }
        }
        this.previous = columns;
        if (dropped && added === 1 && !this.reducedMotion.matches) {
            this.drop(dropped);
        }
        this.resize();
    }

    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        cancelAnimationFrame(this.frame);
        this.observer.disconnect();
        this.disc.dispose();
        this.paints.forEach((paint) => paint.dispose());
        this.renderer.dispose();
        this.renderer.forceContextLoss();
    }

    private drop(mesh: THREE.Mesh) {
        const landing = mesh.position.y;
        const distance = height + .5 - landing;
        const start = performance.now();
        const animate = (now: number) => {
            const elapsed = Math.max(0, now - start) / 1000;
            const fallen = 55 * elapsed * elapsed;
            mesh.position.y = height + .5 - Math.min(distance, fallen);
            this.renderer.render(this.scene, this.camera);
            if (fallen < distance) {
                this.frame = requestAnimationFrame(animate);
            }
        };
        animate(start);
    }

    private resize() {
        const canvas = this.renderer.domElement;
        if (this.disposed || !canvas.clientWidth || !canvas.clientHeight) {
            return;
        }
        this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
        this.renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
        this.renderer.render(this.scene, this.camera);
    }
}
