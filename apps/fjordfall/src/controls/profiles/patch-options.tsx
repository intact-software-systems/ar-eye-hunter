import { colourNames } from '../../drawing/palette.ts';
import {
    directionalGesture,
    gestures,
    type ShapeSettings
} from '../../drawing/sculpt/shape-patch.ts';

export function PatchOptions(
    { settings, change }: {
        readonly settings: ShapeSettings;
        readonly change: (s: ShapeSettings) => void;
    }
) {
    const { gesture, mirror, protect } = settings;
    const directional = directionalGesture(gesture);
    const outline = gesture === 'Join' || gesture === 'Soft join';
    return (
        <div className="patch-options">
            <button aria-pressed={gesture === 'Inflate'} onClick={() => change({ ...settings, gesture: 'Inflate' })}>
                Puff
            </button>
            <select
                aria-label="Shape gesture"
                value={gesture}
                onChange={(e) => change({ ...settings, gesture: gestures[e.target.selectedIndex] })}
            >
                {gestures.map((name) => <option key={name}>{name}</option>)}
            </select>
            {gesture === 'Scarf'
                ? (
                    <select
                        aria-label="Scarf colour"
                        value={settings.scarfInk}
                        onChange={(e) => change({ ...settings, scarfInk: Number(e.target.value) })}
                    >
                        {colourNames.map((colour, i) => <option key={colour} value={i + 1}>{colour}</option>)}
                    </select>
                )
                : outline
                ? <small>Drag from one part to another.</small>
                : (
                    <>
                        <label>
                            <input
                                type="checkbox"
                                checked={mirror}
                                onChange={(e) => change({ ...settings, mirror: e.target.checked })}
                            />Mirror pair
                        </label>
                        {directional ? <small>{gesture === 'Move' ? 'Drag a part' : 'Drag a tip'}</small> : (
                            <label>
                                <input
                                    type="checkbox"
                                    checked={protect}
                                    onChange={(e) => change({ ...settings, protect: e.target.checked })}
                                />Keep hard edges
                            </label>
                        )}
                    </>
                )}
        </div>
    );
}
export function shapeHint(gesture: ShapeSettings['gesture'], amount: number, sideways: number) {
    if (directionalGesture(gesture)) {
        return 'Across ' + sideways + ' · Up ' + amount;
    }
    if (gesture === 'Recess') {
        return 'Tap the centre · Drag up to deepen';
    }
    if (gesture === 'Scarf') {
        return 'Tap the neck · Pull to widen';
    }
    if (amount < 0) {
        return 'Push ' + Math.abs(amount);
    }
    if (gesture === 'Inflate') {
        return amount ? 'Puff ' + amount : 'Drag up to puff';
    }
    if (gesture === 'Smooth') {
        return amount ? 'Smooth ' + amount : 'Drag up to smooth';
    }
    return amount ? 'Pull ' + amount : 'Drag up or down';
}
