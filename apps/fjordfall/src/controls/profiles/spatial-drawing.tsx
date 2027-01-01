import {
    Brush,
    Check,
    Maximize,
    Pencil,
    PencilLine,
    Rotate3D,
    Sparkles,
    Spline
} from 'lucide-react';
import {
    createContext,
    useContext,
    useEffect,
    useRef,
    useState,
    type ReactNode,
    type RefObject
} from 'react';

import { AREA, computeVolume } from '../../drawing/extrusion.ts';
import { colourNames, colours } from '../../drawing/palette.ts';
import {
    applySpatialMagic,
    spatialMagic,
    type SpatialMagic
} from '../../drawing/sculpt/space/apply-spatial-magic.ts';
import { createSpaceDrawing } from '../../drawing/sculpt/space/space-guide.ts';
import {
    drawSpatialStroke,
    pullShapes,
    type PullShape,
    type SpatialStroke
} from '../../drawing/sculpt/space/spatial-stroke.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { StudioView } from '../../world/studio-view.ts';
import { bindSpatialCanvas } from './bind-spatial-canvas.ts';
import type { DrawingSession } from './spatial-input.ts';

import './spatial-drawing.css';

interface ThicknessPreview {
    readonly before: WorldObject;
    readonly after: WorldObject;
}

interface DrawingMode {
    readonly thickness: WorldObject | undefined;
    readonly previewThickness: (preview: ThicknessPreview | undefined) => void;
    readonly active: 'Draw' | 'Sculpt' | undefined;
    readonly open: (trigger: HTMLButtonElement, tool: 'Draw' | 'Sculpt') => void;
    readonly close: () => void;
}
export const DrawingModeContext = createContext<DrawingMode | undefined>(undefined);
const modes = { Pencil, Brush, Pull: Spline, Turn: Rotate3D };
const hints = {
    Pencil: 'Drag to draw a thin line.',
    Brush: 'Drag to draw a thick line.',
    Pull: 'Pull on paint or drag outside to turn.',
    Turn: 'Drag to turn. Pinch or scroll to zoom.'
};

export interface DrawingToolsProps extends RuleFocus {
    readonly scene: FjordScene;
    readonly canvas: RefObject<HTMLCanvasElement | null>;
    readonly close: () => void;
}

interface Protection {
    readonly source: StudioView['draftSource'];
    readonly protectedBlock: DrawingSessionGuard;
    readonly offset: number;
}
type DrawingSessionGuard = (block: number) => string;

export function DrawingModeProvider({ children, view }: { readonly children: ReactNode; readonly view: StudioView; }) {
    const [selection, select] = useState<{ readonly trigger: HTMLButtonElement; readonly tool: 'Draw' | 'Sculpt'; }>();
    const [preview, previewThickness] = useState<ThicknessPreview>();
    const open: DrawingMode['open'] = (trigger, tool) => select({ trigger, tool });
    const current = view.mode === 'Create' && !view.target && !view.pending && !view.outline
        ? view.draft?.id
        : undefined;
    const thickness = current && !selection && preview && preview.before === view.draft ? preview.after : undefined;
    useEffect(() => select(undefined), [current, view.world.id]);
    function close() {
        select(undefined);
        requestAnimationFrame(() => selection?.trigger.focus({ preventScroll: true }));
    }
    return (
        <DrawingModeContext
            value={{ active: current ? selection?.tool : undefined, open, close, thickness, previewThickness }}
        >
            {children}
        </DrawingModeContext>
    );
}

export function SpatialDrawing({ compact }: RuleFocus & { readonly compact?: boolean; }) {
    const drawing = useContext(DrawingModeContext);
    return (
        <button
            className={compact ? undefined : 'primary'}
            title="Draw in 3D"
            onClick={(event) => drawing?.open(event.currentTarget, 'Draw')}
        >
            <PencilLine aria-hidden="true" />
            {compact ? 'Pencil' : 'Draw in 3D'}
        </button>
    );
}

export function canEditDrawing({ studio, item }: RuleFocus, source: StudioView['draftSource']) {
    const view = studio.snapshot();
    return !studio.room && view.mode === 'Create' && view.draft === item && view.draftSource === source &&
        !view.target && !view.pending && !view.busy && !view.revision && !view.outline && !view.testing;
}

function useDrawing({ studio, item }: RuleFocus) {
    const [notice, report] = useState('');
    const [drawing, busy] = useState(false);
    const [mode, choose] = useState<DrawingSession['mode']>('Pencil');
    const [shape, selectShape] = useState<PullShape>('Curl');
    const [ink, paint] = useState(studio.snapshot().ink);
    // Keep original layer ownership with each undoable model, including padding inserted at the back.
    const [owners] = useState(() => new WeakMap<WorldObject, Protection>());
    const { draftSource: source } = studio.snapshot();
    const known = owners.get(item);
    const protection = known && known.source === source
        ? known
        : { source, protectedBlock: createSpaceDrawing(item, source).protectedBlock, offset: 0 };
    const protectedBlock = (block: number) => protection.protectedBlock(block - protection.offset * AREA);
    function commit(result: WorldObject | string, backRoom = 0) {
        if (typeof result === 'string') {
            report(result);
            return;
        }
        if (!canEditDrawing({ studio, item }, source)) {
            report('Drawing changed. Try again.');
            return;
        }
        const shift = backRoom ? result.sketch.depth - item.sketch.depth : 0;
        owners.set(result, { ...protection, offset: protection.offset + shift });
        if (!studio.reshape(result) && !studio.snapshot().revision) {
            report(studio.snapshot().notice || 'Could not reshape this drawing.');
            return;
        }
        report('');
    }
    function finish(stroke: SpatialStroke) {
        commit(drawSpatialStroke(stroke, protectedBlock), stroke.backRoom);
    }
    function reshape(action: SpatialMagic) {
        commit(applySpatialMagic({ item, volume: computeVolume(item.sketch), protectedBlock }, action));
    }
    const session = { mode, shape, item, ink, finish, busy, report };
    return { session, drawing, notice, reshape, choose, selectShape, paint };
}

export function SpatialTools(props: DrawingToolsProps) {
    const { canvas, scene, studio, item, close } = props;
    const drawing = useDrawing(props);
    const { session, notice } = drawing;
    const { mode, shape, ink } = session;
    const [menu, show] = useState<'Magic' | 'Colour'>();
    const trigger = useRef<HTMLButtonElement | null>(null);
    function dismiss() {
        show(undefined);
        trigger.current?.focus({ preventScroll: true });
    }
    useEffect(() => {
        if (canvas.current && !menu) {
            return bindSpatialCanvas(canvas.current, scene, session);
        }
    }, [scene, canvas, item, mode, shape, ink, menu, studio.snapshot().draftSource, studio.graphics.fineCurves]);
    useEffect(() => {
        const outside = (event: PointerEvent) => {
            if (
                menu && event.target instanceof Element &&
                !event.target.closest('.stroke-colour,.spatial-magic,.creation-back,[aria-expanded=true]')
            ) {
                show(undefined);
            }
        };
        window.addEventListener('pointerdown', outside);
        return () => {
            window.removeEventListener('pointerdown', outside);
        };
    }, [menu]);
    useEffect(() => {
        canvas.current?.focus({ preventScroll: true });
    }, [canvas]);
    return (
        <aside className="spatial-drawing" aria-label="Draw in 3D">
            <DrawingTools
                {...drawing}
                menu={menu}
                toggle={(next, button) => {
                    trigger.current = button;
                    session.report('');
                    show(next === menu ? undefined : next);
                }}
                fit={() => scene.focus(item)}
                close={close}
            />
            <small role="status" className={notice ? 'warning' : undefined}>{notice || hints[mode]}</small>
            {menu && <DrawingMenu menu={menu} drawing={drawing} dismiss={dismiss} />}
        </aside>
    );
}

interface ToolActions {
    readonly menu: 'Colour' | 'Magic' | undefined;
    readonly toggle: (menu: 'Colour' | 'Magic', button: HTMLButtonElement) => void;
    readonly fit: () => void;
    readonly close: () => void;
}
function DrawingTools(
    { session, drawing, choose, selectShape, menu, toggle, fit, close }: ReturnType<typeof useDrawing> & ToolActions
) {
    const { ink, mode, report } = session;
    const selected = (ink - 1) % colours.length;
    return (
        <div className="spatial-tools">
            {(['Pencil', 'Brush', 'Pull', 'Turn'] as const).map((name) => {
                const Icon = modes[name];
                return (
                    <button
                        key={name}
                        disabled={drawing}
                        aria-pressed={mode === name}
                        onClick={() => {
                            report('');
                            choose(name);
                        }}
                    >
                        <Icon aria-hidden="true" />
                        {name}
                    </button>
                );
            })}
            <button
                disabled={drawing}
                aria-label={'Stroke colour · ' + colourNames[selected]}
                aria-expanded={menu === 'Colour'}
                data-creation-back={menu === 'Colour' ? true : undefined}
                onClick={(event) => toggle('Colour', event.currentTarget)}
            >
                <i style={{ backgroundColor: colours[selected] }} />Colour
            </button>
            <button
                disabled={drawing}
                aria-expanded={menu === 'Magic'}
                data-creation-back={menu === 'Magic' ? true : undefined}
                onClick={(event) => toggle('Magic', event.currentTarget)}
            >
                <Sparkles aria-hidden="true" />Magic
            </button>
            {mode === 'Pull' && (
                <PullPicker
                    shape={session.shape}
                    disabled={drawing}
                    selectShape={(shape) => {
                        report('');
                        selectShape(shape);
                    }}
                />
            )}
            <button onClick={fit} disabled={drawing}>
                <Maximize aria-hidden="true" />Fit
            </button>
            <button className="primary" data-creation-back={!menu ? true : undefined} onClick={close}>
                <Check aria-hidden="true" />Done
            </button>
        </div>
    );
}

function StrokeColour({ ink, paint }: { readonly ink: number; readonly paint: (ink: number) => void; }) {
    const selected = (ink - 1) % colours.length;
    const [preview, show] = useState(selected);
    return (
        <div className="stroke-colour" role="group" aria-label="Choose stroke colour">
            <strong>{colourNames[preview]}</strong>
            {colourNames.map((name, i) => (
                <button
                    key={name}
                    autoFocus={selected === i}
                    aria-pressed={selected === i}
                    aria-label={name}
                    style={{ backgroundColor: colours[i] }}
                    onFocus={() => show(i)}
                    onPointerEnter={() => show(i)}
                    onClick={() => paint(ink - selected + i)}
                />
            ))}
        </div>
    );
}

interface DrawingMenuProps {
    readonly menu: 'Magic' | 'Colour';
    readonly drawing: ReturnType<typeof useDrawing>;
    readonly dismiss: () => void;
}
function DrawingMenu({ menu, drawing, dismiss }: DrawingMenuProps) {
    const { ink } = drawing.session;
    return menu === 'Colour'
        ? (
            <StrokeColour
                ink={ink}
                paint={(next) => {
                    drawing.paint(next);
                    dismiss();
                }}
            />
        )
        : (
            <div className="spatial-magic" role="group" aria-label="Magic">
                {spatialMagic.map((name) => (
                    <button
                        key={name}
                        autoFocus={name === spatialMagic[0]}
                        onClick={() => {
                            drawing.reshape(name);
                            dismiss();
                        }}
                    >
                        {name}
                    </button>
                ))}
            </div>
        );
}

interface PullPickerProps {
    readonly disabled: boolean;
    readonly shape: PullShape;
    readonly selectShape: (shape: PullShape) => void;
}
function PullPicker({ shape, disabled, selectShape }: PullPickerProps) {
    return (
        <select
            aria-label="Pull shape"
            value={shape}
            disabled={disabled}
            onChange={(event) => {
                selectShape(pullShapes[event.currentTarget.selectedIndex]);
            }}
        >
            {pullShapes.map((name) => <option key={name}>{name}</option>)}
        </select>
    );
}
