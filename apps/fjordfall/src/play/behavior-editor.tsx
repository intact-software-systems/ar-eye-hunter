import type { RuleFocus } from '../rules/rule-editor.tsx';
import { behaviors, defaultBehavior, type Behavior } from './autonomy.ts';
export function BehaviorEditor({ item, studio }: RuleFocus) {
    const { behavior, ...rest } = item;
    function patch(change: Partial<Behavior>) {
        studio.update({ ...item, behavior: { ...(behavior ?? defaultBehavior(item)), ...change } });
    }
    return (
        <details>
            <summary>Autonomous behavior</summary>
            <label>
                Behavior<select
                    value={behavior?.kind ?? ''}
                    onChange={(e) =>
                        e.target.value ? patch({ kind: e.target.value as Behavior['kind'] }) : studio.update(rest)}
                >
                    <option value="">None</option>
                    {behaviors.map((kind) => <option key={kind}>{kind}</option>)}
                </select>
            </label>
            {behavior && (
                <>
                    {(['target', 'destination'] as const).map((field) => (
                        <label key={field}>
                            {field}
                            <select value={behavior[field]} onChange={(e) => patch({ [field]: e.target.value })}>
                                <option value="">Choose</option>
                                {studio.snapshot().world.objects.filter((other) => other.id !== item.id).map(
                                    (other) => <option key={other.id} value={other.id}>{other.name}</option>
                                )}
                            </select>
                        </label>
                    ))}
                    {(['range', 'spacing'] as const).map((field) => (
                        <label key={field}>
                            {field} · {behavior[field]} m<input
                                type="range"
                                min="1"
                                max="50"
                                value={behavior[field]}
                                onChange={(e) => patch({ [field]: Number(e.target.value) })}
                            />
                        </label>
                    ))}
                    {behavior.kind === 'React' && (
                        <label>
                            Effect<select
                                value={behavior.effect}
                                onChange={(e) => patch({ effect: e.target.value as Behavior['effect'] })}
                            >
                                <option>Light up</option>
                                <option>Open</option>
                            </select>
                        </label>
                    )}
                    {[behavior.home, ...behavior.route].map((point, index) => (
                        <div className="row" key={index}>
                            {index || 'Home'}
                            {(['x', 'z'] as const).map((axis) => (
                                <label key={axis}>
                                    {axis}
                                    <input
                                        type="number"
                                        value={point[axis]}
                                        onChange={(e) => {
                                            const next = { ...point, [axis]: Number(e.target.value) };
                                            patch(
                                                index
                                                    ? { route: behavior.route.toSpliced(index - 1, 1, next) }
                                                    : { home: next }
                                            );
                                        }}
                                    />
                                </label>
                            ))}
                            {index > 0 && (
                                <button onClick={() => patch({ route: behavior.route.toSpliced(index - 1, 1) })}>
                                    −
                                </button>
                            )}
                        </div>
                    ))}
                    {behavior.kind === 'Patrol' && (
                        <button onClick={() => patch({ route: [...behavior.route, behavior.home] })}>Add stop</button>
                    )}
                </>
            )}
        </details>
    );
}
