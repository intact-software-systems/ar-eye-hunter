import type { Piece, PieceSymbol } from 'chess.js';
import * as THREE from 'three';

const base = [[.31, 0], [.33, .025], [.33, .075], [.29, .095], [.27, .15], [.29, .165], [.29, .19], [.22, .21]];
const stem = [[.17, .28], [.12, .43], [.15, .53], [.23, .545], [.23, .59], [.15, .62]];
const profiles: Record<PieceSymbol, number[][]> = {
    p: [...base, [.15, .26], [.11, .35], [.19, .38], [.19, .42], [.11, .45], [0, .45]],
    n: [...base, [0, .21]],
    r: [...base, [.2, .48], [.29, .53], [.29, .63], [0, .63]],
    b: [...base, ...stem, [.18, .69], [.15, .76], [.05, .86], [0, .89]],
    q: [...base, ...stem, [.16, .67], [.26, .79], [.25, .81], [0, .81]],
    k: [...base, ...stem, [.21, .71], [.21, .75], [0, .75]]
};

export class ChessScene {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly scene = new THREE.Scene();
    private readonly camera = new THREE.OrthographicCamera(0, 8, 8, 0, .1, 20);
    private readonly pieces = new THREE.Group();
    private readonly models = new Map<string, THREE.Group>();
    private readonly observer: ResizeObserver;
    private disposed = false;

    constructor(canvas: HTMLCanvasElement) {
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        this.camera.position.z = 10;
        const light = new THREE.DirectionalLight(0xfff3e0, 2.6);
        light.position.set(-5, 7, 4);
        const rim = new THREE.DirectionalLight(0xffdec2, 2);
        rim.position.set(4, 2, -2);
        this.scene.add(this.pieces, light, rim, new THREE.AmbientLight(0xfff2e1, 1.15));
        this.observer = new ResizeObserver(() => this.render());
        this.observer.observe(canvas);
    }

    draw(board: readonly (Piece | undefined)[]) {
        this.pieces.clear();
        for (const [index, piece] of board.entries()) {
            if (!piece) {
                continue;
            }
            const key = piece.color + piece.type;
            let model = this.models.get(key);
            if (!model) {
                model = createPiece(piece);
                this.models.set(key, model);
            }
            const figure = model.clone();
            figure.position.set(index % 8 + .5, 7.09 - Math.floor(index / 8), 0);
            this.pieces.add(figure);
        }
        this.render();
    }

    private render() {
        const canvas = this.renderer.domElement;
        if (this.disposed || !canvas.clientWidth) {
            return;
        }
        const size = Math.round(canvas.clientWidth * Math.min(window.devicePixelRatio, 2));
        if (canvas.width !== size) {
            this.renderer.setSize(size, size, false);
        }
        this.renderer.render(this.scene, this.camera);
    }

    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.observer.disconnect();
        const materials = new Set<THREE.Material>();
        for (const piece of this.models.values()) {
            piece.traverse((child) => {
                if (child instanceof THREE.Mesh) {
                    child.geometry.dispose();
                    materials.add(child.material);
                }
            });
        }
        for (const material of materials) {
            material.dispose();
        }
        this.renderer.dispose();
        this.renderer.forceContextLoss();
    }
}

function createPiece({ color, type }: Piece) {
    const material = new THREE.MeshStandardMaterial({ color: color === 'w' ? 0xffebbf : 0x32251e, roughness: .36 });
    const figure = new THREE.Group();
    const outline = profiles[type].map(([x, y]) => new THREE.Vector2(x, y));
    figure.add(new THREE.Mesh(new THREE.LatheGeometry(outline, 36), material));
    function add(shape: THREE.BufferGeometry, x: number, y: number) {
        const mesh = new THREE.Mesh(shape, material);
        mesh.position.set(x, y, 0);
        figure.add(mesh);
        return mesh;
    }
    if (type === 'k') {
        add(new THREE.BoxGeometry(.07, .23, .08), 0, .85);
        add(new THREE.BoxGeometry(.22, .065, .08), 0, .88);
    }
    else if (type === 'r') {
        for (const x of [-.22, 0, .22]) {
            add(new THREE.BoxGeometry(.14, .12, .2), x, .68);
        }
    }
    else if (type === 'n') {
        add(createKnight(), 0, 0);
        const eye = add(new THREE.SphereGeometry(.027), -.1, .68);
        eye.position.z = color === 'w' ? .12 : -.12;
        figure.rotation.y = color === 'w' ? 0 : Math.PI;
    }
    else if (type === 'q') {
        for (const x of [-.22, -.11, 0, .11, .22]) {
            add(new THREE.SphereGeometry(.052), x, x === 0 ? .875 : .825);
        }
    }
    else if (type === 'b') {
        add(new THREE.SphereGeometry(.05), 0, .88);
    }
    else {
        add(new THREE.SphereGeometry(.19, 28, 18), 0, .59);
        figure.scale.setScalar(.86);
    }
    figure.rotation.x = .16;
    figure.scale.multiplyScalar(.94);
    return figure;
}

function createKnight() {
    const profile = new THREE.Shape();
    profile.moveTo(-.24, .22);
    profile.bezierCurveTo(-.23, .36, -.06, .39, -.04, .54);
    profile.lineTo(-.29, .43);
    profile.lineTo(-.37, .55);
    profile.lineTo(-.15, .77);
    profile.lineTo(-.14, .9);
    profile.lineTo(-.02, .815);
    profile.bezierCurveTo(.22, .8, .32, .48, .26, .22);
    profile.closePath();
    const geometry = new THREE.ExtrudeGeometry(profile, {
        depth: .17,
        bevelSize: .023,
        bevelThickness: .035,
        bevelSegments: 4
    });
    return geometry.translate(0, 0, -.085);
}
