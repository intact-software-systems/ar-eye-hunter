import * as THREE from 'three';

import type { Piece, Position } from './hnefatafl.ts';

export class HnefataflScene {
    private readonly renderer: THREE.WebGLRenderer;
    private readonly camera = new THREE.OrthographicCamera(0, 11, 11, 0, .1, 20);
    private readonly scene = new THREE.Scene();
    private readonly shield = new THREE.LatheGeometry([
        new THREE.Vector2(.39, 0),
        new THREE.Vector2(.39, .065),
        new THREE.Vector2(.365, .105),
        new THREE.Vector2(.31, .125),
        new THREE.Vector2(.30, .10),
        new THREE.Vector2(.27, .10),
        new THREE.Vector2(.26, .125),
        new THREE.Vector2(0, .19)
    ], 36);
    private readonly boss = new THREE.SphereGeometry(.113, 24, 12);
    private readonly cross = new THREE.BoxGeometry(.56, .128, .1);
    private readonly edge = new THREE.TorusGeometry(.355, .035, 8, 36);
    private readonly paints = {
        attacker: new THREE.MeshStandardMaterial({ color: 0x352323, roughness: .53 }),
        defender: new THREE.MeshStandardMaterial({ color: 0xffedc4, roughness: .54 }),
        king: new THREE.MeshStandardMaterial({ color: 0x962711, roughness: .44 }),
        gold: new THREE.MeshStandardMaterial({ color: 0xffc84c, metalness: .24, roughness: .34 }),
        iron: new THREE.MeshStandardMaterial({ color: 0xad9f8d, metalness: .42, roughness: .35 })
    };
    private readonly observer: ResizeObserver;
    private disposed = false;

    constructor(canvas: HTMLCanvasElement) {
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        this.camera.position.z = 10;
        this.observer = new ResizeObserver(() => this.render());
        this.observer.observe(canvas);
    }

    draw(board: Position['board']) {
        if (this.disposed) {
            return;
        }
        this.scene.clear();
        const light = new THREE.DirectionalLight(0xfff3df, 2.5);
        light.position.set(-5, 6, 7);
        this.scene.add(light, new THREE.AmbientLight(0xffffff, 1.4));
        for (const [index, piece] of board.entries()) {
            if (piece) {
                const token = this.createToken(piece);
                token.position.set(index % 11 + .5, 10.5 - Math.floor(index / 11), 0);
                this.scene.add(token);
            }
        }
        this.render();
    }

    private createToken(piece: Piece) {
        const token = new THREE.Group();
        const base = new THREE.Mesh(this.shield, this.paints[piece]);
        base.rotation.x = Math.PI / 2;
        token.add(base);
        if (piece === 'king') {
            const rim = new THREE.Mesh(this.edge, this.paints.gold);
            rim.position.z = .12;
            token.add(rim);
            for (const angle of [0, Math.PI / 2]) {
                const arm = new THREE.Mesh(this.cross, this.paints.gold);
                arm.rotation.z = angle;
                arm.position.z = .21;
                token.add(arm);
            }
            token.scale.setScalar(1.14);
        }
        else {
            const pin = new THREE.Mesh(this.boss, piece === 'attacker' ? this.paints.iron : this.paints.gold);
            pin.position.z = .175;
            token.add(pin);
        }
        return token;
    }

    private render() {
        const canvas = this.renderer.domElement;
        if (this.disposed || !canvas.clientWidth || !canvas.clientHeight) {
            return;
        }
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
        this.renderer.render(this.scene, this.camera);
    }

    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.observer.disconnect();
        this.scene.clear();
        this.shield.dispose();
        this.boss.dispose();
        this.edge.dispose();
        this.cross.dispose();
        Object.values(this.paints).forEach((paint) => paint.dispose());
        this.renderer.dispose();
        this.renderer.forceContextLoss();
    }
}
