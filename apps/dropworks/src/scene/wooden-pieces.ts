import * as THREE from 'three';

/** A flat cut-out with bevelled edges, drawn through its outline points in the parent's frame. */
export interface PlankPiece {
    readonly points: readonly (readonly [x: number, y: number])[];
    readonly color: string;
    readonly z: number;
}

/** A plank cut as an axis-aligned rectangle from its lower-left corner. */
export interface BarPiece {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly color: string;
    readonly z: number;
}

export interface DiscPiece {
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    readonly color: string;
    readonly z: number;
}

const PLANK_DEPTH = 0.08;

export function addPlank(parent: THREE.Object3D, plank: PlankPiece): void {
    const [first, ...rest] = plank.points;
    const shape = new THREE.Shape();
    shape.moveTo(first[0], first[1]);
    for (const [x, y] of rest) {
        shape.lineTo(x, y);
    }
    shape.closePath();
    const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: PLANK_DEPTH,
        bevelEnabled: true,
        bevelSegments: 1,
        bevelSize: 0.018,
        bevelThickness: 0.018
    });
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: plank.color, roughness: 0.88 }));
    mesh.position.z = plank.z;
    parent.add(mesh);
}

export function addBar(parent: THREE.Object3D, bar: BarPiece): void {
    const { x, y, width, height } = bar;
    addPlank(parent, {
        points: [[x, y], [x + width, y], [x + width, y + height], [x, y + height]],
        color: bar.color,
        z: bar.z
    });
}

export function addDisc(parent: THREE.Object3D, disc: DiscPiece): void {
    const mesh = new THREE.Mesh(
        new THREE.CylinderGeometry(disc.radius, disc.radius, 0.09, 32),
        new THREE.MeshStandardMaterial({ color: disc.color, roughness: 0.52 })
    );
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(disc.x, disc.y, disc.z);
    parent.add(mesh);
}
