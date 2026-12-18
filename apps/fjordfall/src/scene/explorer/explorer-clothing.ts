import type * as THREE from 'three';

import type { Explorer } from '../../controls/explorer/explorer.ts';
import type { Wearable, WearSlot } from '../../controls/explorer/wearable.ts';
import { colours } from '../../drawing/palette.ts';
import { LandscapeBlocks } from '../landscape/landscape-blocks.ts';
import { gold, ink } from './explorer-palette.ts';

interface Mounts {
    readonly torso: THREE.Group;
    readonly head: THREE.Object3D;
    readonly boots: readonly THREE.Object3D[];
}

interface Fit {
    readonly width: number;
    readonly height: number;
    readonly depth: number;
    readonly side?: number;
}

// A front-facing drawing reads left to right when looking toward +Z.
// Keep square pixels, blank holes and the aspect ratio of the original.
function artwork(slot: WearSlot, art: Wearable, fit: Fit) {
    const blocks = new LandscapeBlocks();
    const step = Math.min(fit.width / art.width, fit.height / art.height);
    const direction = fit.side ?? (slot === 'Cape' || slot === 'Backpack' ? 1 : -1);
    const hinge = slot === 'Wings' ? art.width / 2 : 0;
    const top = slot === 'Cape' ? art.height / 2 : 0;
    function stamp(facing: number, z: number) {
        for (const [i, colour] of art.inks.entries()) {
            if (!colour) {
                continue;
            }
            const x = facing * (i % art.width + .5 - art.width / 2 + hinge) * step;
            const y = (art.height / 2 - Math.floor(i / art.width) - .5 - top) * step;
            const paint = Number.parseInt(colours[colour - 1].slice(1), 16);
            blocks.add([x, y, z], [step, step, fit.depth], paint);
        }
    }
    if (slot === 'Boots') {
        // Stamp the toes and heels independently so both read the right way round.
        const offset = (9 - fit.depth) / 2;
        stamp(-1, -offset);
        stamp(1, offset);
    }
    else {
        stamp(direction, 0);
    }
    if (slot === 'Helmet') {
        // The visor and shell sit behind the drawing, above the eyebrows.
        blocks.add([0, -.6, 8.2], [18.4, 6.4, 15], ink);
        blocks.add([0, 3.1, 8.2], [15, 1.2, 13], gold);
        blocks.add([0, -4, 8], [19, 1, 16], gold);
    }
    const mesh = blocks.createMesh(null);
    mesh.name = slot;
    return mesh;
}

export function dressExplorer(wear: NonNullable<Explorer['wear']>, { head, torso, boots }: Mounts) {
    if (wear.Badge) {
        const badge = artwork('Badge', wear.Badge, { width: 9, height: 7, depth: 2 });
        badge.position.set(0, 25.8, -5.6);
        torso.add(badge);
    }
    if (wear.Helmet) {
        const helmet = artwork('Helmet', wear.Helmet, { width: 18, height: 9, depth: 2 });
        helmet.position.set(0, 8, -8.4);
        head.add(helmet);
    }
    if (wear.Face) {
        const mask = artwork('Face', wear.Face, { width: 16, height: 10, depth: 3 });
        mask.position.set(0, -1.25, -8.15);
        head.add(mask);
    }
    if (wear.Boots) {
        for (const boot of boots) {
            const toes = artwork('Boots', wear.Boots, { width: 5.4, height: 4.6, depth: 2.5 });
            toes.position.set(0, -1.4, -.5);
            boot.add(toes);
        }
    }
    if (wear.Backpack) {
        const pack = artwork('Backpack', wear.Backpack, { width: 12, height: 14, depth: 5.4 });
        pack.position.set(0, 23, 7);
        torso.add(pack);
    }
    const wings: THREE.InstancedMesh[] = [];
    if (wear.Wings) {
        for (const side of [-1, 1]) {
            const wing = artwork('Wings', wear.Wings, { width: 19, height: 17, depth: 2, side });
            wing.position.set(side * 5.8, 26, 5);
            wing.rotation.y = -side * .24;
            torso.add(wing);
            wings.push(wing);
        }
    }
    const cape = wear.Cape && artwork('Cape', wear.Cape, { width: 15, height: 19, depth: 1.3 });
    if (cape) {
        cape.position.set(0, 30, 6.5);
        torso.add(cape);
    }
    return (seconds: number) => {
        if (cape) {
            cape.rotation.x = -.32 - .1 * Math.sin(3 * seconds);
        }
        const lift = .22 + .13 * Math.sin(4 * seconds);
        for (const wing of wings) {
            wing.rotation.z = Math.sign(wing.position.x) * lift;
        }
    };
}
