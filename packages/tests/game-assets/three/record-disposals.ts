import type { BufferGeometry, Texture } from 'three';

export function recordDisposals(resource: BufferGeometry | Texture) {
    const released: string[] = [];
    resource.addEventListener('dispose', () => released.push(resource.uuid));
    return released;
}
