import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useState } from 'react';

import { jsonEquals } from '@shared/repository/state-utils.ts';

import { computeVolume } from '../drawing/extrusion.ts';
import { fishProfile } from '../drawing/fish-profile.ts';
import { resolveSwimHeading } from '../play/swim-heading.ts';
import { isStripedFin, stripedFin } from '../scene/striped-fin.ts';
import type { SwimDesign, WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { FinMountPicker } from './fin-mount-picker.tsx';

export interface FinEdit {
    readonly source: WorldObject;
    readonly design: SwimDesign;
    readonly headingChosen: boolean;
}

interface EditorProps {
    readonly studio: Studio;
    readonly edit: FinEdit;
    readonly change: (edit: FinEdit) => void;
    readonly done: () => void;
}

interface AppearanceProps {
    readonly fin: NonNullable<SwimDesign['fin']>;
    readonly change: (fin: NonNullable<SwimDesign['fin']>) => void;
}

const colours = { Coral: 0xff514a, Berry: 0xff3399, Aqua: 0x41e3d1 };

export function startFinEdit(source: WorldObject): FinEdit {
    const profile = fishProfile(source.sketch, computeVolume(source.sketch));
    return {
        source,
        design: source.swimDesign ?? { version: 1, heading: resolveSwimHeading(source, profile) },
        headingChosen: !!source.swimDesign
    };
}

export function FinButton(
    { item, open, disabled }: { readonly item: WorldObject; readonly open: () => void; readonly disabled: boolean; }
) {
    const fin = item.swimDesign?.fin;
    return (
        <button className="fin-button" onClick={open} disabled={disabled}>
            <svg
                aria-hidden="true"
                viewBox="0 0 36 32"
                style={{ color: '#' + (fin?.tint ?? colours.Coral).toString(16).padStart(6, '0') }}
            >
                <path
                    fill="currentColor"
                    stroke="#ffede2"
                    strokeWidth="1.6"
                    d="M32 16 Q23 4 4 2 L10 16 4 30 Q23 28 32 16Z"
                />
                <path fill="none" stroke="#301843" strokeWidth="3" d="M12 5 Q20 16 12 27 M20 8 Q26 16 20 24" />
                <circle cx="32" cy="16" r="3" fill="#fff2cb" />
            </svg>
            {fin ? 'Edit fin' : 'Add fin'}
        </button>
    );
}

export function FinEditor({ studio, edit, change, done }: EditorProps) {
    const { source, design, headingChosen } = edit;
    const { fin, heading } = design;
    const [error, report] = useState('');
    const view = studio.snapshot();
    const stale = studio.room || view.draft !== source || view.mode !== 'Create' || view.pending || view.revision;
    const busy = view.busy || studio.savingPlacement || view.draftSaving || view.status !== 'Saved';
    const unchanged = source.swimDesign ? jsonEquals(source.swimDesign, design) : !fin && !headingChosen;
    function mount(face: number) {
        const side = face % 6;
        const proposed = headingChosen || side > 1 ? heading : side === 0 ? 'Right' : 'Left';
        const appearance = fin ?? { ...stripedFin, flip: false, tint: colours.Coral };
        change({ ...edit, design: { ...design, heading: proposed, fin: { ...appearance, face } } });
    }
    function choose(heading: SwimDesign['heading']) {
        change({ ...edit, headingChosen: true, design: { ...design, heading } });
    }
    function keep() {
        if (studio.snapshot() !== view || stale || busy || unchanged) {
            return;
        }
        if (studio.update({ ...source, swimDesign: design })) {
            done();
        }
        else {
            report(studio.snapshot().notice || 'Could not save this design.');
        }
    }
    return (
        <div className="fin-editor">
            <FinMountPicker item={source} face={fin?.face} select={mount} />
            <div className="row">
                <span>Swim</span>
                <button aria-pressed={heading === 'Left'} onClick={() => choose('Left')}>
                    <ArrowLeft aria-hidden="true" />Left
                </button>
                <button aria-pressed={heading === 'Right'} onClick={() => choose('Right')}>
                    Right<ArrowRight aria-hidden="true" />
                </button>
            </div>
            {fin && <FinAppearance fin={fin} change={(fin) => change({ ...edit, design: { ...design, fin } })} />}
            {(stale || error) && <small role="alert">{stale ? 'Drawing changed. Reopen the fin editor.' : error}
            </small>}
            <div className="fin-actions">
                {fin && (
                    <button onClick={() => change({ ...edit, headingChosen: true, design: { version: 1, heading } })}>
                        Remove fin
                    </button>
                )}
                <button className="primary" disabled={!!stale || busy || unchanged} onClick={keep}>Keep</button>
            </div>
        </div>
    );
}

function FinAppearance({ fin, change }: AppearanceProps) {
    return (
        <>
            {!isStripedFin(fin) && <small>Fin unavailable. Keep the marker or remove the fin.</small>}
            <div className="row">
                <span>Fin</span>
                <button aria-pressed={!fin.flip} onClick={() => change({ ...fin, flip: false })}>Upright</button>
                <button aria-pressed={fin.flip} onClick={() => change({ ...fin, flip: true })}>Flat</button>
            </div>
            <div className="row" role="group" aria-label="Fin colour">
                {Object.entries(colours).map(([name, tint]) => (
                    <button
                        key={name}
                        aria-pressed={fin.tint === tint}
                        onClick={() => change({ ...fin, tint })}
                    >
                        <i style={{ background: '#' + tint.toString(16) }} />
                        {name}
                    </button>
                ))}
            </div>
        </>
    );
}
