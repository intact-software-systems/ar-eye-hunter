// @vitest-environment happy-dom
import { expect, it } from 'vitest';

import { bindWheel, cell } from '../../../../apps/fjordfall/src/drawing/board/board-view.ts';

it.each([
    { x: 12, y: 150, expected: 2052 },
    { x: 310, y: 150, expected: 2107 },
    { x: 161, y: 1, expected: 288 }
])('keeps the drawing centre paintable across docking, rotation and hiding preview after zoom at ($x, $y)', ({ x, y, expected }) => {
    const canvas = document.createElement('canvas');
    const view = { x: 0, y: 0, zoom: 1 };
    const controller = new AbortController();
    bindWheel(canvas, view, { signal: controller.signal, redraw() {} });
    let width = 322;
    let height = 300;
    Object.defineProperties(canvas, {
        clientWidth: { get: () => width },
        clientHeight: { get: () => height }
    });
    const wheel = new WheelEvent('wheel', { deltaY: -1500 });
    Object.defineProperties(wheel, { offsetX: { value: x }, offsetY: { value: y } });
    canvas.dispatchEvent(wheel);

    for ([width, height] of [[322, 300], [500, 184], [184, 500], [500, 300], [322, 300]]) {
        const centre = new PointerEvent('pointerdown');
        Object.defineProperties(centre, { offsetX: { value: width / 2 }, offsetY: { value: height / 2 } });
        expect(cell(canvas, view, centre), `${width} × ${height}`).toBe(expected);
    }
    controller.abort();
});
