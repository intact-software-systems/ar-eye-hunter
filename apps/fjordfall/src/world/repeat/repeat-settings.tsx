import type { WorldObject } from '../fjord-world.ts';
import type { StrokeControls, StrokeEditor } from './repeat-button.tsx';

export function RepeatSettings({ stroke, update }: StrokeControls) {
    return (
        <div className="repeat-settings">
            <label>
                Spacing<select value={stroke.spacing} onChange={(e) => update({ spacing: Number(e.target.value) })}>
                    {[.5, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16].map((n) => <option value={n} key={n}>{n} m</option>)}
                </select>
            </label>
            {stroke.mode === 'Scatter' && (
                <>
                    <label>
                        Copies<select
                            value={stroke.count}
                            onChange={(e) => update({ count: Number(e.target.value) })}
                        >
                            {[2, 3, 4, 5, 6, 8, 10, 12, 16, 24].map((n) => <option key={n}>{n}</option>)}
                        </select>
                    </label>
                    <label>
                        Radius<select
                            value={stroke.radius}
                            onChange={(e) => update({ radius: Number(e.target.value) })}
                        >
                            {[3, 6, 9, 12, 16, 24].map((n) => <option value={n} key={n}>{n} m</option>)}
                        </select>
                    </label>
                    <button onClick={() => update({ seed: stroke.seed + 1 })}>Shuffle</button>
                </>
            )}
            <button onClick={() => update({ points: [] })}>Clear stroke</button>
        </div>
    );
}

export function RepeatPosition({ item, editor }: { item: WorldObject; editor: StrokeEditor; }) {
    const { shift, scene, applyPoints, stroke } = editor;
    return (
        <>
            <div className="row" aria-label="Adjust position" role="group">
                <button aria-label="Move left" onClick={() => shift(-1, 0)}>←</button>
                <button aria-label="Move forward" onClick={() => shift(0, -1)}>↑</button>
                <button aria-label="Move back" onClick={() => shift(0, 1)}>↓</button>
                <button aria-label="Move right" onClick={() => shift(1, 0)}>→</button>
                <button aria-label="Zoom out" onClick={() => scene.current?.orbit(0, 0, 1.35)}>−</button>
                <button aria-label="Zoom in" onClick={() => scene.current?.orbit(0, 0, .75)}>+</button>
            </div>
            <details>
                <summary>Place by coordinates</summary>
                <form
                    className="repeat-settings"
                    onSubmit={(event) => {
                        event.preventDefault();
                        const data = new FormData(event.currentTarget);
                        applyPoints([{ x: Number(data.get('x')), z: Number(data.get('z')) }]);
                    }}
                >
                    <label>
                        X position<input name="x" type="number" step="any" required defaultValue={item.x} />
                    </label>
                    <label>
                        Z position<input name="z" type="number" step="any" required defaultValue={item.z} />
                    </label>
                    <button type="submit">{stroke.mode === 'Scatter' ? 'Set centre' : 'Add point'}</button>
                </form>
            </details>
        </>
    );
}
