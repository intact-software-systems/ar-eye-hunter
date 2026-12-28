import * as THREE from 'three';

export class ReversiScene {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly camera = new THREE.OrthographicCamera(0, 8, 8, 0, .1, 20);
    private readonly scene = new THREE.Scene();
    private readonly face = new THREE.LatheGeometry([
        new THREE.Vector2(.42, 0),
        new THREE.Vector2(.42, .045),
        new THREE.Vector2(.416, .06),
        new THREE.Vector2(.4, .07),
        new THREE.Vector2(.38, .074),
        new THREE.Vector2(0, .074)
    ], 48);
    private readonly black = new THREE.MeshStandardMaterial({ color: 0x151820, roughness: .34 });
    private readonly white = new THREE.MeshStandardMaterial({ color: 0xfff0da, roughness: .47 });
    private readonly discs: THREE.Group[];
    private readonly observer: ResizeObserver;
    private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    private previous: readonly (0 | 1 | undefined)[] = [];
    private frame = 0;
    private disposed = false;

    constructor(canvas: HTMLCanvasElement) {
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        this.camera.position.z = 10;
        const light = new THREE.DirectionalLight(0xfff6e4, 2.3);
        light.position.set(-4, 6, 8);
        this.scene.add(light, new THREE.AmbientLight(0xffffff, 1.25));
        this.discs = Array.from({ length: 64 }, (_, index) => {
            const disc = new THREE.Group();
            const reverse = new THREE.Mesh(this.face, this.white);
            reverse.rotation.x = Math.PI;
            disc.add(new THREE.Mesh(this.face, this.black), reverse);
            disc.position.set(index % 8 + .5, 7.5 - Math.floor(index / 8), 0);
            disc.visible = false;
            this.scene.add(disc);
            return disc;
        });
        this.observer = new ResizeObserver(() => this.resize());
        this.observer.observe(canvas);
    }

    draw(board: readonly (0 | 1 | undefined)[]) {
        if (this.disposed || board.every((disc, index) => disc === this.previous[index])) {
            return;
        }
        cancelAnimationFrame(this.frame);
        const added = board.filter((disc, index) => disc !== undefined && this.previous[index] === undefined);
        const flipped: number[] = [];
        for (const [index, disc] of this.discs.entries()) {
            const side = board[index];
            disc.visible = side !== undefined;
            disc.position.z = 0;
            if (side === undefined) {
                continue;
            }
            disc.rotation.x = side === 0 ? Math.PI / 2 : -Math.PI / 2;
            if (this.previous[index] !== undefined && this.previous[index] !== side) {
                flipped.push(index);
            }
        }
        this.previous = board;
        if (added.length === 1 && flipped.length && !this.reducedMotion.matches) {
            this.animateFlip(flipped);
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
        this.face.dispose();
        this.black.dispose();
        this.white.dispose();
        this.scene.clear();
        this.renderer.dispose();
        this.renderer.forceContextLoss();
    }

    private resize() {
        const canvas = this.renderer.domElement;
        if (this.disposed || !canvas.clientWidth) {
            return;
        }
        const size = Math.floor(canvas.clientWidth * Math.min(window.devicePixelRatio, 2));
        this.renderer.setSize(size, size, false);
        this.renderer.render(this.scene, this.camera);
    }

    private animateFlip(flipped: readonly number[]) {
        const started = performance.now();
        const step = (now: number) => {
            const progress = this.reducedMotion.matches ? 1 : THREE.MathUtils.clamp((now - started) / 290, 0, 1);
            for (const index of flipped) {
                const disc = this.discs[index];
                const angle = this.previous[index] === 0 ? Math.PI / 2 : -Math.PI / 2;
                disc.rotation.x = -angle * Math.cos(Math.PI * progress);
                disc.position.z = .45 * Math.sin(progress * Math.PI);
            }
            this.renderer.render(this.scene, this.camera);
            if (progress < 1) {
                this.frame = requestAnimationFrame(step);
            }
        };
        step(started);
    }
}
