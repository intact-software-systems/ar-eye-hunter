import { Sparkles } from 'lucide-react';
import {
    useMemo,
    useState
} from 'react';

import { useShapePreview, type ShapeDialogProps } from '../../controls/profiles/use-shape-preview.ts';
import { usePlayDialog } from '../../controls/session/use-play-dialog.ts';
import { ModelPreview } from '../../controls/tricks/trick-stage.tsx';
import { colourNames, sparkleStyles } from '../../drawing/palette.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { effectTargets } from '../surface-editor.tsx';
import { withDrawingStyle } from './paint-finish.ts';

import { ComparePlain } from './compare-plain.tsx';
import './finish-drawing.css';

const materials = {
    Clay: 'Clay',
    'Painted wood': 'Painted wood',
    Enamel: 'Polished',
    Glass: 'Glass',
    Metal: 'Metal',
    Jelly: 'Jelly'
} as const;

const materialOptions = { ...materials, Wild: 'Feathers' } as const;

const finishes = {
    ...sparkleStyles,
    Soft: 'Plush',
    ...materialOptions,
    Wooden: 'Carved wood',
    Mechanical: 'Plates',
    Fur: 'Fur',
    Scales: 'Scales',
    Plain: undefined
} as const;

const startingStyles = [
    { name: 'Soft toy', finish: 'Soft', smooth: true },
    { name: 'Clay', finish: 'Clay', smooth: true },
    { name: 'Wooden toy', finish: 'Wooden', smooth: true },
    { name: 'Cartoon', finish: 'Enamel', smooth: false },
    { name: 'Inflatable', finish: 'Enamel', smooth: true },
    { name: 'Blocky', finish: 'Plain', smooth: false },
    { name: 'Natural', finish: 'Fur', smooth: true }
] as const;

interface FinishProps extends RuleFocus {
    readonly kept: () => void;
}

export function FinishDrawing({ studio, item, kept }: FinishProps) {
    const [original, show] = useState<WorldObject>();
    return (
        <>
            <button
                aria-label="Try finishes"
                aria-description="All unlocked colours or one area"
                onClick={() => show(item)}
            >
                <Sparkles aria-hidden="true" />
                <span>
                    Try finishes<small>All unlocked</small>
                </span>
            </button>
            {original && <FinishDialog studio={studio} item={original} kept={kept} close={() => show(undefined)} />}
        </>
    );
}

const names = Object.keys(finishes) as (keyof typeof finishes)[];

function useFinishPreview(props: ShapeDialogProps & FinishProps) {
    const { item, studio, close, kept } = props;
    const dialog = usePlayDialog(undefined);
    const { apply, source, notice } = useShapePreview({
        ...props,
        close: () => {
            close();
            kept();
        }
    }, 'Try finishes');
    const [choice, pick] = useState<keyof typeof finishes>();
    const [angle, turn] = useState(0);
    const [ink, select] = useState(0);
    const [dusk, dim] = useState(false);
    const [smooth, soften] = useState(!!item.surface);
    const [held, compare] = useState(false);
    const colours = useMemo(() => effectTargets(item, source).filter((t) => t.count), [item, source]);
    const unlocked = useMemo(() => colours.filter((t) => !t.protectedBy && (!ink || ink === t.ink)), [ink, colours]);
    const targets = useMemo(() => {
        return finishTargets(unlocked, ink, choice);
    }, [ink, choice, unlocked]);
    const styles = new Set(targets.map((t) => item.paintProperties?.[t.ink]?.style));
    const current = styles.size === 1 ? names.find((name) => styles.has(finishes[name])) : undefined;
    const finish = held ? 'Plain' : choice;
    const paint = useMemo(
        () => finish ? targets.reduce((model, { ink }) => withDrawingStyle(model, ink, finishes[finish]), item) : item,
        [finish, item, targets]
    );
    const preview = useMemo(() => {
        if (!!paint.surface === smooth) {
            return paint;
        }
        const { surface, ...crisp } = paint;
        return smooth ? { ...crisp, surface: 'Smooth' as const } : crisp;
    }, [paint, smooth]);
    const unchanged = (!choice || choice === current) && smooth === !!item.surface;
    const selected = choice ?? current;
    let status = '';
    if (!targets.length) {
        status = 'Unlock a painted colour to try a finish.';
    }
    else if (held) {
        status = 'Plain';
    }
    else if (targets.length < unlocked.length) {
        status = choice === 'Magical' ? 'Small colours kept' : 'Main colour only';
    }
    else if (unchanged) {
        const [style] = styles;
        const label = current ?? style;
        status = styles.size === 1 && label ? 'Already ' + label.toLowerCase() : 'Mixed finishes';
    }
    return {
        panel: { dialog, close, turn, angle, unchanged, held, apply, preview, studio },
        lighting: { dusk, notice, status, ink, select, pick, colours, item, compare, dim },
        material: { targets, choice, current, soften, smooth, selected }
    };
}

function FinishDialog(props: ShapeDialogProps & FinishProps) {
    const model = useFinishPreview(props);
    const {
        panel: { dialog, close, turn, angle, unchanged, held, apply, preview, studio },
        lighting: { dusk, notice, status, ink, select, pick, colours, item, compare, dim }
    } = model;
    return (
        <dialog ref={dialog} className="finish-drawing" aria-label="Try finishes" onCancel={close}>
            <div>
                <button onClick={close}>Cancel</button>
                <button onClick={() => turn(angle + Math.PI / 2)}>Turn around</button>
                {unchanged
                    ? <button className="primary" onClick={close}>Done</button>
                    : <button className="primary" disabled={held} onClick={() => apply(preview)}>Keep finish</button>}
            </div>
            <section>
                <ModelPreview
                    drawing={preview}
                    label={held ? 'Plain comparison' : 'My finish'}
                    level={studio.graphics.level}
                    paused
                    yaw={angle}
                    light={dusk ? 'Dusk' : 'Day'}
                />
                {notice ? <span role="alert">{notice}</span> : status && <span role="status">{status}</span>}
            </section>
            <div className="finish-target">
                <select
                    aria-label="Finish colour"
                    value={ink}
                    onChange={(event) => {
                        select(Number(event.target.value));
                        pick(undefined);
                    }}
                >
                    <option value={0}>All unlocked</option>
                    {colours.map((t) => (
                        <option key={t.ink} value={t.ink} disabled={!!t.protectedBy}>
                            {colourNames[(t.ink - 1) % colourNames.length]} · {item.sketch.palette[t.ink - 1].material}
                            {t.protectedBy ? ' · locked' : ''}
                        </option>
                    ))}
                </select>
                <ComparePlain compare={compare} />
                <button onClick={() => dim(!dusk)}>{dusk ? 'Daylight' : 'Dusk'}</button>
            </div>
            <FinishStyles {...model} />
        </dialog>
    );
}
function FinishStyles(
    {
        panel: { unchanged },
        lighting: { pick, item },
        material: { targets, choice, current, soften, smooth, selected }
    }: ReturnType<typeof useFinishPreview>
) {
    return (
        <>
            <div>
                {names.filter((name) => !(name in materials)).map((name) => (
                    <button
                        key={name}
                        disabled={!targets.length}
                        aria-pressed={selected === name}
                        onClick={() => pick(name)}
                    >
                        {name}
                    </button>
                ))}
                <button
                    aria-pressed={!choice && !current && unchanged}
                    onClick={() => {
                        pick(undefined);
                        soften(!!item.surface);
                    }}
                >
                    Original
                </button>
                <button onClick={() => soften(!smooth)}>{smooth ? 'Crisp edges' : 'Smooth edges'}</button>
                <select
                    aria-label="Starting style"
                    value={startingStyles.find((s) => s.finish === selected && s.smooth === smooth)?.name ?? ''}
                    disabled={!targets.length}
                    onChange={(event) => {
                        const style = startingStyles[event.target.selectedIndex - 1];
                        pick(style.finish);
                        soften(style.smooth);
                    }}
                >
                    <option value="" disabled>Style</option>
                    {startingStyles.map((s) => <option key={s.name}>{s.name}</option>)}
                </select>
                <select
                    aria-label="Material finish"
                    disabled={!targets.length}
                    value={selected && selected in materialOptions ? selected : ''}
                    onChange={(e) => pick(e.target.value as keyof typeof materialOptions)}
                >
                    <option value="" disabled>Material</option>
                    <option value="Wild">Feathers</option>
                    {Object.keys(materials).map((name) => <option key={name}>{name}</option>)}
                </select>
            </div>
        </>
    );
}

function finishTargets(
    unlocked: ReturnType<typeof effectTargets>,
    ink: number,
    choice: keyof typeof finishes | undefined
) {
    // Broad reflections hide small marks. Start on the largest unlocked colour.
    if (!ink && (choice === 'Glass' || choice === 'Metal' || choice === 'Jelly')) {
        return unlocked.slice(0, 1);
    }
    if (ink || choice !== 'Magical') {
        return unlocked;
    }
    // Relative to the largest unlocked patch, so even a tiny drawing gets some stardust.
    const largest = Math.max(0, ...unlocked.map((t) => t.count));
    return unlocked.filter((t) => t.count >= largest / 10);
}
