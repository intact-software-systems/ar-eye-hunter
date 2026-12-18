import { RotateCcw, RotateCw } from 'lucide-react';
import { useState } from 'react';

import { useExplorer } from '../settings/device-settings.tsx';
import { ExplorerPreview } from './explorer-preview.tsx';
import { explorerLooks, explorerOptions, type Explorer } from './explorer.ts';
import './explorer-editor.css';

export function ExplorerEditor({ close }: { readonly close: () => void; }) {
    const { explorer, busy, notice, keep } = useExplorer();
    const [draft, change] = useState<Explorer>();
    const [submitted, setSubmitted] = useState(false);
    const [yaw, turn] = useState(-.35);
    const [walking, walk] = useState(false);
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
                </div>
            </div>
            <ExplorerChoices design={design} change={change} />
            <small role="status">{status}</small>
            <div className="explorer-actions">
                <button onClick={close}>{draft ? 'Cancel' : 'Done'}</button>
                <button
                    className="primary"
                    disabled={busy || !draft}
                    onClick={() => {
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
    readonly design: Explorer;
    readonly change: (value: Explorer) => void;
}
function ExplorerChoices({ design, change }: Choices) {
    return (
        <>
            <div className="explorer-looks">
                {Object.entries(explorerLooks).map(([name, look]) => (
                    <button
                        key={name}
                        aria-pressed={Object.entries(look).every(([field, value]) =>
                            design[field as keyof Explorer] === value
                        )}
                        onClick={() => change(look)}
                    >
                        {name}
                    </button>
                ))}
            </div>
            <div className="explorer-choices">
                {Object.entries(explorerOptions).map(([key, options]) => (
                    <label key={key}>
                        {key[0].toUpperCase() + key.slice(1)}
                        <select
                            value={design[key as keyof Explorer]}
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
