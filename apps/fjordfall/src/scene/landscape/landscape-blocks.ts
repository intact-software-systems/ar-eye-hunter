import * as THREE from 'three';

type BlockCenter = readonly [x: number, y: number, z: number];
type BlockSize = readonly [width: number, height: number, depth: number];

export class LandscapeBlocks {
    private readonly transforms: THREE.Matrix4[] = [];
    private readonly colors: number[] = [];

    get count() {
        return this.transforms.length;
    }

    add(center: BlockCenter, size: BlockSize, color: number): void {
        this.transforms.push(new THREE.Matrix4().makeScale(...size).setPosition(...center));
        this.colors.push(color);
    }

    addBeam(start: BlockCenter, end: BlockCenter, color: number): void {
        const from = new THREE.Vector3(...start);
        const to = new THREE.Vector3(...end);
        const beam = new THREE.Matrix4().lookAt(from, to, new THREE.Vector3(0, 1, 0));
        beam.scale(new THREE.Vector3(0.24, 0.24, from.distanceTo(to)));
        this.transforms.push(beam.setPosition(from.lerp(to, 0.5)));
        this.colors.push(color);
    }

    createMesh(map: THREE.DataTexture | null): THREE.InstancedMesh {
        const mesh = new THREE.InstancedMesh(
            new THREE.BoxGeometry(),
            new THREE.MeshLambertMaterial({ map }),
            this.transforms.length
        );
        const color = new THREE.Color();
        for (const [index, transform] of this.transforms.entries()) {
            mesh.setMatrixAt(index, transform);
            mesh.setColorAt(index, color.setHex(this.colors[index]));
        }
        return mesh;
    }
}
