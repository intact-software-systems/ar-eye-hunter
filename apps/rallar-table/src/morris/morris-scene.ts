import * as THREE from 'three';

interface Centre {
    readonly x: number;
    readonly y: number;
}

export class MorrisScene {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly camera = new THREE.OrthographicCamera(0, 8, 8, 0, .1, 20);
    private readonly scene = new THREE.Scene();
    private readonly geometry = new THREE.SphereGeometry(.394, 48, 32);
    private readonly ivory = new THREE.MeshStandardMaterial({ color: 0xffebc9, roughness: .36 });
    private readonly onyx = new THREE.MeshStandardMaterial({ color: 0x19232c, roughness: .29 });
    private readonly stones: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>[];
    private readonly observer: ResizeObserver;
    private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    private frame = 0;
    private disposed = false;

    constructor(canvas: HTMLCanvasElement, centres: readonly Centre[], scale = 1) {
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        this.camera.position.z = 10;
        const windowLight = new THREE.DirectionalLight(0xfff5e0, 2.55);
        windowLight.position.set(-6, 8, 7);
        const rim = new THREE.DirectionalLight(0xc7eaff, 1.35);
        rim.position.set(5, -4, -1);
        this.scene.add(new THREE.AmbientLight(0xfffaf0, 1.55), windowLight, rim);

        this.geometry.scale(scale, scale, .6 * scale);
        this.stones = centres.map(({ x, y }) => {
            const stone = new THREE.Mesh(this.geometry, this.ivory);
            stone.position.set(x, 8 - y, 0);
            stone.visible = false;
            this.scene.add(stone);
            return stone;
        });
        this.observer = new ResizeObserver(() => this.resize());
        this.observer.observe(canvas);
    }

    draw(board: readonly (0 | 1 | null)[]) {
        if (this.disposed) {
            return;
        }
        cancelAnimationFrame(this.frame);
        for (const [index, stone] of this.stones.entries()) {
            const piece = board[index];
            stone.scale.setScalar(piece !== null && !stone.visible && !this.reducedMotion.matches ? .68 : 1);
            stone.visible = piece !== null;
            stone.material = piece === 0 ? this.ivory : this.onyx;
        }
        this.resize();
        if (this.stones.some((stone) => stone.scale.x !== 1)) {
            this.animatePlacement();
        }
    }

    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        cancelAnimationFrame(this.frame);
        this.observer.disconnect();
        this.geometry.dispose();
        this.ivory.dispose();
        this.onyx.dispose();
        this.scene.clear();
        this.renderer.dispose();
        this.renderer.forceContextLoss();
    }

    private resize() {
        const canvas = this.renderer.domElement;
        if (this.disposed || !canvas.clientWidth || !canvas.clientHeight) {
            return;
        }
        const ratio = Math.min(2, window.devicePixelRatio);
        const size = Math.floor(canvas.clientWidth * ratio);
        if (canvas.width !== size || canvas.height !== size) {
            this.renderer.setSize(size, size, false);
        }
        this.renderer.render(this.scene, this.camera);
    }

    private animatePlacement() {
        const arriving = this.stones.filter((stone) => stone.scale.x !== 1);
        const started = performance.now();
        const step = (now: number) => {
            const progress = this.reducedMotion.matches ? 1 : THREE.MathUtils.clamp((now - started) / 160, 0, 1);
            for (const stone of arriving) {
                stone.scale.setScalar(1 - .32 * (1 - progress) ** 3);
            }
            this.renderer.render(this.scene, this.camera);
            if (progress < 1) {
                this.frame = requestAnimationFrame(step);
            }
        };
        this.frame = requestAnimationFrame(step);
    }
}
