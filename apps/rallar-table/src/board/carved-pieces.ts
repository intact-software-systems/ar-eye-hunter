import * as THREE from 'three';

export interface CarvedPiece {
    readonly reversed: boolean;
    readonly wood: number;
}

// The labels stay in the accessible board. This transparent layer adds relief over the grid.
export class CarvedPieces {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly camera: THREE.OrthographicCamera;
    private readonly scene = new THREE.Scene();
    private readonly material = new THREE.MeshStandardMaterial({ roughness: .55 });
    private readonly pieces: THREE.InstancedMesh;
    private readonly observer: ResizeObserver;
    private readonly rows: number;

    constructor(canvas: HTMLCanvasElement, shape: 'wedge' | 'disc') {
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        this.rows = shape === 'wedge' ? 9 : 10;
        this.camera = new THREE.OrthographicCamera(0, 9, this.rows, 0, .1, 20);
        this.camera.position.z = 5;
        const light = new THREE.DirectionalLight(0xfff7dd, 2.8);
        light.position.set(-3, 6, 7);
        const face = new THREE.Shape();
        if (shape === 'wedge') {
            face.moveTo(0, .42);
            face.lineTo(.29, .3);
            face.lineTo(.365, -.39);
            face.lineTo(-.365, -.39);
            face.lineTo(-.29, .3);
            face.closePath();
        }
        else {
            face.absarc(0, 0, .405, 0, Math.PI * 2, false);
        }
        const carving = new THREE.ExtrudeGeometry(face, {
            depth: .1,
            bevelSize: .034,
            bevelThickness: .06,
            bevelSegments: 3
        });
        this.pieces = new THREE.InstancedMesh(carving, this.material, 9 * this.rows);
        this.scene.add(this.pieces, light, new THREE.AmbientLight(0xffeedd, 1.1));
        this.observer = new ResizeObserver(() => this.render());
        this.observer.observe(canvas);
    }

    draw(cells: readonly (CarvedPiece | undefined)[]) {
        const matrix = new THREE.Matrix4();
        const color = new THREE.Color();
        this.pieces.count = 0;
        cells.forEach((piece, index) => {
            if (!piece) {
                return;
            }
            matrix.makeRotationZ(piece.reversed ? Math.PI : 0);
            matrix.setPosition(index % 9 + .5, this.rows - Math.floor(index / 9) - .5, 0);
            this.pieces.setMatrixAt(this.pieces.count, matrix);
            this.pieces.setColorAt(this.pieces.count++, color.setHex(piece.wood));
        });
        this.pieces.instanceMatrix.needsUpdate = true;
        if (this.pieces.instanceColor) {
            this.pieces.instanceColor.needsUpdate = true;
        }
        this.pieces.computeBoundingSphere();
        this.render();
    }

    private render() {
        const canvas = this.renderer.domElement;
        if (!canvas.clientWidth || !canvas.clientHeight) {
            return;
        }
        const ratio = Math.min(2, window.devicePixelRatio);
        const width = Math.round(canvas.clientWidth * ratio);
        const height = Math.round(canvas.clientHeight * ratio);
        if (width !== canvas.width || height !== canvas.height) {
            this.renderer.setSize(width, height, false);
        }
        this.renderer.render(this.scene, this.camera);
    }

    dispose() {
        this.observer.disconnect();
        this.pieces.dispose();
        this.pieces.geometry.dispose();
        this.material.dispose();
        this.renderer.dispose();
        this.renderer.forceContextLoss();
    }
}
