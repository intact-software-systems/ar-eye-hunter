import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Paintbrush } from 'lucide-react';
import {
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { ModelPreview } from '../controls/trick-stage.tsx';
import {
    colourNames,
    colours,
    palette,
    type SurfaceFinish
} from '../drawing/palette.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { resolvePaintFinish } from './finish-area.ts';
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
            <button onClick={() => show(true)}>
                <Paintbrush />Magic paint
            </button>
            {open && <PaintMixer studio={studio} item={item} close={() => show(false)} />}
        </>
    );
}

interface MixerProps extends RuleFocus {
    readonly close: () => void;
}

function PaintMixer({ studio, item, close }: MixerProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => dialog.current?.showModal(), []);
    const [source] = useState(item);
    const [draft, preview] = useState(source);
    const [paused, pause] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const [issue, report] = useState('');
    const unchanged = jsonEquals(source.surfaceEffects, draft.surfaceEffects) &&
        jsonEquals(source.paintProperties, draft.paintProperties);
    function dismiss() {
        dialog.current?.close();
        close();
    }
    function keep() {
        if (studio.snapshot().draft === source && studio.update(draft)) {
            dismiss();
        }
        else {
            report('Could not apply paint. Close and try again.');
        }
    }
    return (
        <dialog className="paint-mixer" ref={dialog} aria-label="Magic paint" onCancel={dismiss}>
            <div className="row">
                <strong>Magic paint</strong>
                <button onClick={dismiss}>Cancel</button>
            </div>
            <div className="paint-model">
                <ModelPreview
                    label="Magic paint preview"
                    drawing={draft}
                    level={studio.graphics.level}
                    paused={paused}
                />
            </div>
            <button onClick={() => pause(!paused)}>{paused ? 'Resume preview' : 'Pause preview'}</button>
            <PaintChoices source={source} draft={draft} preview={preview} />
            {issue && <small role="alert">{issue}</small>}
            <div className="row">
                <button disabled={unchanged} onClick={() => preview(source)}>Start over</button>
                <button className="primary" disabled={unchanged} onClick={keep}>Keep paint</button>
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
    readonly draft: WorldObject;
    readonly preview: (item: WorldObject) => void;
}

function PaintChoices({ source, draft, preview }: PaintChoicesProps) {
    const targets = useMemo(() => effectTargets(source).filter((target) => target.count), [source]);
    const [index, select] = useState(0);
    const target = targets[index];

    if (!target) {
        return <small>Draw a shape first.</small>;
    }
    const current = resolvePaintFinish(draft, target.ink);
    return (
        <>
            <label>
                <i style={{ background: palette[target.ink - 1].colour }} />Paint colour
                <select
                    aria-label="Paint colour"
                    value={index}
                    onChange={(e) => select(Number(e.target.value))}
                >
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
                    : 'Paint matching blocks. Custom faces keep their finish.'}
            </small>
            <div className="paint-spells">
                {Object.entries(paints).map(([name, finish]) => (
                    <button
                        key={name}
                        disabled={!!target.protectedBy || matches(current, finish)}
                        aria-pressed={matches(current, finish)}
                        onClick={() => preview(withPaintFinish(draft, target.ink, finish))}
                    >
                        {name}
                    </button>
                ))}
            </div>
        </>
    );
}
