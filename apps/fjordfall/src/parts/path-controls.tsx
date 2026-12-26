import { useEffect } from 'react';

import { nearbyRadius } from '../abilities/ability.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import { movementPath, nextStop, type PathLesson } from './movement-path.ts';
import type { PartTool } from './part-selection.ts';

export function PathControls({ tool, studio, item }: RuleFocus & { readonly tool: PartTool; }) {
    const lesson = tool.gesture;
    useEffect(() => {
        if (lesson?.kind !== 'Path' || !lesson.running) {
            return;
        }
        const timer = window.setTimeout(() => {
            if (studio.snapshot().partTool === tool) {
                studio.partTool({ ...tool, gesture: nextStop(lesson) });
            }
        }, 700);
        return () => window.clearTimeout(timer);
    }, [lesson, studio, tool]);
    if (lesson?.kind !== 'Path') {
        return null;
    }
    const { points, nearby, cursor, running } = lesson;
    const result = movementPath(item, points, studio.snapshot().world);
    function change(gesture?: PathLesson) {
        studio.partTool({ ...tool, gesture });
    }
    function save() {
        if (!result.item || studio.selection !== item) {
            return;
        }
        const { moveNearby, ...abilities } = result.item.abilities!;
        const next = { ...result.item, abilities: nearby ? { ...abilities, moveNearby: true as const } : abilities };
        if (studio.update(next)) {
            change();
            studio.message('Path saved. Enter world to see it move.', 'success');
        }
    }
    return (
        <>
            <small>Drag to show the way. Drag a number to change that stop. {points.length}/32</small>
            <label>
                Move when
                <select
                    value={nearby ? 'near' : 'always'}
                    onChange={(e) => change({ ...lesson, nearby: e.target.value === 'near' })}
                >
                    <option value="always">Always</option>
                    <option value="near">When I’m close</option>
                </select>
            </label>
            {nearby && <small>In Play, step inside the {nearbyRadius} m ring to move. Step out to pause.</small>}
            {result.problem && <small>{result.problem}</small>}
            <div className="row">
                <button disabled={!result.item || running} onClick={() => change(nextStop(lesson))}>Step</button>
                <button disabled={!result.item} onClick={() => change({ ...lesson, running: !running })}>
                    {running ? 'Stop' : 'Run path'}
                </button>
                <strong>{cursor === undefined ? 'Home' : 'Stop ' + (cursor + 1)}</strong>
            </div>
            <div className="row">
                <button
                    disabled={!points.length}
                    onClick={() => change({ kind: 'Path', nearby, points: points.slice(0, -1) })}
                >
                    Undo point
                </button>
                <button disabled={!points.length} onClick={() => change({ kind: 'Path', nearby, points: [] })}>
                    Clear path
                </button>
            </div>
            <div className="row">
                <button onClick={() => change()}>Cancel path</button>
                <button className="primary" disabled={!result.item} onClick={save}>Save path</button>
            </div>
        </>
    );
}
