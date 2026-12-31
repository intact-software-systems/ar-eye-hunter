import {
    BRIDGE_PIER,
    COVE_GROUND,
    SPAWN
} from '../../../world/cove.ts';
import type { LandscapeBlocks } from '../landscape-blocks.ts';

const gravel = [0xb49a80, 0xaf9583, 0xc5ac96, 0xb99e85, 0xc1a58c];
const grass = [0x94ad54, 0x859e4c, 0x8da353, 0x8ea952, 0x9ab355];
const orange = 0xef641f;
const iron = 0x723925;

export function addCrossing(blocks: LandscapeBlocks, random: () => number): void {
    const [nearBank, bridge, farBank] = COVE_GROUND;
    for (const bank of [nearBank, farBank]) {
        addBank(blocks, bank, random);
    }
    addSpawnPad(blocks);
    const span = bridge.maxZ - bridge.minZ;
    for (let z = bridge.minZ; z < bridge.maxZ; z += 0.5) {
        const shadow = (z - bridge.minZ) % 4 === 0;
        blocks.add([0, -0.24, z + 0.25], [bridge.maxX - bridge.minX, 0.48, 0.5], shadow ? 0x7d635e : 0xb88b66);
    }
    for (const x of [bridge.minX - BRIDGE_PIER.offset, bridge.maxX + BRIDGE_PIER.offset]) {
        addTruss(blocks, x);
        for (const y of [-0.46, 0.55, 1.05, 7.65]) {
            blocks.add([x, y, bridge.minZ + span / 2], [0.28, 0.18, span], orange);
        }
    }
}

function addBank(blocks: LandscapeBlocks, bank: (typeof COVE_GROUND)[number], random: () => number): void {
    const [, bridge] = COVE_GROUND;
    const depth = bank.maxZ - bank.minZ;
    blocks.add([0, -2.25, bank.minZ + depth / 2], [bank.maxX - bank.minX, 4, depth], 0x6c6a68);
    for (let x = bank.minX; x < bank.maxX; x++) {
        const palette = x >= bridge.minX && x < bridge.maxX ? gravel : grass;
        for (let z = bank.minZ; z < bank.maxZ; z++) {
            if (x >= SPAWN.x - 1 && x < SPAWN.x + 1 && z >= SPAWN.z - 1 && z < SPAWN.z + 1) {
                continue;
            }

            blocks.add([x + 0.5, -0.125, z + 0.5], [1, 0.25, 1], palette[Math.floor(random() * palette.length)]);
        }
    }
}

function addSpawnPad(blocks: LandscapeBlocks): void {
    const { x, z } = SPAWN;
    blocks.add([x, -0.125, z], [2, 0.25, 2], 0x425965);
    // Boot prints mark the player start. Mint outlines belong to the moving preview.
    for (const side of [-1, 1]) {
        const foot = x + side * 0.35;
        const step = z + side * 0.16;
        blocks.add([foot, 0.01, step - 0.22], [0.42, 0.02, 0.54], 0xffe2a6);
        blocks.add([foot, 0.01, step + 0.3], [0.36, 0.02, 0.29], 0xffe2a6);
    }
}

function addTruss(blocks: LandscapeBlocks, x: number): void {
    const [, bridge] = COVE_GROUND;
    const bay = (bridge.maxZ - bridge.minZ - 0.8) / 4;
    for (let post = 0; post <= 4; post++) {
        const z = bridge.minZ + 0.4 + post * bay;
        blocks.add([x, 3.8, z], [0.44, 7.6, 0.4], orange);
        blocks.add([x, -1.95, z], [BRIDGE_PIER.width, 3.9, 0.78], 0x857b77);
        for (const y of [0.42, 7.62]) {
            blocks.add([x, y, z], [0.58, 0.78, 0.56], 0xb74b21);
            for (const dx of [-0.18, 0.18]) {
                for (const dy of [-0.21, 0.21]) {
                    blocks.add([x + dx, y + dy, z], [0.085, 0.085, 0.61], iron);
                }
            }
        }
        if (x > 0) {
            blocks.add([0, 7.62, z], [x * 2, 0.4, 0.34], orange);
        }
        if (post < 4) {
            blocks.addBeam([x, 0.15, z], [x, 7.5, z + bay], orange);
            blocks.addBeam([x, 7.55, z], [-x, 7.55, z + bay], iron);
        }
    }
}
