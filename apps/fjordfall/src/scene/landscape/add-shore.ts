import { COVE_GROUND } from '../../world/cove.ts';
import type { LandscapeBlocks } from './landscape-blocks.ts';

export function addShore(blocks: LandscapeBlocks, random: () => number): void {
    const [nearBank, bridge, farBank] = COVE_GROUND;
    for (const bank of [nearBank, farBank]) {
        const direction = bank === nearBank ? -1 : 1;
        const edge = bank === nearBank ? bank.minZ : bank.maxZ;
        addWildflowers(blocks, edge + direction * 0.4, random);
        for (const side of [-1, 1]) {
            for (let x = bridge.maxX + 0.75; x < bank.maxX; x += 1.1) {
                const z = edge + direction * (1.4 + random() * 0.35);
                const height = 0.45 + random() * 2.36;
                blocks.add([x * side, height / 2 - 3.6, z], [1.1, height, 1.7], 0x69696c);
                blocks.add([x * side, height - 3.6, z], [1.11, 0.15, 1.71], 0x958d78);
                blocks.add([x * side, -3.45, z + direction], [1.15, 0.15, 1.25 + random()], 0x3fadb1);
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
}

function addWildflowers(blocks: LandscapeBlocks, z: number, random: () => number): void {
    const [bank, bridge] = COVE_GROUND;
    for (const side of [-1, 1]) {
        for (let x = bridge.maxX + 0.6; x < bank.maxX; x += 0.85) {
            const height = random() * 0.7;
            blocks.add([side * x, height / 2 - 1.85, z], [0.85, height + 3.5, 0.78], 0x898078);
            blocks.add([side * x, height - 0.05, z], [0.85, 0.1, 0.78], 0x88a140);
            for (let i = 0; i < 4; i++) {
                const stemX = side * x + random() * 0.7 - 0.35;
                const stemZ = z + random() * 0.5 - 0.25;
                const length = 0.14 + random() * 0.28;
                blocks.add([stemX, height + length / 2, stemZ], [0.07, length, 0.07], 0x839320);
                if (random() < 0.3) {
                    blocks.add([stemX, height + length, stemZ], [0.12, 0.13, 0.12], i % 2 ? 0xffad47 : 0xe085b1);
                }
            }
        }
    }
}
