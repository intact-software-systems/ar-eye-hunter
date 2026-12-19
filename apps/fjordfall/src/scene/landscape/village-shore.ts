import * as THREE from 'three';
import type { Terrain } from '../../terrain/landscapes.ts';
import { groundLevel, terrainCell } from '../../terrain/voxel-world.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';
import { disposeTree } from '../dispose-tree.ts';
import type { FogLamps } from './fog-lamps.ts';

interface ShoreView {
    readonly level: number;
    readonly seconds: number;
    readonly reduced: boolean;
    readonly night: boolean;
}

class Planting extends THREE.InstancedMesh {
    private readonly mark = new THREE.Object3D();
    constructor(name: string, capacity: number, geometry: THREE.BufferGeometry) {
        super(geometry, new THREE.MeshLambertMaterial(), capacity);
        this.name = name;
        this.count = 0;
    }

    place(
        { color, position, size, lean = 0 }: {
            readonly color: number;
            readonly position: THREE.Vector3Tuple;
            readonly size: THREE.Vector3Tuple;
            readonly lean?: number;
        }
    ) {
        this.mark.position.set(...position);
        this.mark.scale.set(...size);
        this.mark.rotation.set(0, position[0] + position[2], lean);
        this.mark.updateMatrix();
        this.setMatrixAt(this.count, this.mark.matrix);
        this.setColorAt(this.count, new THREE.Color(color));
        this.count++;
    }
}

export class VillageShore extends THREE.Group {
    // Give drawing lights first call on the shared four-lamp pool.
    lightWindows(
        night: boolean,
        objects: ReadonlyMap<string, Pick<CreationMesh, 'root'>>,
        lamps: Pick<FogLamps, 'lightDrawing'>
    ) {
        if (!night) {
            return;
        }
        for (const id of ['doorstep', 'market', 'workshop']) {
            const root = objects.get(id)?.root;
            if (root?.visible) {
                const { x, y, z } = root.position;
                lamps.lightDrawing(
                    { x, y: y + (id === 'market' ? -.4 : id === 'doorstep' ? -.9 : 0), z },
                    id === 'doorstep' ? '#ffae54' : '#ffc870'
                );
            }
        }
    }
    private readonly foam?: Planting;
    private readonly flowers = new Planting('Wildflowers', 96, new THREE.IcosahedronGeometry(1));
    constructor(terrain: Terrain) {
        super();
        const bank = new Planting('Mossy bank', 170, new THREE.DodecahedronGeometry(1));
        const pines = new Planting('Spruce crowns', 36, new THREE.ConeGeometry(1, 1, 8));
        this.add(bank, this.flowers, pines);
        if (openChannel(terrain)) {
            const foam = new Planting('Stream foam', 54, new THREE.IcosahedronGeometry(1));
            for (const edge of [0, 2]) {
                for (let i = 0; i < 24; i++) {
                    if ((i + edge) % 7 === 3 || i % 5 === 1) {
                        continue;
                    }
                    const x = (i - 11.5) * .142;
                    const z = edge + (1 - edge) * (.075 + .08 * (1 + Math.cos(i * 1.64)));
                    foam.place({
                        color: i % 3 === 0 ? 0x8edcf1 : 0xe6ffff,
                        position: [x, .018, z],
                        size: [.078, .023, .037]
                    });
                }
            }
            this.add(foam);
            this.foam = foam;
        }
        for (const side of [-1, 1]) {
            for (const edge of [-2, 4]) {
                for (let i = 0; i < 10; i++) {
                    const x = side * (2.38 + i * .54);
                    const z = edge + Math.sign(edge) * (.12 + .37 * Math.abs(Math.sin(i * 2)));
                    const y = groundLevel(terrain, { x, z });
                    const floor = terrainCell(terrain, { x: Math.floor(x), y: y - 1, z: Math.floor(z) });
                    if (y !== 0 || floor !== 'Grass') {
                        continue;
                    }
                    const size = .17 + .16 * Math.abs(Math.sin(i * 7 + edge));
                    bank.place({
                        color: 0x6b8390,
                        position: [x, y + .025, z],
                        size: [size, size * .75, size * .89],
                        lean: i
                    });
                    bank.place({
                        color: 0x749d50,
                        position: [x, y + size * .51, z],
                        size: [size * .91, size * .41, size * .79]
                    });
                    for (const lean of [-.3, .2]) {
                        bank.place({
                            color: 0x628c45,
                            position: [x + .1, y + .22, z],
                            size: [.048, size * 1.6, .065],
                            lean: lean
                        });
                    }
                    const bloom = i % 3 === 0 ? 0xff8574 : i % 3 === 1 ? 0xffdb70 : 0xfffbe6;
                    this.flowers.place({
                        color: 0x528845,
                        position: [x, y + .18, z + .08],
                        size: [.065, .29, .055],
                        lean: side * .28
                    });
                    this.flowers.place({
                        color: bloom,
                        position: [x - side * .08, y + .46, z + .08],
                        size: [.084, .067, .08]
                    });
                }
            }
            for (const d of [3, 6, 9, 12]) {
                const x = side * (d + .5);
                const z = -10.5 - d % 5;
                const y = groundLevel(terrain, { x, z });
                if (y < 0) {
                    continue;
                }
                const h = 2.6 + Math.sin(d + side);
                for (let ring = 0; ring < 3; ring++) {
                    pines.place({
                        color: [0x194f50, 0x24685a, 0x408368][ring],
                        position: [x, y + h * (.31 + ring * .21), z],
                        size: [1.2 - ring * .19, h * .7, 1.2 - ring * .19]
                    });
                }
            }
        }
    }
    draw(view: ShoreView) {
        this.flowers.visible = view.level > 0;
        if (this.foam) {
            this.foam.position.x = view.reduced ? 0 : .18 * Math.sin(view.seconds * 1.6);
        }
    }
    dispose() {
        this.removeFromParent();
        disposeTree(this);
    }
}

function openChannel(terrain: Terrain) {
    for (let x = -2; x < 2; x++) {
        for (let z = 0; z < 2; z++) {
            if (terrainCell(terrain, { x, y: -1, z }) !== 'Water' || terrainCell(terrain, { x, y: 0, z }) !== 'Air') {
                return false;
            }
        }
    }
    return true;
}
