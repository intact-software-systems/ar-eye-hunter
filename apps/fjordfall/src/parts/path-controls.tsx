import type { RuleFocus } from '../rules/rule-editor.tsx';
import { movementPath } from './movement-path.ts';
import type { PartTool } from './part-selection.ts';

export function PathControls({ tool, studio, item }: RuleFocus & { readonly tool: PartTool; }) {
    if (tool.gesture?.kind !== 'Path') {
        return null;
    }
    const points = tool.gesture.points;
    const route = points.map((point) => point.ground);
    const result = movementPath(item, route, studio.snapshot().world);
    function close() {
        studio.partTool({ ...tool, gesture: undefined });
    }
    function save() {
        if (result.item && studio.selection === item && studio.update(result.item)) {
            close();
            studio.message('Path saved. Enter world to see it move.', 'success');
        }
    }
    return (
        <>
            <p>Tap or drag on land. Your creation follows the points and returns home. {points.length}/32</p>
            {!!item.abilities?.route.length && <strong>Saving replaces your current route.</strong>}
            {result.problem && <small>{result.problem}</small>}
            <div className="row">
                <button
                    disabled={!points.length}
                    onClick={() => studio.partTool({ ...tool, gesture: { kind: 'Path', points: points.slice(0, -1) } })}
                >
                    Undo point
                </button>
                <button
                    disabled={!points.length}
                    onClick={() => studio.partTool({ ...tool, gesture: { kind: 'Path', points: [] } })}
                >
                    Clear path
                </button>
            </div>
            <button disabled={!result.item} onClick={save}>Save path</button>
            <button onClick={close}>Cancel path</button>
        </>
    );
}
