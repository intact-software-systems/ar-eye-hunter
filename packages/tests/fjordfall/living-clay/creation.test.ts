import { expect, it } from 'vitest';
import { Creation } from '../../../../apps/fjordfall/living-clay/creation.ts';

const loop = Array.from({ length: 33 }, (_, i) => ({ x: 150 + 75 * Math.cos(i * Math.PI / 16), y: 120 + 65 * Math.sin(i * Math.PI / 16) }));
it('keeps the source line, offers open strokes as a choice and rejects an empty tap', () => {
    expect(Creation.draw([{ x: 0, y: 0 }])).toBeUndefined();
    const line = [{ x: 10, y: 10 }, { x: 125, y: 130 }, { x: 200, y: 135 }];
    expect(Creation.draw(line)).toBeUndefined();
    expect(Creation.draw(line, true)?.record.stroke).toEqual(line);
    expect(Creation.draw(loop)?.record.stroke).toEqual(loop);
});
it('keeps suggestions reversible and replays authored wings after reload', () => {
    const friend = Creation.draw(loop)!;
    const before = friend.record;
    const pair = friend.wings();
    expect(pair.length).toBe(2);
    expect(friend.preview(pair)).toBeDefined();
    expect(friend.record).toEqual(before);
    expect(friend.canFly).toBe(false);
    expect(friend.commit(pair)).toBe(true);
    expect(friend.canFly).toBe(true);
    const restored = Creation.restore(JSON.parse(JSON.stringify(friend.record)))!;
    expect(restored.canFly).toBe(true);
    expect(restored.undo()).toBe(true);
    expect(restored.record).toEqual(before);
    expect(Creation.restore({ ...before, edits: [[{ kind: 'pull', from: { x: 0, y: 0, z: 0 }, to: { x: 3, y: 1, z: 0 } }]] })).toBeUndefined();
});
it('paints the actual skin and carries pigment through a bend', () => {
    const body = Creation.draw(loop)!;
    const anchor = body.front(0, 0)!;
    expect(body.commit([{ kind: 'paint', points: [anchor] }])).toBe(true);
    const to = { ...anchor, x: anchor.x + .25 };
    expect(body.commit([{ kind: 'bend', from: anchor, to }])).toBe(true);
    expect(body.ink[0].x).toBeCloseTo(to.x);
    expect(body.undo()).toBe(true);
    expect(body.ink[0].x).toBeCloseTo(anchor.x);
});

it('flexes wing tips in flight while leaving the face and authored surface at rest', async () => {
    const { ClayFriend } = await import('../../../../apps/fjordfall/living-clay/clay-friend.ts');
    const friend = Creation.draw(loop)!;
    friend.commit(friend.wings());
    const model = new ClayFriend();
    model.show(friend.volume, [], true);
    model.pose(.13, { awake: true, moving: true, flying: true });
    const mesh = model.body;
    const position = mesh.geometry.getAttribute('position');
    const flex = mesh.geometry.morphAttributes.position![0];
    let tip = 0;
    for (let i = 0; i < position.count; i++) {
        if (Math.abs(position.getX(i)) < .8 && flex.getY(i) !== 0) {
            throw new Error('Face moved');
        }
        tip = Math.max(tip, Math.abs(flex.getY(i)));
    }
    expect(tip).toBeGreaterThan(.15);
    expect(mesh.morphTargetInfluences![0]).not.toBe(0);
    model.pose(.13, { awake: true, moving: false, flying: false });
    expect(mesh.morphTargetInfluences![0]).toBe(0);
    mesh.geometry.dispose();
});

it('wears a flower at the top of the player’s clay after discovery', async () => {
    const { ClayFriend } = await import('../../../../apps/fjordfall/living-clay/clay-friend.ts');
    const friend = Creation.draw(loop)!;
    const model = new ClayFriend();
    model.show(friend.volume, [], true);
    model.rememberFlower(false);
    expect(model.flower.visible).toBe(false);
    model.rememberFlower(true);
    expect(model.flower.visible).toBe(true);
    expect(model.flower.position.y).toBeCloseTo(model.body.geometry.boundingBox!.max.y);
    model.body.geometry.dispose();
});
