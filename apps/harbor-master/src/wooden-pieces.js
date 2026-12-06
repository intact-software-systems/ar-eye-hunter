import * as THREE from 'three';

export function plank(parent, points, color, z = 0, depth = 0.08) {
    const shape = new THREE.Shape();
    shape.moveTo(...points[0]);
    for (const point of points.slice(1)) {
        shape.lineTo(...point);
    }
    shape.closePath();
    const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSegments: 1, bevelSize: 0.018, bevelThickness: 0.018 });
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.88 }));
    mesh.position.z = z;
    parent.add(mesh);
    return mesh;
}

export function bar(parent, x, y, width, height, color, z = 0) {
    return plank(parent, [[x, y], [x + width, y], [x + width, y + height], [x, y + height]], color, z);
}

export function disc(parent, x, y, radius, color, z) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.09, 32), new THREE.MeshStandardMaterial({ color, roughness: 0.52 }));
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(x, y, z);
    parent.add(mesh);
}

