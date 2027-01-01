import { colourNames } from '../../drawing/palette.ts';
import {
    directionalGesture,
    gestures,
    type ShapeSettings
} from '../../drawing/sculpt/shape-patch.ts';

interface PatchOptionsProps {
    readonly settings: ShapeSettings;
    readonly change: (settings: ShapeSettings) => void;
}

const directGestures: readonly ShapeSettings['gesture'][] = ['Stretch', 'Bend', 'Inflate', 'Square off'];
const advancedGestures = gestures.filter((name) => !directGestures.includes(name));

export function PatchOptions({ settings, change }: PatchOptionsProps) {
    const { gesture, mirror, protect } = settings;
    const directional = directionalGesture(gesture);
    const outline = gesture === 'Join' || gesture === 'Soft join';
    return (
        <div className="patch-options">
            <GesturePicker settings={settings} change={change} />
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
    if (gesture === 'Square off') {
        return amount ? 'Flatten · ' + amount : 'Drag up to level a patch';
    }
    if (amount < 0) {
        return 'Push ' + Math.abs(amount);
    }
    if (gesture === 'Inflate') {
        return amount ? 'Inflate ' + amount : 'Drag up to inflate';
    }
    if (gesture === 'Smooth') {
        return amount ? 'Smooth ' + amount : 'Drag up to smooth';
    }
    return amount ? 'Pull ' + amount : 'Drag up or down';
}

function GesturePicker({ settings, change }: PatchOptionsProps) {
    const { gesture } = settings;
    return (
        <>
            <div className="direct-gestures">
                {directGestures.map((name) => (
                    <button
                        key={name}
                        aria-pressed={gesture === name}
                        onClick={() => change({ ...settings, gesture: name })}
                    >
                        {name}
                    </button>
                ))}
            </div>
            <select
                aria-label="Shape gesture"
                value={directGestures.includes(gesture) ? '' : gesture}
                onChange={(e) => {
                    const next = advancedGestures.find((name) => name === e.target.value);
                    if (next) {
                        change({ ...settings, gesture: next });
                    }
                }}
            >
                <option value="" disabled>More</option>
                {advancedGestures.map((name) => <option key={name}>{name}</option>)}
            </select>
        </>
    );
}
