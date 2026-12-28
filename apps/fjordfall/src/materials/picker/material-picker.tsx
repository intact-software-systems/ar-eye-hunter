import { Pipette } from 'lucide-react';
import {
    useEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import {
    colourNames,
    colours,
    palette
} from '../../drawing/palette.ts';
import { sides } from '../../layers/projection/block-projections.ts';
import { ViewOptions } from '../../layers/projection/view-options.tsx';
import type { Studio } from '../../world/studio.ts';
import { materialFavourites } from '../storage/material-favourites.ts';
import { materialSample } from './material-sample.ts';
import './material-picker.css';

function describe(ink: number) {
    const { material, colour } = palette[ink - 1];
    return material + ' ' + colour;
}

interface StripProps {
    readonly title: 'Favourite' | 'Used';
    readonly inks: readonly number[];
    readonly selected: number;
    readonly choose: (ink: number) => void;
}
function Strip({ title, inks, selected, choose }: StripProps) {
    return (
        <div className="ink-strip">
            {inks.map((ink) => (
                <button
                    key={ink}
                    style={{ backgroundColor: palette[ink - 1].colour }}
                    aria-pressed={ink === selected}
                    aria-label={title + ' ' + describe(ink)}
                    title={describe(ink)}
                    onClick={() => choose(ink)}
                >
                    <span>{palette[ink - 1].material}</span>
                </button>
            ))}
        </div>
    );
}

export function MaterialPicker({ studio }: { studio: Studio; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [open, setOpen] = useState(false);
    return (
        <>
            <button
                className="open-materials"
                aria-label="Colours and surfaces"
                title="Eyedropper and favourites"
                aria-haspopup="dialog"
                onClick={() => {
                    setOpen(true);
                    dialog.current?.showModal();
                }}
            >
                <Pipette />
            </button>
            <dialog
                ref={dialog}
                className="ink-picker"
                aria-label="Colours and surfaces"
                onClose={(event) => {
                    event.stopPropagation();
                    setOpen(false);
                }}
            >
                {open && <Picker studio={studio} close={() => dialog.current?.close()} />}
            </dialog>
        </>
    );
}

function Picker({ studio, close }: { studio: Studio; close: () => void; }) {
    const [ink, choose] = useState(studio.snapshot().ink);
    return (
        <>
            <Eyedropper studio={studio} ink={ink} choose={choose} />
            <Favourites ink={ink} choose={choose} />
            <div className="row">
                <button onClick={close}>Cancel</button>
                <button
                    className="primary"
                    onClick={() => {
                        studio.ink(ink);
                        close();
                    }}
                >
                    Use material
                </button>
            </div>
        </>
    );
}
interface InkChoiceProps {
    readonly ink: number;
    readonly choose: (ink: number) => void;
}

function Eyedropper({ studio, ink, choose }: InkChoiceProps & { readonly studio: Studio; }) {
    const item = studio.snapshot().mode === 'Draw' ? undefined : studio.selection;
    const sketch = studio.sketch;
    const [side, look] = useState<typeof sides[number]>('Front');
    const sample = useMemo(() => materialSample(sketch, item, side), [item, sketch, side]);
    return (
        <>
            <div className="row">
                <strong>Colours and surfaces</strong>
                {item && (
                    <select
                        aria-label="Sample view"
                        value={side}
                        onChange={(event) => look(event.target.value as typeof side)}
                    >
                        <ViewOptions views={sides} forward={item.forward} />
                    </select>
                )}
            </div>
            {sample.used.length
                ? <small>Eyedropper · Pick from your {item ? 'model' : 'drawing'}.</small>
                : <small>Current colour from the palette. Draw first to use the eyedropper.</small>}
            {!!sample.used.length && (
                <>
                    <svg
                        aria-label="Eyedropper preview"
                        className="ink-preview"
                        viewBox={'-1 -1 ' + (sample.width + 2) + ' ' + (sample.height + 2)}
                    >
                        {sample.inks.map((n, i) =>
                            n
                                ? (
                                    <rect
                                        key={i}
                                        x={i % sample.width}
                                        y={Math.floor(i / sample.width)}
                                        width={1}
                                        height={1}
                                        fill={palette[n - 1].colour}
                                        onClick={() => choose(n)}
                                    />
                                )
                                : null
                        )}
                    </svg>
                    <Strip title="Used" inks={sample.used} selected={ink} choose={choose} />
                </>
            )}
        </>
    );
}
function Favourites({ ink, choose }: InkChoiceProps) {
    const [saved, replace] = useState<number[]>([]);
    const [pending, busy] = useState(true);
    const [issue, warn] = useState('');
    const favourite = saved.includes(ink);
    useEffect(() => {
        let active = true;
        void materialFavourites().then((values) => {
            if (active) {
                replace(values);
            }
        }).catch(() => {
            if (active) {
                warn('Could not read favourites on this device.');
            }
        }).finally(() => {
            if (active) {
                busy(false);
            }
        });
        return () => {
            active = false;
        };
    }, []);
    async function toggle() {
        busy(true);
        try {
            replace(await materialFavourites({ ink, saved: !favourite }));
            warn('');
        }
        catch {
            warn('Could not save favourites. You can still use this material.');
        }
        finally {
            busy(false);
        }
    }
    return (
        <>
            <div className="row">
                <strong>{colourNames[(ink - 1) % colours.length]} · {palette[ink - 1].material}</strong>
                <button disabled={pending} onClick={() => void toggle()}>
                    {favourite ? 'Remove favourite' : 'Save favourite'}
                </button>
            </div>
            <small>Favourites on this device</small>
            {saved.length
                ? <Strip title="Favourite" inks={saved} selected={ink} choose={choose} />
                : <small>Save a favourite to use it again in any world.</small>}
            {issue && <small role="alert">{issue}</small>}
        </>
    );
}
