import * as T from 'three';
import { expect, it } from 'vitest';
import { PaperModel } from '../../../../apps/fjordfall/magic-pencil/sketch/paper-model.ts';
import { Sketchbook } from '../../../../apps/fjordfall/magic-pencil/sketch/sketchbook.ts';
it('a small window drawn on a wall stays visible when the wall gets thicker', () => {
    const book = new Sketchbook();
    const wall = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }];
    book.add(wall);
    book.add(wall.map(({ x, y }) => ({ x: x * .2, y: y * .2 })));
    book.toggle3D();
    const view = new PaperModel(book);
    view.build();
    const pick = () => {
        view.group.updateMatrixWorld();
        return view.hit(new T.Raycaster(new T.Vector3(0, 0, 5), new T.Vector3(0, 0, -1)))?.index;
    };
    expect(pick()).toBe(1);
    view.preview(0, book.pull(0, 2.1));
    expect(pick()).toBe(1);
});
it('leaves the middle of small round parts available for depth', () => {
    const book = new Sketchbook();
    book.add(Array.from({ length: 32 }, (_, i) => ({ x: .1 * Math.cos(i * Math.PI / 16), y: .1 * Math.sin(i * Math.PI / 16) })));
    book.toggle3D();
    const model = new PaperModel(book);
    model.build();
    model.group.updateMatrixWorld();
    const ray = new T.Raycaster(new T.Vector3(0, 0, 4), new T.Vector3(0, 0, -1));
    expect(model.hit(ray)).toEqual({ index: 0, corner: undefined });
});
