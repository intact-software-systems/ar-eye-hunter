import { RotateCcw, RotateCw } from 'lucide-react';
import { useState } from 'react';

import { coats, skins } from '../../scene/explorer/explorer-palette.ts';
import type { Studio } from '../../world/studio.ts';
import { useExplorer } from '../settings/device-settings.tsx';
import { ExplorerPreview } from './explorer-preview.tsx';
import { explorerLooks, explorerOptions, type Explorer } from './explorer.ts';
import { Wardrobe } from './wardrobe.tsx';
import { Wear } from './wear.tsx';
import './explorer-editor.css';

export function ExplorerEditor({ studio, close }: { readonly studio: Studio; readonly close: () => void; }) {
    const { explorer, busy, notice, keep } = useExplorer();
    const [draft, change] = useState<Explorer>();
    const [submitted, setSubmitted] = useState(false);
    const [previous, remember] = useState<Explorer>();
    const [yaw, turn] = useState(-.35);
    const [walking, walk] = useState(false);
    const [wardrobe, open] = useState(false);
    const [wearing, wear] = useState(false);
    const design = draft ?? explorer;
    const status = draft
        ? 'Unsaved changes.'
        : submitted
        ? notice || 'Saving explorer…'
        : 'Tap Camera in play to see yourself.';
    return (
        <div className="explorer-editor">
            <div className="explorer-stage">
                <ExplorerPreview design={design} yaw={yaw} walking={walking} />
                <div>
                    <button aria-label="Turn left" onClick={() => turn(yaw - Math.PI / 4)}>
                        <RotateCcw />
                    </button>
                    <button aria-pressed={walking} onClick={() => walk(!walking)}>Walk</button>
                    <button aria-label="Turn right" onClick={() => turn(yaw + Math.PI / 4)}>
                        <RotateCw />
                    </button>
                    <button
                        className="wear-toggle"
                        onClick={() => {
                            open(false);
                            wear(!wearing);
                        }}
                    >
                        {wearing ? 'Looks' : 'Wear'}
                    </button>
                </div>
            </div>
            {wardrobe ? <Wardrobe design={design} change={change} close={() => open(false)} /> : wearing
                ? <Wear studio={studio} design={design} change={change} turn={turn} />
                : <ExplorerChoices wardrobe={() => open(true)} design={design} change={change} />}
            <small role="status">{status}</small>
            <div className="explorer-actions">
                {previous && !draft && (
                    <button
                        disabled={busy}
                        onClick={() => {
                            keep(previous);
                            remember(undefined);
                        }}
                    >
                        Undo outfit
                    </button>
                )}
                <button onClick={close}>{draft ? 'Cancel' : 'Done'}</button>
                <button
                    className="primary"
                    disabled={busy || !draft}
                    onClick={() => {
                        remember(explorer);
                        keep(design);
                        setSubmitted(true);
                        change(undefined);
                    }}
                >
                    Keep explorer
                </button>
            </div>
        </div>
    );
}

interface Choices {
    readonly wardrobe: () => void;
    readonly design: Explorer;
    readonly change: (value: Explorer) => void;
}
function ExplorerChoices({ design, change, wardrobe }: Choices) {
    return (
        <>
            <div className="explorer-looks">
                <button onClick={wardrobe}>Wardrobe</button>
                {Object.entries(explorerLooks).map(([name, look]) => (
                    <button
                        key={name}
                        aria-pressed={Object.entries(look).every(([field, value]) =>
                            design[field as keyof typeof explorerOptions] === value
                        )}
                        onClick={() => change({ ...design, ...look })}
                    >
                        {name}
                    </button>
                ))}
            </div>
            <div className="explorer-choices">
                {Object.entries(explorerOptions).map(([key, options]) => (
                    <label key={key}>
                        <span>
                            {key[0].toUpperCase() + key.slice(1)}
                            {(key === 'coat' || key === 'skin') && (
                                <span
                                    role="img"
                                    aria-label={design[key] + ' ' + key}
                                    style={{
                                        backgroundColor: '#' +
                                            (key === 'coat' ? coats[design.coat] : skins[design.skin]).toString(16)
                                    }}
                                />
                            )}
                        </span>
                        <select
                            aria-label={key[0].toUpperCase() + key.slice(1)}
                            value={design[key as keyof typeof explorerOptions]}
                            onChange={(event) => change({ ...design, [key]: event.target.value })}
                        >
                            {options.map((option) => <option key={option}>{option}</option>)}
                        </select>
                    </label>
                ))}
            </div>
        </>
    );
}
