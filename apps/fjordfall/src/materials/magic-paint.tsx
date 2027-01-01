import { Paintbrush } from 'lucide-react';
import {
    useMemo,
    useState
} from 'react';

import { jsonEquals } from '@shared/repository/state-utils.ts';

import { usePlayDialog } from '../controls/session/use-play-dialog.ts';
import type { PreviewDrawing } from '../controls/stage-renderer.ts';
import { ModelPreview } from '../controls/tricks/trick-stage.tsx';
import {
    colourNames,
    colours,
    drawingStyles,
    palette,
    sparkleStyles,
    type SurfaceFinish
} from '../drawing/palette.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { resolvePaintFinish, withDrawingStyle } from './finishes/paint-finish.ts';
import { effectTargets, withPaintFinish } from './surface-editor.tsx';
import './magic-paint.css';

const paints = {
    Starlight: { effect: 'Lights', properties: { gloss: 48, reflection: 8, transparency: 0 } },
    Tide: { effect: 'Water', properties: { gloss: 66, reflection: 22, transparency: 16 } },
    Embers: { effect: 'Lava', properties: { gloss: 15, reflection: 0, transparency: 0 } }
} as const satisfies Record<string, SurfaceFinish>;

export function MagicPaint({ studio, item }: RuleFocus) {
    const [open, show] = useState(false);
    return (
        <>
            <button
                aria-label="Magic paint"
                aria-description="Effects for one colour at a time"
                onClick={() => show(true)}
            >
                <Paintbrush aria-hidden="true" />
                <span>
                    Magic paint<small>One colour</small>
                </span>
            </button>
            {open && <PaintMixer studio={studio} item={item} close={() => show(false)} />}
        </>
    );
}

interface MixerProps extends RuleFocus {
    readonly close: () => void;
}

type PaintView = 'Original' | 'Compare' | 'Draft';
function PaintMixer({ studio, item, close }: MixerProps) {
    const dialog = usePlayDialog(undefined);
    const [source] = useState(item);
    const [draftSource] = useState(studio.snapshot().draftSource);
    const targets = useMemo(() => effectTargets(source, draftSource).filter((target) => target.count), [
        source,
        draftSource
    ]);
    const [mode, show] = useState<PaintView>('Draft');
    const [draft, preview] = useState(source);
    const [paused, pause] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const [issue, report] = useState('');
    const unchanged = source.surface === draft.surface && jsonEquals(source.surfaceEffects, draft.surfaceEffects) &&
        jsonEquals(source.paintProperties, draft.paintProperties);
    function keep() {
        const view = studio.snapshot();
        if (view.draft === source && view.draftSource === draftSource && studio.update(draft)) {
            close();
        }
        else {
            report('Could not apply paint. Close and try again.');
        }
    }
    return (
        <dialog className="paint-mixer" ref={dialog} aria-label="Magic paint" onCancel={close}>
            <div className="row">
                <strong>Magic paint</strong>
                <button onClick={() => pause(!paused)}>{paused ? 'Resume preview' : 'Pause preview'}</button>
                <button onClick={close}>Cancel</button>
            </div>
            <PaintChoices
                {...{ targets, draft, source, mode, show, preview }}
                level={studio.graphics.level}
                paused={paused}
            />
            {issue && <small role="alert">{issue}</small>}
            <div className="row">
                <button
                    disabled={unchanged}
                    onClick={() => {
                        show('Draft');
                        preview(source);
                    }}
                >
                    Start over
                </button>
                <button className="primary" disabled={unchanged || mode === 'Original'} onClick={keep}>
                    Keep paint
                </button>
            </div>
        </dialog>
    );
}

function matches(current: SurfaceFinish, paint: SurfaceFinish) {
    const { gloss, reflection, transparency } = current.properties;
    return current.effect === paint.effect && gloss === paint.properties.gloss &&
        reflection === paint.properties.reflection && transparency === paint.properties.transparency;
}

interface PaintChoicesProps {
    readonly source: WorldObject;
    readonly mode: PaintView;
    readonly show: (mode: PaintView) => void;
    readonly level: number;
    readonly paused: boolean;
    readonly targets: ReturnType<typeof effectTargets>;
    readonly draft: WorldObject;
    readonly preview: (item: WorldObject) => void;
}

const compared = ['Clay', 'Plush', 'Toy plastic'] as const;
const quickStyles = [...compared, 'Carved wood', 'Polished', 'Porcelain'] as const;
const moreStyles = [...drawingStyles.filter((style) => !quickStyles.some((choice) => choice === style)), undefined];
type FinishChoice = SurfaceFinish['properties']['style'] | 'Toy plastic' | 'Porcelain';

const glazes = {
    'Toy plastic': { style: 'Polished', gloss: 62, reflection: 6 },
    Porcelain: { style: 'Clay', gloss: 85, reflection: 18 }
} as const;

function selectedStyle({ properties }: SurfaceFinish): FinishChoice {
    for (const name of ['Toy plastic', 'Porcelain'] as const) {
        const glaze = glazes[name];
        if (
            properties.style === glaze.style && properties.gloss === glaze.gloss &&
            properties.reflection === glaze.reflection
        ) {
            return name;
        }
    }
    return properties.style;
}

function previewStyle(item: WorldObject, ink: number, choice: FinishChoice) {
    const current = resolvePaintFinish(item, ink);
    if (choice === 'Toy plastic' || choice === 'Porcelain') {
        return withPaintFinish(item, ink, {
            effect: current.effect,
            properties: { ...current.properties, ...glazes[choice] }
        });
    }
    if (selectedStyle(current) !== current.properties.style) {
        const unglazed = withPaintFinish(item, ink, {
            effect: current.effect,
            properties: { ...current.properties, gloss: 0, reflection: 0 }
        });
        return withDrawingStyle(unglazed, ink, choice);
    }
    return withDrawingStyle(item, ink, choice);
}

function PaintChoices({ targets, draft, preview, level, paused, source, mode, show }: PaintChoicesProps) {
    const [index, select] = useState(0);
    const compare = mode === 'Compare';
    const target = targets[index];
    const drawing = useMemo(() =>
        compare && target && !target.protectedBy
            ? [
                previewStyle(draft, target.ink, compared[0]),
                previewStyle(draft, target.ink, compared[1]),
                previewStyle(draft, target.ink, compared[2])
            ] as const
            : draft, [compare, target, draft]);

    if (!target) {
        return <small>Draw a shape first.</small>;
    }

    function apply(item: WorldObject) {
        show('Draft');
        preview(item);
    }
    return (
        <>
            <div className="paint-stage">
                <PaintPreview
                    level={level}
                    paused={paused}
                    drawing={mode === 'Original' ? source : drawing}
                    compare={compare && !target.protectedBy}
                    disabled={!!target.protectedBy}
                    toggle={() => show(compare ? 'Draft' : 'Compare')}
                />
                <StyleButtons
                    draft={draft}
                    ink={target.ink}
                    disabled={!!target.protectedBy}
                    apply={apply}
                    choices={compare && !target.protectedBy ? compared : quickStyles}
                />
            </div>
            <div className="paint-options">
                <PaintColour targets={targets} index={index} select={select} />
                <FinishChoices draft={draft} ink={target.ink} disabled={!!target.protectedBy} apply={apply} />
                <ShapePreview mode={mode} show={show} draft={draft} apply={apply} />
            </div>
        </>
    );
}

interface PaintPreviewProps {
    readonly level: number;
    readonly paused: boolean;
    readonly drawing: PreviewDrawing;
    readonly compare: boolean;
    readonly disabled: boolean;
    readonly toggle: () => void;
}

function PaintPreview({ level, paused, drawing, compare, disabled, toggle }: PaintPreviewProps) {
    const [light, setLight] = useState<'Day' | 'Night'>('Day');
    const [angle, turn] = useState(0);
    return (
        <>
            <div className="paint-model" data-light={light}>
                <ModelPreview
                    label="Magic paint preview"
                    drawing={drawing}
                    level={level}
                    paused={paused}
                    yaw={angle * Math.PI / 4}
                    light={light}
                />
            </div>
            <div className="paint-view">
                {(['Day', 'Night'] as const).map((value) => (
                    <button
                        key={value}
                        aria-pressed={light === value}
                        onClick={() => setLight(value)}
                    >
                        {value}
                    </button>
                ))}
                <button onClick={() => turn((angle + 1) % 8)}>Turn view</button>
                <button disabled={disabled} aria-pressed={compare} onClick={toggle}>Compare</button>
            </div>
        </>
    );
}

interface PaintColourProps {
    readonly targets: ReturnType<typeof effectTargets>;
    readonly index: number;
    readonly select: (index: number) => void;
}

function PaintColour({ targets, index, select }: PaintColourProps) {
    const target = targets[index];
    return (
        <>
            <label>
                <i style={{ background: palette[target.ink - 1].colour }} />Paint colour
                <select aria-label="Paint colour" value={index} onChange={(e) => select(Number(e.target.value))}>
                    {targets.map(({ ink }, i) => (
                        <option key={ink} value={i}>
                            {colourNames[(ink - 1) % colours.length]} · {palette[ink - 1].material}
                        </option>
                    ))}
                </select>
            </label>
            <small>
                {target.protectedBy
                    ? 'Unlock or show ' + target.protectedBy + ' first.'
                    : 'Matching blocks only. Custom faces stay as drawn.'}
            </small>
        </>
    );
}

interface FinishChoicesProps {
    readonly draft: WorldObject;
    readonly ink: number;
    readonly disabled: boolean;
    readonly apply: (item: WorldObject) => void;
}

interface StyleButtonsProps extends FinishChoicesProps {
    readonly choices: readonly FinishChoice[];
}

function styleLabel(choice: FinishChoice) {
    return Object.entries(sparkleStyles).find(([, style]) => style === choice)?.[0] ?? choice ?? 'Original';
}

function StyleButtons({ draft, ink, disabled, apply, choices }: StyleButtonsProps) {
    const style = selectedStyle(resolvePaintFinish(draft, ink));
    return (
        <div
            className="paint-styles"
            role="group"
            aria-label={choices === compared ? 'Choose a finish to enlarge' : 'Paint styles'}
        >
            {choices.map((choice) => (
                <button
                    key={choice ?? 'Original'}
                    disabled={disabled}
                    aria-pressed={style === choice}
                    onClick={() => apply(previewStyle(draft, ink, choice))}
                >
                    {styleLabel(choice)}
                </button>
            ))}
        </div>
    );
}

function FinishChoices({ draft, ink, disabled, apply }: FinishChoicesProps) {
    const current = resolvePaintFinish(draft, ink);
    const { style } = current.properties;
    return (
        <>
            <div className="paint-spells" role="group" aria-label="Colour effects">
                {Object.entries(paints).map(([name, finish]) => (
                    <button
                        key={name}
                        disabled={disabled || matches(current, finish)}
                        aria-pressed={matches(current, finish)}
                        onClick={() =>
                            apply(withPaintFinish(draft, ink, {
                                effect: finish.effect,
                                properties: style ? { ...finish.properties, style } : finish.properties
                            }))}
                    >
                        {name}
                    </button>
                ))}
            </div>
            <StyleButtons draft={draft} ink={ink} disabled={disabled} apply={apply} choices={moreStyles} />
        </>
    );
}

function ShapePreview(
    { mode, show, draft, apply }: Pick<PaintChoicesProps, 'mode' | 'show' | 'draft'> & {
        readonly apply: (item: WorldObject) => void;
    }
) {
    const before = mode === 'Original';
    return (
        <div className="paint-spells" role="group" aria-label="Whole shape">
            <button
                aria-pressed={!!before}
                onClick={() => {
                    show(before ? 'Draft' : 'Original');
                }}
            >
                See original
            </button>
            <button
                aria-pressed={!before && !draft.surface}
                onClick={() => {
                    const { surface, ...crisp } = draft;
                    apply(crisp);
                }}
            >
                Crisp edges
            </button>
            <button
                aria-pressed={!before && !!draft.surface}
                onClick={() => apply({ ...draft, surface: 'Smooth' })}
            >
                Soft joins
            </button>
        </div>
    );
}
