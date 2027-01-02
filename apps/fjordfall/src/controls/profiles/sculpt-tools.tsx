import {
    ArrowUpDown,
    Check,
    CirclePlus,
    Hand,
    Maximize,
    MoveHorizontal,
    Rotate3D,
    SlidersHorizontal,
    Spline,
    Square
} from 'lucide-react';
import {
    useContext,
    useEffect,
    useRef,
    useState
} from 'react';
import { createPortal } from 'react-dom';

import { colourNames } from '../../drawing/palette.ts';
import {
    directionalGesture,
    gestures,
    type ShapeSettings
} from '../../drawing/sculpt/shape-patch.ts';
import { useCameraView } from '../../scene/camera/view-cube.tsx';
import { bindCanvasInput } from './bind-spatial-canvas.ts';
import { shapeHint } from './patch-options.tsx';
import { SculptInput, type SculptFeedback } from './sculpt-input.ts';
import { DrawingModeContext, type DrawingToolsProps } from './spatial-drawing.tsx';
import { TipDetail } from './tip-detail.tsx';

import './sculpt-tools.css';

const direct = [
    { gesture: 'Pull / push', label: 'Pull', Icon: ArrowUpDown },
    { gesture: 'Stretch', label: 'Stretch', Icon: MoveHorizontal },
    { gesture: 'Bend', label: 'Bend', Icon: Spline },
    { gesture: 'Inflate', label: 'Inflate', Icon: CirclePlus },
    { gesture: 'Square off', label: 'Square', Icon: Square }
] as const;

interface SculptOptions {
    readonly settings: ShapeSettings;
    readonly change: (settings: ShapeSettings) => void;
    readonly more: boolean;
    readonly toggle: (more: boolean) => void;
}

export function SculptButton({ compact }: { readonly compact: boolean; }) {
    const drawing = useContext(DrawingModeContext);
    return (
        <button onClick={(event) => drawing?.open(event.currentTarget, 'Sculpt')}>
            {compact
                ? (
                    <>
                        <Hand aria-hidden="true" />Sculpt
                    </>
                )
                : 'Shape by touch'}
        </button>
    );
}

function useSculptInput({ studio, item, scene, canvas }: DrawingToolsProps, settings: ShapeSettings, viewing: boolean) {
    const [feedback, report] = useState<SculptFeedback>({ hint: '' });
    const { gesture, mirror } = settings;
    const source = studio.snapshot().draftSource;
    useEffect(() => {
        const element = canvas.current;
        if (element) {
            const input = new SculptInput(element, scene);
            const session = { studio, item, source, settings, viewing, report };
            return bindCanvasInput(element, scene, { input, session });
        }
    }, [canvas, scene, item, studio, settings, source, viewing, studio.graphics.fineCurves]);
    useEffect(() => {
        canvas.current?.focus({ preventScroll: true });
    }, [canvas]);
    useEffect(() => {
        const paired = mirror && !viewing && gesture !== 'Scarf' && gesture !== 'Join' && gesture !== 'Soft join';
        scene.showMirror(paired ? 'Width' : 'Off');
        return () => scene.showMirror('Off');
    }, [scene, item, gesture, mirror, viewing]);
    return feedback;
}

export function SculptTools(props: DrawingToolsProps) {
    const { scene, canvas, item, close } = props;
    const [settings, change] = useState<ShapeSettings>({
        gesture: 'Pull / push',
        mirror: false,
        protect: false,
        scarfInk: 4
    });
    const [panel, show] = useState<'tools' | 'compact' | 'more' | 'view'>('tools');
    const more = panel === 'more';
    const viewing = panel === 'view';
    const feedback = useSculptInput(props, settings, viewing);
    const { gesture } = settings;
    const stage = canvas.current?.parentElement;
    const hint = gesture === 'Pull / push'
        ? 'Drag up to pull, down to push'
        : gesture === 'Pinch'
        ? 'Drag up to pinch'
        : directionalGesture(gesture)
        ? gesture + ' · Drag across or up'
        : shapeHint(gesture, 0, 0);
    return (
        <aside data-compact={panel === 'compact'} className="spatial-drawing spatial-sculpt" aria-label="Sculpt">
            <div className="spatial-tools">
                {panel === 'compact'
                    ? <button onClick={() => show('tools')}>Tools</button>
                    : viewing
                    ? <SculptViews scene={scene} item={item} resume={() => show('tools')} />
                    : (
                        <>
                            <SculptGestures
                                {...{ settings, change, more }}
                                toggle={(open) => show(open ? 'more' : 'tools')}
                            />
                            <button onClick={() => show('view')}>
                                <Rotate3D aria-hidden="true" />View
                            </button>
                        </>
                    )}
                <button className="primary" data-creation-back={!more && !viewing ? true : undefined} onClick={close}>
                    <Check aria-hidden="true" />Done
                </button>
            </div>
            <small role="status" className={feedback.issue ? 'warning' : undefined}>
                {viewing ? 'Drag to turn · Pinch to zoom' : feedback.issue || feedback.hint || hint}
            </small>
            {more && <SculptSettings {...{ settings, change }} hide={() => show('compact')} />}
            {stage && createPortal(<SculptMarker {...feedback} settings={settings} item={item} />, stage)}
        </aside>
    );
}

function SculptGestures({ settings, change, more, toggle }: SculptOptions) {
    const advanced = !direct.some((entry) => entry.gesture === settings.gesture);
    return (
        <>
            {direct.map(({ gesture, label, Icon }) => (
                <button
                    key={gesture}
                    title={gesture}
                    aria-pressed={settings.gesture === gesture}
                    onClick={() => {
                        toggle(false);
                        change({ ...settings, gesture });
                    }}
                >
                    <Icon aria-hidden="true" />
                    {label}
                </button>
            ))}
            <button
                aria-pressed={advanced}
                aria-expanded={more}
                data-creation-back={more ? true : undefined}
                onClick={() => toggle(!more)}
            >
                <SlidersHorizontal aria-hidden="true" />More
            </button>
        </>
    );
}

function SculptSettings(
    { settings, change, hide }: Pick<SculptOptions, 'settings' | 'change'> & { readonly hide: () => void; }
) {
    const { gesture, mirror, protect } = settings;
    const paired = gesture !== 'Join' && gesture !== 'Soft join' && gesture !== 'Scarf';
    return (
        <div className="patch-options sculpt-settings" role="group" aria-label="Sculpt settings">
            <select
                aria-label="Shape gesture"
                value={gesture}
                onChange={(event) => change({ ...settings, gesture: gestures[event.currentTarget.selectedIndex] })}
            >
                {gestures.map((name) => <option key={name}>{name}</option>)}
            </select>
            {gesture === 'Scarf'
                ? (
                    <select
                        aria-label="Scarf colour"
                        value={settings.scarfInk}
                        onChange={(event) => change({ ...settings, scarfInk: Number(event.target.value) })}
                    >
                        {colourNames.map((name, i) => <option value={i + 1} key={name}>{name}</option>)}
                    </select>
                )
                : !directionalGesture(gesture) && (
                    <select
                        aria-label="Brush width"
                        value={settings.width ?? 0}
                        onChange={(event) => change({ ...settings, width: Number(event.target.value) || undefined })}
                    >
                        <option value={0}>Width</option>
                        {[3, 5, 7, 9].map((width) => <option key={width}>{width}</option>)}
                    </select>
                )}
            {paired && (
                <label>
                    <input
                        type="checkbox"
                        checked={mirror}
                        onChange={(event) => change({ ...settings, mirror: event.target.checked })}
                    />Mirror pair
                </label>
            )}
            {paired && !directionalGesture(gesture) && (
                <label>
                    <input
                        type="checkbox"
                        checked={protect}
                        onChange={(event) => change({ ...settings, protect: event.target.checked })}
                    />Keep hard edges
                </label>
            )}
            <button onClick={hide}>Hide tools</button>
        </div>
    );
}

function SculptViews(
    { scene, item, resume }: Pick<DrawingToolsProps, 'scene' | 'item'> & { readonly resume: () => void; }
) {
    const cube = useRef<HTMLDivElement>(null);
    const view = useCameraView(scene, cube);
    return (
        <>
            {(['Front', 'Right', 'Top', 'Back', 'Left'] as const).map((name) => (
                <button
                    key={name}
                    aria-pressed={view === name}
                    onClick={() => scene.snap(name)}
                >
                    {name}
                </button>
            ))}
            <button onClick={() => scene.focus(item)}>
                <Maximize aria-hidden="true" />Fit
            </button>
            <button data-creation-back onClick={resume}>
                <Hand aria-hidden="true" />Sculpt
            </button>
        </>
    );
}

function SculptMarker(
    { settings, patch, cursor, preview, item }:
        & SculptFeedback
        & Pick<SculptOptions, 'settings'>
        & Pick<DrawingToolsProps, 'item'>
) {
    const position = patch ?? cursor;
    if (!position) {
        return null;
    }
    return (
        <div className="sculpt-marker">
            {(!preview || settings.gesture !== 'Recess') && <i style={{ left: position.x, top: position.y }} />}
            {patch && directionalGesture(settings.gesture) && (
                <TipDetail base={(preview ?? item).sketch} patch={patch} />
            )}
        </div>
    );
}
