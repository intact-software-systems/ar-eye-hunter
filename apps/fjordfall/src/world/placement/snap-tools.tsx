import { useRef, useState } from 'react';
import type { FjordWorld, WorldObject } from '../fjord-world.ts';
import type { Studio } from '../studio.ts';
import { snapFaces, snapPlacement, type Snap } from './snap.ts';

export interface Attachment {
    readonly world: FjordWorld;
    readonly item: WorldObject;
    readonly snap: Snap;
    readonly attach: boolean;
}
interface Props {
    readonly studio: Studio;
    readonly item: WorldObject;
    readonly onPreview: (attachment?: Attachment) => void;
}

export function SnapTools({ studio, item, onPreview }: Props) {
    const { world, companions } = studio.snapshot();
    const panel = useRef<HTMLDetailsElement>(null);
    const [id, select] = useState('');
    const [face, choose] = useState<Snap['face']>('Top');
    const [across, setAcross] = useState(0);
    const [along, setAlong] = useState(0);
    const [attach, link] = useState(true);
    const [error, report] = useState('');
    const targets = world.objects.filter((o) => o.id !== item.id && (!item.group || o.group !== item.group));
    const target = targets.find((o) => o.id === id) ?? targets[0];
    if (!target) {
        return null;
    }
    const horizontal = face === 'Top' || face === 'Bottom';
    const side = face === 'Left' || face === 'Right';
    function preview() {
        const snap = { target, face, across, along };
        const next = snapPlacement(world, { pending: item, companions }, snap);
        if (typeof next === 'string') {
            report(next);
            return;
        }
        studio.preview(next);
        const view = studio.snapshot();
        if (!view.pending || view.invalid || view.notice) {
            report(view.invalid || view.notice || 'Choose another face.');
            return;
        }
        report('');
        onPreview({ world, item: view.pending, snap, attach });
        panel.current!.open = false;
    }
    return (
        <details
            ref={panel}
            className="snap-tools"
            onChange={() => {
                report('');
                onPreview();
            }}
        >
            <summary>Snap to creation</summary>
            <label>
                Target creation<select value={target.id} onChange={(e) => select(e.target.value)}>
                    {targets.map((o) => (
                        <option key={o.id} value={o.id}>{world.objects.indexOf(o) + 1} · {o.name}</option>
                    ))}
                </select>
            </label>
            <label>
                Target face<select
                    value={face}
                    onChange={(e) => {
                        const value = snapFaces.find((name) => name === e.target.value);
                        if (value) {
                            choose(value);
                            setAlong(value === 'Top' || value === 'Bottom' ? 0 : -1);
                            setAcross(0);
                        }
                    }}
                >
                    {snapFaces.map((name) => <option key={name}>{name}</option>)}
                </select>
            </label>
            <div className="snap-point">
                <label>
                    Across<select value={across} onChange={(e) => setAcross(Number(e.target.value))}>
                        <option value="-1">{side ? 'Back' : 'Left'}</option>
                        <option value="0">Centre</option>
                        <option value="1">{side ? 'Front' : 'Right'}</option>
                    </select>
                </label>
                <label>
                    {horizontal ? 'Depth' : 'Vertical'}
                    <select value={along} onChange={(e) => setAlong(Number(e.target.value))}>
                        <option value="-1">{horizontal ? 'Back' : 'Bottom'}</option>
                        <option value="0">Centre</option>
                        <option value="1">{horizontal ? 'Front' : 'Top'}</option>
                    </select>
                </label>
            </div>
            <label>
                <input type="checkbox" checked={attach} onChange={(e) => link(e.target.checked)} />Attach and move
                together in Build
            </label>
            {error && <small role="alert" className="warning">{error}</small>}
            <button disabled={studio.savingPlacement} onClick={preview}>Preview snap</button>
        </details>
    );
}
