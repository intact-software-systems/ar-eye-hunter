import { useState } from 'react';

import {
    colourNames,
    colours,
    finishes,
    palette
} from '../../drawing/palette.ts';
import type { PixelPattern } from './pixel-pattern.ts';

const motifs = {
    Checks: '1010010110100101',
    Stripes: '1010101010101010',
    Spots: '1000000000100000',
    Zigzag: '1000010100100101',
    Solid: '1111111111111111'
};
export function patternPreset(name: keyof typeof motifs, ink: number) {
    return Array.from(motifs[name], (n) => n === '1' ? ink : 0);
}
interface EditorProps {
    readonly pattern: PixelPattern;
    readonly change: (next: PixelPattern) => void;
    readonly initial: number;
    readonly loaded: boolean;
}
function useTileEditor({ pattern, change, initial, loaded }: EditorProps) {
    const [ink, pick] = useState(loaded ? pattern.tile.find(Boolean) ?? initial : initial);
    const [preset, setPreset] = useState<keyof typeof motifs | 'Custom'>(loaded ? 'Custom' : 'Checks');
    const [editing, open] = useState(false);
    const [keep, erase] = useState(false);
    const colour = (ink - 1) % colours.length;
    const surface = Math.floor((ink - 1) / colours.length);
    function choose(next: number) {
        pick(next);
        erase(false);
        if (preset !== 'Custom' && !editing) {
            change({ ...pattern, tile: patternPreset(preset, next) });
        }
    }
    return { colour, choose, surface, pattern, change, editing, open, preset, setPreset, erase, ink, keep };
}

export function TileEditor(props: EditorProps) {
    const model = useTileEditor(props);
    const { colour, choose, surface, pattern, change, editing, open } = model;
    return (
        <>
            <PresetTools {...model} />

            <label>
                Tile colour<select
                    value={colour}
                    onChange={(e) => choose(surface * colours.length + Number(e.target.value) + 1)}
                >
                    {colourNames.map((name, i) => <option key={name} value={i}>{name}</option>)}
                </select>
            </label>
            <label>
                Tile surface<select
                    value={finishes[surface]}
                    onChange={(e) => choose(e.target.selectedIndex * colours.length + colour + 1)}
                >
                    {finishes.map((name) => <option key={name}>{name}</option>)}
                </select>
            </label>
            <label className="preset-setting">
                Pattern scale<select
                    value={pattern.scale}
                    onChange={(e) => change({ ...pattern, scale: Number(e.target.value) })}
                >
                    {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}×</option>)}
                </select>
            </label>
            <div className="row">
                <button
                    aria-label="Rotate pattern"
                    onClick={() => change({ ...pattern, turns: (pattern.turns + 1) % 4 })}
                >
                    Rotate · {pattern.turns * 90}°
                </button>
                <button aria-expanded={editing} onClick={() => open(!editing)}>
                    {editing ? 'Hide tile' : 'Edit tile'}
                </button>
            </div>
            <PatternGrid {...model} />
        </>
    );
}
function PresetTools({ preset, setPreset, open, erase, change, pattern, ink }: ReturnType<typeof useTileEditor>) {
    return (
        <>
            <label className="preset-setting">
                Pattern preset<select
                    value={preset}
                    onChange={(event) => {
                        const name = event.target.value as keyof typeof motifs;
                        setPreset(name);
                        open(false);
                        erase(false);
                        change({ ...pattern, tile: patternPreset(name, ink) });
                    }}
                >
                    {preset === 'Custom' && <option disabled>Custom</option>}
                    {Object.keys(motifs).map((name) => <option key={name}>{name}</option>)}
                </select>
            </label>
            <label className="preset-setting">
                Change material<select
                    value={pattern.channel}
                    onChange={(e) => change({ ...pattern, channel: e.target.value as PixelPattern['channel'] })}
                >
                    <option value="Both">Colour and surface</option>
                    <option>Colour</option>
                    <option>Surface</option>
                </select>
            </label>
        </>
    );
}

function PatternGrid({ editing, keep, erase, pattern, ink, setPreset, change }: ReturnType<typeof useTileEditor>) {
    return (
        <>
            {editing && (
                <>
                    <small>Pick a colour and surface, then tap a square. A dash keeps the original paint.</small>
                    <button aria-pressed={keep} onClick={() => erase(!keep)}>Keep original paint</button>
                    <div className="tile-grid">
                        {pattern.tile.map((n, i) => (
                            <button
                                key={i}
                                aria-label={'Tile ' + (i % 4 + 1) + ', ' + (Math.floor(i / 4) + 1)}
                                title={n
                                    ? colourNames[(n - 1) % colours.length] + ' · ' + palette[n - 1].material
                                    : 'Keep original paint'}
                                style={{ background: n ? palette[n - 1].colour : undefined }}
                                onClick={() => {
                                    const tile = pattern.tile.slice();
                                    tile[i] = keep ? 0 : ink;
                                    setPreset('Custom');
                                    change({ ...pattern, tile });
                                }}
                            >
                                {n ? <span>{palette[n - 1].material[0]}</span> : '–'}
                            </button>
                        ))}
                    </div>
                </>
            )}
        </>
    );
}
