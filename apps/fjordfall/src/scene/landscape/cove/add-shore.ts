import * as THREE from 'three';

import { COVE_GROUND } from '../../../world/cove.ts';
import type { LandscapeBlocks } from '../landscape-blocks.ts';

interface FlowerLedge {
    readonly x: number;
    readonly first: number;
    readonly end: number;
}

const ledgeWidth = .85;

export class CoveShore {
    private readonly ledges: readonly FlowerLedge[];
    private readonly mesh: THREE.InstancedMesh;
    private readonly raised = new Map<number, THREE.Matrix4>();

    constructor(ledges: readonly FlowerLedge[], mesh: THREE.InstancedMesh) {
        this.ledges = ledges;
        this.mesh = mesh;
    }

    openLandings(x: number, width: number) {
        const lowered = new THREE.Matrix4();
        for (const ledge of this.ledges) {
            if (Math.abs(ledge.x - x) >= (ledgeWidth + width) / 2) {
                continue;
            }
            for (let i = ledge.first; i < ledge.end; i++) {
                const original = new THREE.Matrix4();
                this.mesh.getMatrixAt(i, original);
                this.raised.set(i, original);
                // Sink the entire patch, including its tallest flowers, below the deck's underside.
                this.mesh.setMatrixAt(i, lowered.makeTranslation(0, -1.4, 0).multiply(original));
            }
        }
        this.mesh.instanceMatrix.needsUpdate = true;
    }

    restore() {
        for (const [i, original] of this.raised) {
            this.mesh.setMatrixAt(i, original);
        }
        this.raised.clear();
        this.mesh.instanceMatrix.needsUpdate = true;
    }
}

export function addShore(blocks: LandscapeBlocks, random: () => number): readonly FlowerLedge[] {
    const ledges: FlowerLedge[] = [];
    const [nearBank, bridge, farBank] = COVE_GROUND;
    for (const bank of [nearBank, farBank]) {
        const direction = bank === nearBank ? -1 : 1;
        const edge = bank === nearBank ? bank.minZ : bank.maxZ;
        ledges.push(...addWildflowers(blocks, edge + direction * 0.4, random));
        for (const side of [-1, 1]) {
            for (let x = bridge.maxX + 0.75; x < bank.maxX; x += 1.1) {
                const z = edge + direction * (1 + random() * 0.16);
                const height = 0.45 + random() * 2.36;
                blocks.add([x * side, height / 2 - 3.6, z], [1.1, height, 1.1], 0x69696c);
                blocks.add([x * side, height - 3.6, z], [1.11, 0.15, 1.11], 0x958d78);
                blocks.add([x * side, -3.45, z + direction * .53], [1.15, 0.15, .4 + random() * .18], 0x3fadb1);
            }
            for (let z = bank.minZ; z < bank.maxZ; z++) {
                const width = 1 + random() * 2.5;
                const x = side * (bank.maxX + width / 2);
                const height = random() * 2;
                blocks.add([x, height / 2 - 3.5, z + 0.5], [width, height + 3, 1], 0x766e66);
                blocks.add([x, height - 2, z + 0.5], [width, 0.3, 1], 0x668344);
            }
        }
    }
    return ledges;
}

function addWildflowers(blocks: LandscapeBlocks, z: number, random: () => number): FlowerLedge[] {
    const ledges: FlowerLedge[] = [];
    const [bank, bridge] = COVE_GROUND;
    for (const side of [-1, 1]) {
        for (let x = bridge.maxX + 0.6; x < bank.maxX; x += ledgeWidth) {
            const first = blocks.count;
            const height = random() * 0.7;
            blocks.add([side * x, height / 2 - 1.85, z], [ledgeWidth, height + 3.5, 0.78], 0x898078);
            blocks.add([side * x, height - 0.05, z], [ledgeWidth, 0.1, 0.78], 0x88a140);
            for (let i = 0; i < 4; i++) {
                const stemX = side * x + random() * 0.7 - 0.35;
                const stemZ = z + random() * 0.5 - 0.25;
                const length = 0.14 + random() * 0.28;
                blocks.add([stemX, height + length / 2, stemZ], [0.07, length, 0.07], 0x839320);
                if (random() < 0.3) {
                    blocks.add([stemX, height + length, stemZ], [0.12, 0.13, 0.12], i % 2 ? 0xffad47 : 0xe085b1);
                }
            }
            ledges.push({ x: side * x, first, end: blocks.count });
        }
    }
    return ledges;
}
