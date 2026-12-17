import * as THREE from 'three';

import { AREA, BLOCK_SIZE, computeVolume, type SceneHit } from '../../drawing/extrusion.ts';
import { sculptFootprint, type BlockStroke } from '../../drawing/sculpt/block-stroke.ts';
import type { FacePoint } from '../../parts/selection-mask.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';

export interface BuildMarker extends SceneHit {
    readonly colour: string;
}

const forward = new THREE.Vector3(0, 0, 1);

export class BuildMarkers extends THREE.Group {
    private readonly rings: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[] = [];

    private footprint?: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;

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
        footprint.count = 0;
        const tile = new THREE.Object3D();
        for (const face of faces) {
            const target = resolveMarkerFace(entry, face);
            if (target) {
                placeOnFace(tile, target.mesh, target.index);
                tile.updateMatrix();
                footprint.setMatrixAt(footprint.count++, tile.matrix);
            }
        }
        footprint.visible = footprint.count > 0;
        footprint.instanceMatrix.needsUpdate = true;
    }

    private createFootprint() {
        const size = BLOCK_SIZE * .88;
        const material = new THREE.MeshBasicMaterial({
            transparent: true,
            opacity: .8,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetUnits: -4,
            polygonOffsetFactor: -1
        });
        // Each projected column has at most one target and one reflected target.
        const footprint = new THREE.InstancedMesh(new THREE.PlaneGeometry(size, size), material, AREA * 2);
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
                placeOnFace(ring, target.mesh, target.index);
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
    readonly mesh: THREE.Mesh;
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

function placeOnFace(marker: THREE.Object3D, mesh: THREE.Mesh, index: number) {
    const { position, normal } = mesh.geometry.attributes;
    const corner = index * 4;
    const opposite = new THREE.Vector3().fromBufferAttribute(position, corner + 2);
    const axis = new THREE.Vector3().fromBufferAttribute(normal, corner);
    marker.position.fromBufferAttribute(position, corner).lerp(opposite, .5);
    marker.quaternion.setFromUnitVectors(forward, axis);
    marker.scale.setScalar(1);
    // Keep the marker out of creation bounds, selections and raycasts.
    marker.applyMatrix4(mesh.matrixWorld);
}
