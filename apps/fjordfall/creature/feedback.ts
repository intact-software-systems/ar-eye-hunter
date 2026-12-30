import { Box2, Vector2, Vector3 } from 'three';
import type { Point, Point3 } from './clay.ts';
import { near } from './drawing.ts';
import { button, element } from './elements.ts';
import { outlineGap } from './play/assist.ts';
import { awake, isEye } from './play/eyes.ts';
import type { Creature, Limb, Sketchbook } from './sketchbook.ts';
import type { Stage } from './stage.ts';

interface Grip {
    stage: Stage;
    selected?: Limb;
    visible: boolean;
}
export function positionGrip({ stage, selected, visible }: Grip) {
    const grip = button('grip');

    const point = stage.grip(selected);
    const paper = element('paper');
    grip.hidden = !visible || selected?.points.length === 1;
    grip.style.left = Math.max(0, Math.min(paper.clientWidth - 44, point.x - 22)) + 'px';
    grip.style.top = Math.max(0, Math.min(paper.clientHeight - 44, point.y - 22)) + 'px';
    grip.setAttribute('aria-label', selected ? 'Bend tip' : 'Fullness');
    grip.textContent = selected ? '✥' : '↕';
}

export function trace(stage: Stage, points: readonly Point[], colour: string) {
    const path = points.map((point) => stage.screen({ ...point, z: 0 }));
    const trace = element('trace');
    trace.setAttribute('points', path.map((p) => p.x + ',' + p.y).join(' '));
    trace.setAttribute('stroke', colour);
    const join = element('join');
    if (path.length > 3 && near(path[0], path[path.length - 1], outlineGap(path, Math.max(.24 * stage.unit, 18)))) {
        join.setAttribute('stroke', colour);
        join.setAttribute('x1', String(path[0].x));
        join.setAttribute('y1', String(path[0].y));
        join.setAttribute('x2', String(path[path.length - 1].x));
        join.setAttribute('y2', String(path[path.length - 1].y));
    }
    else {
        join.removeAttribute('stroke');
    }
}

interface Display {
    guided: boolean;
    suggesting: boolean;
    current: Creature;
    compare: boolean;
    book: Sketchbook;
    dot?: Point3;
    turning: boolean;
    gripVisible: boolean;
    selected?: Limb;
    message: string;
}
export function display(view: Display) {
    const { current, compare } = view;
    const body = current.outline.length > 0;
    const count = current.parts.length;
    element('rootMark').setAttribute('visibility', 'hidden');
    element('rootMark').classList.remove('holding');
    element('welcome').hidden = !!current.raw.length || view.guided;
    element('actions').hidden = compare || view.guided || view.suggesting;
    button('help').hidden = false;
    button('sparkle').hidden = !view.selected || view.selected.points.length < 2 || view.turning;
    element('mirror').hidden = !view.suggesting;
    element('view').hidden = !body || compare;
    element('compare').hidden = !compare;
    element('paints').hidden = compare;
    element('count').textContent = body ? count + ' part' + (count === 1 ? '' : 's') : '';
    document.querySelector('canvas')!.style.visibility = compare ? 'hidden' : 'visible';
    element('shadow').style.visibility = compare ? 'hidden' : 'visible';
    button('undo').disabled = !view.book.canUndo || compare;
    button('redo').disabled = !view.book.canRedo || compare;
    const editing = !compare && !view.guided && !view.suggesting;
    button('life').hidden = !body || !editing || view.turning;
    element('call').textContent = awake(current) ? 'Hop!' : 'Wake up';
    button('fresh').hidden = !editing || !current.raw.length;
    button('original').hidden = !body || !editing || view.book.hasFinish;
    button('restore').hidden = !view.book.hasFinish || !editing;
    button('dot').hidden = !view.dot || compare;
    button('turn').setAttribute('aria-pressed', String(view.turning));

    element('hint').textContent = hint(view);
}
function hint(view: Display) {
    if (view.guided) {
        return '';
    }
    if (view.suggesting) {
        return 'Keep the matching shape?';
    }
    const body = view.current;
    if (view.compare) {
        return 'Your first outline';
    }
    if (view.message) {
        return view.message;
    }
    if (!body.raw.length) {
        return '';
    }
    if (!body.outline.length) {
        return view.book.original ? 'Drag the outline to reshape it' : 'Join the ends to puff it up';
    }
    if (view.turning) {
        return 'Drag to turn · Tap Turn again to draw';
    }
    if (view.dot) {
        return 'Tap Add dot or draw another line';
    }
    if (awake(body) && (!view.selected || isEye(view.selected))) {
        return 'Tap an eye to play · Drag to add a leg';
    }
    if (!view.gripVisible) {
        return 'Drag outside to turn · Hold clay to reshape';
    }
    if (view.selected?.points.length === 1) {
        return 'Tap the body to add another dot';
    }
    return view.selected ? 'Drag to bend · Hold to change width' : 'Drag out an ear · Hold to reshape';
}
export function showProfile(stage: Stage, fullness: number, colour: string) {
    const shell = stage.shell;
    if (!shell) {
        return;
    }
    const positions = shell.geometry.getAttribute('position');
    const up = stage.offset(0, -stage.unit);
    const toward = stage.depth(1);
    const point = new Vector3();
    const bounds = new Box2();
    const side = new Vector2();
    const sample = (i: number) => {
        point.fromBufferAttribute(positions, i);
        point.z *= fullness;
        return side.set(point.dot(toward), point.dot(up));
    };
    for (let i = 0; i < positions.count; i++) {
        bounds.expandByPoint(sample(i));
    }
    const size = bounds.getSize(new Vector2());
    const centre = bounds.getCenter(new Vector2());
    const scale = Math.max(size.x, size.y) * .55;
    if (!size.y) {
        return;
    }
    const near = new Float32Array(65).fill(-Infinity);
    const far = new Float32Array(65).fill(Infinity);
    for (let i = 0; i < positions.count; i++) {
        const { x, y } = sample(i);
        const row = Math.round((y - bounds.min.y) * 64 / size.y);
        near[row] = Math.max(near[row], x);
        far[row] = Math.min(far[row], x);
    }
    const front: string[] = [];
    const back: string[] = [];
    near.forEach((x, i) => {
        if (Number.isFinite(x)) {
            const y = (.5 - i / 64) * size.y / scale;
            front.push((x - centre.x) / scale + ',' + y);
            back.push((far[i] - centre.x) / scale + ',' + y);
        }
    });
    const profile = element('silhouette');
    profile.setAttribute('points', front.concat(back.reverse()).join(' '));
    profile.setAttribute('fill', colour);
    element('profile').hidden = false;
}
