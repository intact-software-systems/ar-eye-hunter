import * as THREE from 'three';

import { AREA, computeVolume, type SceneHit } from '../../drawing/extrusion.ts';
import { sculptFootprint, type BlockStroke } from '../../drawing/sculpt/block-stroke.ts';
import type { FacePoint } from '../../parts/selection-mask.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';
import { SurfaceFrame } from '../surface-frame.ts';
import type { VoxelMesh } from '../voxel-mesh.ts';

export interface BuildMarker extends SceneHit {
    readonly colour: string;
}

const forward = new THREE.Vector3(0, 0, 1);

export class BuildMarkers extends THREE.Group {
    private readonly rings: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[] = [];

    private footprint?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    private readonly frame = new SurfaceFrame();

    clearFootprint() {
        if (!this.footprint?.visible) {
            return false;
        }
        this.footprint.visible = false;
        return true;
    }

    showFootprint(entry: CreationMesh, stroke: BlockStroke) {
        const { item } = entry;
        const faces = sculptFootprint(stroke, computeVolume(item.sketch), item.parts);
        const footprint = this.footprint ??= this.createFootprint();
        footprint.material.color.set(stroke.shape === 'Lower' ? '#ff526c' : '#45ffdb');
        const positions = footprint.geometry.getAttribute('position');
        const point = new THREE.Vector3();
        let count = 0;
        for (const face of faces) {
            const target = resolveMarkerFace(entry, face);
            if (target) {
                const corner = target.index * 4;
                this.frame.sample(target.mesh, corner);
                // Inset along the shared diagonal so each triangle stays on its painted face.
                for (let i = 0; i < 4; i++) {
                    target.mesh.getVertexPosition(corner + i, point);
                    point.lerp(this.frame.center, .12).applyMatrix4(target.mesh.matrixWorld);
                    positions.setXYZ(count++, point.x, point.y, point.z);
                }
            }
        }
        footprint.geometry.setDrawRange(0, count / 4 * 6);
        footprint.visible = count > 0;
        positions.needsUpdate = true;
    }

    private createFootprint() {
        const material = new THREE.MeshBasicMaterial({
            transparent: true,
            opacity: .8,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetUnits: -4,
            polygonOffsetFactor: -1
        });
        // Each projected column has at most one target and one reflected target.
        const geometry = new THREE.BufferGeometry();
        const vertices = AREA * 2 * 4;
        const indices = [];
        for (let i = 0; i < vertices; i += 4) {
            indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
        }
        geometry.setIndex(indices);
        geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3));
        const footprint = new THREE.Mesh(geometry, material);
        footprint.frustumCulled = false;
        footprint.renderOrder = 3;
        footprint.raycast = () => {};
        this.add(footprint);
        return footprint;
    }

    show(markers: readonly BuildMarker[], objects: ReadonlyMap<string, CreationMesh>) {
        this.clearFootprint();
        let count = 0;
        for (const marker of markers) {
            const entry = objects.get(marker.id);
            if (!entry?.root.visible || marker.face < 0 || marker.face > 5) {
                continue;
            }
            const target = resolveMarkerFace(entry, marker);
            if (target) {
                const ring = this.rings[count++] ?? this.createRing();
                ring.material.color.set(marker.colour);
                ring.visible = true;
                this.frame.sample(target.mesh, target.index * 4);
                ring.position.copy(this.frame.center);
                ring.quaternion.setFromUnitVectors(forward, this.frame.normal);
                ring.scale.setScalar(1);
                ring.applyMatrix4(target.mesh.matrixWorld);
            }
        }
        for (let index = count; index < this.rings.length; index++) {
            this.rings[index].visible = false;
        }
        return count;
    }

    private readonly cameraPoint = new THREE.Vector3();

    fit(camera: THREE.Camera, height: number) {
        if (!height) {
            return;
        }
        for (const ring of this.rings) {
            if (!ring.visible) {
                continue;
            }
            const distance = camera instanceof THREE.PerspectiveCamera
                ? -this.cameraPoint.copy(ring.position).applyMatrix4(camera.matrixWorldInverse).z
                : 1;
            // Match a 20 CSS pixel diameter before foreshortening by the face angle.
            const diameter = 40 * Math.max(0, distance) / (height * camera.projectionMatrix.elements[5]);
            ring.scale.setScalar(diameter);
        }
    }

    private createRing() {
        const ring = new THREE.Mesh(
            new THREE.RingGeometry(.24, .44, 24),
            new THREE.MeshBasicMaterial({ depthWrite: false, polygonOffset: true, polygonOffsetUnits: -3 })
        );
        const outline = new THREE.Mesh(
            new THREE.RingGeometry(.17, .5, 24),
            new THREE.MeshBasicMaterial({
                color: '#12212c',
                depthWrite: false,
                polygonOffset: true,
                polygonOffsetUnits: -2
            })
        );
        ring.renderOrder = 2;
        outline.renderOrder = 1;
        ring.raycast = outline.raycast = () => {};
        ring.add(outline);
        this.rings.push(ring);
        this.add(ring);
        return ring;
    }
}

interface MarkerFace {
    readonly mesh: VoxelMesh['mesh'];
    readonly index: number;
}

function resolveMarkerFace(entry: CreationMesh, { block, face }: FacePoint): MarkerFace | undefined {
    for (const { surface } of entry.pieces) {
        const index = resolveFaceIndex(surface.faces, block * 6 + face);
        if (index >= 0 && surface.mesh.visible) {
            return { mesh: surface.mesh, index };
        }
    }
}

// exposedFaces emits each block's faces in ascending code order, even for isolated parts.
function resolveFaceIndex(faces: readonly number[], code: number) {
    let low = 0, high = faces.length;
    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (faces[middle] < code) {
            low = middle + 1;
        }
        else {
            high = middle;
        }
    }
    return faces[low] === code ? low : -1;
}
