import * as THREE from 'three';
import { expect, it } from 'vitest';
import { ClayBody } from '../../../../../apps/fjordfall/creature/clay.ts';
import { Attachments } from '../../../../../apps/fjordfall/creature/play/attachments.ts';
import { softLimb } from '../../../../../apps/fjordfall/creature/play/pulls.ts';

it('softens matching clay at the shoulder and keeps a contrasting sleeve distinct', () => {
    const outline = Array.from({ length: 60 }, (_, i) => ({ x: Math.cos(i * Math.PI / 30), y: Math.sin(i * Math.PI / 30) }));
    const shell = new ClayBody(outline, 1);
    const points = [{ x: .84, y: 0, z: shell.surface(.84, 0)! }, { x: 2, y: 0, z: .4 }];
    const arm = { id: 'arm', points, radius: .26, colour: '#ef795d' };
    const body = { outline, raw: outline, fullness: 1, colour: arm.colour, parts: [arm] };
    const model = new THREE.Group();
    const attachments = new Attachments(model);
    const bare = softLimb(points, arm.radius);
    const normal = () => attachments.parts.get('arm')!.mesh.geometry.getAttribute('normal').array;
    try {
        attachments.show(body, shell);
        const plain = bare.getAttribute('normal').array;
        expect(normal().some((v, i) => Math.abs(v - plain[i]) > .02)).toBe(true);
        attachments.show({ ...body, parts: [{ ...arm, colour: '#32ae8e' }] }, shell);
        expect(normal()).toEqual(plain);
    }
    finally {
        attachments.dispose();
        bare.dispose();
        shell.geometry.dispose();
    }
});
