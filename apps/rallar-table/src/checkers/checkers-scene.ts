import * as THREE from 'three';

import type { Piece } from './checkers.ts';

function createBoardTexture(): THREE.Texture {
    const size = 1024;
    const squareSize = size / 8;
    const pixels = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const row = Math.floor(y / squareSize);
            const column = Math.floor(x / squareSize);
            const localX = x % squareSize;
            const localY = y % squareSize;
            const phase = row * 7.3 + column * 4.7;
            const wave = Math.sin(localX * 0.037 + phase) * 2.1 + Math.sin(localX * 0.095 - phase) * 0.7;
            const grain = Math.sin(localY * 0.47 + wave + phase) + 0.7 * Math.sin(localY * 0.19 + wave);
            const fiber = Math.sin(localY * 1.53 + 2 * wave) * Math.sin(localX * 0.21 + phase);
            const speckle = Math.sin(x * 73.1 + y * 27.3) * Math.cos(x * 17.7 - y * 43.9);
            // DataTexture rows start at the bottom, whereas board rows start at the top.
            const light = (7 - row + column) % 2 === 0;
            const variation = light ? grain * 4 + fiber * 2 + speckle * 2 : grain * 1.8 + speckle * 2.3;
            const color = light ? [231, 190, 139] : [24, 60, 40];
            const pixel = (y * size + x) * 4;
            pixels[pixel] = color[0] + variation;
            pixels[pixel + 1] = color[1] + variation;
            pixels[pixel + 2] = color[2] + variation;
            pixels[pixel + 3] = 255;
        }
    }
    const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return texture;
}

function createPieceGeometry(): THREE.LatheGeometry {
    const profile: readonly (readonly [number, number])[] = [
        [0, 0.01],
        [0.32, 0.01],
        [0.36, 0.025],
        [0.385, 0.06],
        [0.39, 0.105],
        [0.385, 0.135],
        [0.37, 0.159],
        [0.35, 0.173],
        [0.328, 0.177],
        [0.313, 0.171],
        [0.306, 0.16],
        [0.295, 0.16],
        [0.282, 0.175],
        [0.262, 0.179],
        [0.25, 0.168],
        [0.242, 0.156],
        [0.232, 0.156],
        [0.219, 0.174],
        [0.20, 0.18],
        [0.187, 0.169],
        [0.178, 0.156],
        [0.167, 0.156],
        [0.155, 0.173],
        [0.135, 0.178],
        [0.12, 0.164],
        [0, 0.164]
    ];
    const geometry = new THREE.LatheGeometry(profile.map(([radius, height]) => new THREE.Vector2(radius, height)), 64);
    geometry.rotateX(Math.PI / 2);
    return geometry;
}

function createShadowTexture(): THREE.Texture {
    const size = 64;
    const pixels = new Uint8Array(size * size * 4);
    for (let row = 0; row < size; row++) {
        for (let column = 0; column < size; column++) {
            const distance = Math.hypot(row - 32, column - 32) / 32;
            const pixel = (row * size + column) * 4;
            pixels[pixel + 3] = 165 * Math.max(0, 1 - distance ** 3) ** 2;
        }
    }
    const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
}

function toSquareCenter(index: number): THREE.Vector3 {
    return new THREE.Vector3(index % 8 - 3.5, 3.5 - Math.floor(index / 8), 0);
}

function createPieceGroup(
    piece: Piece,
    geometry: THREE.BufferGeometry,
    material: THREE.Material
): THREE.Group {
    const group = new THREE.Group();
    group.add(new THREE.Mesh(geometry, material));
    if (piece.endsWith('King')) {
        const crown = new THREE.Mesh(geometry, material);
        crown.position.z = 0.16;
        crown.scale.setScalar(0.93);
        group.add(crown);
    }
    return group;
}

export class CheckersScene {
    private readonly canvas: HTMLCanvasElement;
    private readonly renderer: THREE.WebGLRenderer;
    private readonly camera = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.1, 20);
    private readonly scene = new THREE.Scene();
    private readonly piecesGroup = new THREE.Group();
    private readonly boardTexture = createBoardTexture();
    private readonly boardGeometry = new THREE.PlaneGeometry(8, 8);
    private readonly boardMaterial = new THREE.MeshBasicMaterial({ map: this.boardTexture });
    private readonly pieceGeometry = createPieceGeometry();
    private readonly redMaterial = new THREE.MeshStandardMaterial({ color: 0xa92c16, roughness: 0.4, metalness: 0.02 });
    private readonly ivoryMaterial = new THREE.MeshStandardMaterial({
        color: 0xf4d4a0,
        roughness: 0.48,
        metalness: 0.02
    });
    private readonly shadowTexture = createShadowTexture();
    private readonly shadowGeometry = new THREE.PlaneGeometry(1.06, 1.06);
    private readonly shadowMaterial = new THREE.MeshBasicMaterial({
        map: this.shadowTexture,
        transparent: true,
        depthWrite: false
    });
    private readonly resizeObserver: ResizeObserver;
    private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    private pieces: readonly (Piece | undefined)[] = [];
    private animationFrame = 0;
    private disposed = false;
    private contextLost = false;

    constructor(canvas: HTMLCanvasElement) {
        this.canvas = canvas;
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
        this.camera.position.set(0, 0, 12);
        this.scene.add(new THREE.Mesh(this.boardGeometry, this.boardMaterial), this.piecesGroup);
        this.scene.add(new THREE.AmbientLight(0xffffff, 1.9));
        const daylight = new THREE.DirectionalLight(0xfff3dc, 2.35);
        daylight.position.set(-4, 5, 8);
        this.scene.add(daylight);
        const fill = new THREE.DirectionalLight(0xffdbbb, 0.45);
        fill.position.set(5, -5, 2);
        this.scene.add(fill);

        canvas.addEventListener('webglcontextlost', this.loseContext);
        canvas.addEventListener('webglcontextrestored', this.restoreContext);
        this.resizeObserver = new ResizeObserver(this.resize);
        this.resizeObserver.observe(canvas);
        this.resize();
    }

    draw(pieces: readonly (Piece | undefined)[]): void {
        if (this.disposed || pieces.every((piece, index) => piece === this.pieces[index])) {
            return;
        }
        cancelAnimationFrame(this.animationFrame);
        this.piecesGroup.clear();
        const newSquares = pieces.flatMap((piece, index) => piece && !this.pieces[index] ? [index] : []);
        for (let index = 0; index < pieces.length; index++) {
            const piece = pieces[index];
            if (!piece) {
                continue;
            }
            const material = piece.startsWith('red') ? this.redMaterial : this.ivoryMaterial;
            const group = createPieceGroup(piece, this.pieceGeometry, material);
            const shadow = new THREE.Mesh(this.shadowGeometry, this.shadowMaterial);
            shadow.position.set(0.035, -0.05, 0.005);
            group.add(shadow);
            group.position.copy(toSquareCenter(index));
            this.piecesGroup.add(group);
            if (newSquares.length === 1 && newSquares[0] === index) {
                const previous = this.pieces.findIndex((old, oldIndex) =>
                    old?.startsWith(piece.startsWith('red') ? 'red' : 'ivory') && !pieces[oldIndex]
                );
                if (previous >= 0 && !this.reducedMotion.matches && !this.contextLost) {
                    this.animateMove(group, toSquareCenter(previous));
                }
            }
        }
        this.pieces = [...pieces];
        this.render();
    }

    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        cancelAnimationFrame(this.animationFrame);
        this.resizeObserver.disconnect();
        this.canvas.removeEventListener('webglcontextlost', this.loseContext);
        this.canvas.removeEventListener('webglcontextrestored', this.restoreContext);
        this.scene.clear();
        this.boardGeometry.dispose();
        this.pieceGeometry.dispose();
        this.shadowGeometry.dispose();
        this.boardMaterial.dispose();
        this.redMaterial.dispose();
        this.ivoryMaterial.dispose();
        this.shadowMaterial.dispose();
        this.boardTexture.dispose();
        this.shadowTexture.dispose();
        this.renderer.dispose();
    }

    private readonly resize = (): void => {
        if (!this.disposed && !this.contextLost) {
            const { clientWidth, clientHeight } = this.canvas;
            if (clientWidth && clientHeight) {
                this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
                this.renderer.setSize(clientWidth, clientHeight, false);
                this.render();
            }
        }
    };

    private readonly loseContext = (event: Event): void => {
        event.preventDefault();
        this.contextLost = true;
        cancelAnimationFrame(this.animationFrame);
    };

    private readonly restoreContext = (): void => {
        this.contextLost = false;
        const pieces = this.pieces;
        this.pieces = [];
        this.draw(pieces);
        this.resize();
    };

    private animateMove(group: THREE.Group, from: THREE.Vector3): void {
        const destination = group.position.clone();
        const started = performance.now();
        group.position.copy(from);
        const step = (now: number): void => {
            const progress = this.reducedMotion.matches ? 1 : Math.min(1, (now - started) / 170);
            group.position.lerpVectors(from, destination, 1 - (1 - progress) ** 3);
            this.render();
            if (progress < 1) {
                this.animationFrame = requestAnimationFrame(step);
            }
        };
        this.animationFrame = requestAnimationFrame(step);
    }

    private render(): void {
        if (!this.disposed && !this.contextLost) {
            this.renderer.render(this.scene, this.camera);
        }
    }
}
