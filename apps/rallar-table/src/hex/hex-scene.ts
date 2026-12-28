import * as THREE from 'three';

export interface HexFrame {
    readonly width: number;
    readonly height: number;
    readonly centers: readonly { readonly x: number; readonly y: number; }[];
    readonly board: readonly (0 | 1 | null)[];
}

export class HexScene {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly camera = new THREE.OrthographicCamera();
    private readonly scene = new THREE.Scene();
    private readonly observer: ResizeObserver;
    private readonly tile = new THREE.CylinderGeometry(.55, .574, .14, 6).rotateX(Math.PI / 2);
    private readonly maple = new THREE.MeshStandardMaterial({ color: 0xefc68b, roughness: .8 });
    private readonly stone = new THREE.SphereGeometry(.425, 36, 20).scale(1, 1, .55);
    private readonly enamel = new THREE.MeshStandardMaterial({ roughness: .29 });
    private readonly colours = [new THREE.Color(0xd51e18), new THREE.Color(0x095ab8)];
    private tiles: THREE.InstancedMesh | undefined;
    private stones: THREE.InstancedMesh | undefined;
    private disposed = false;

    constructor(canvas: HTMLCanvasElement) {
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        this.camera.position.z = 10;
        const light = new THREE.DirectionalLight(0xfff7ec, 2.5);
        light.position.set(-4, 6, 8);
        this.scene.add(light, new THREE.AmbientLight(0xffffff, 1.2));
        this.observer = new ResizeObserver(() => this.render());
        this.observer.observe(canvas);
    }

    draw({ width, height, centers, board }: HexFrame) {
        if (this.disposed) {
            return;
        }
        const transform = new THREE.Matrix4();
        if (!this.tiles || !this.stones) {
            this.camera.left = 0;
            this.camera.right = width;
            this.camera.top = height;
            this.camera.bottom = 0;
            this.camera.updateProjectionMatrix();
            this.tiles = new THREE.InstancedMesh(this.tile, this.maple, centers.length);
            this.stones = new THREE.InstancedMesh(this.stone, this.enamel, centers.length);
            this.scene.add(this.tiles, this.stones);
            for (const [index, { x, y }] of centers.entries()) {
                this.tiles.setMatrixAt(index, transform.makeTranslation(x, height - y, 0));
            }
        }
        this.stones.count = 0;
        for (const [index, side] of board.entries()) {
            if (side !== null) {
                const { x, y } = centers[index];
                this.stones.setMatrixAt(this.stones.count, transform.makeTranslation(x, height - y, .14));
                this.stones.setColorAt(this.stones.count, this.colours[side]);
                this.stones.count++;
            }
        }
        this.stones.instanceMatrix.needsUpdate = true;
        if (this.stones.instanceColor) {
            this.stones.instanceColor.needsUpdate = true;
        }
        this.stones.computeBoundingSphere();
        this.render();
    }

    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.observer.disconnect();
        this.tiles?.dispose();
        this.stones?.dispose();
        this.tile.dispose();
        this.stone.dispose();
        this.maple.dispose();
        this.enamel.dispose();
        this.scene.clear();
        this.renderer.dispose();
        this.renderer.forceContextLoss();
    }

    private render() {
        const canvas = this.renderer.domElement;
        if (this.disposed || !canvas.clientWidth || !canvas.clientHeight) {
            return;
        }
        const ratio = Math.min(window.devicePixelRatio, 2);
        const width = Math.round(canvas.clientWidth * ratio);
        const height = Math.round(canvas.clientHeight * ratio);
        if (canvas.width !== width || canvas.height !== height) {
            this.renderer.setSize(width, height, false);
        }
        this.renderer.render(this.scene, this.camera);
    }
}
