import { useRef, useState } from 'react';
import {
    assignPin,
    defaultWorkspace,
    presetNames,
    presets,
    workspaceTools,
    type WorkspaceLayout
} from './workspace-layout.ts';
import './workspace-layout.css';

interface Props {
    readonly current: WorkspaceLayout;
    readonly busy: boolean;
    readonly apply: (layout: WorkspaceLayout) => void;
}
const modes = ['Draw', 'Create', 'Build'] as const;
export function WorkspaceSettings({ current, busy, apply }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [draft, edit] = useState(current);
    const preset = presets[draft.preset];
    const custom = modes.some((mode) => draft.pins[mode].some((tool, index) => tool !== preset[mode][index]));
    function pin(mode: keyof typeof workspaceTools, slot: number, name: string) {
        const choice = workspaceTools[mode].find((tool) => tool === name);
        if (choice) {
            const slots = assignPin<string>(draft.pins[mode], slot, choice);
            edit({ ...draft, pins: { ...draft.pins, [mode]: slots } });
        }
    }
    return (
        <>
            <button
                disabled={busy}
                onClick={() => {
                    edit(current);
                    dialog.current?.showModal();
                }}
            >
                Workspace layout
            </button>
            <dialog
                onClose={(event) => event.stopPropagation()}
                className="workspace-settings"
                aria-label="Workspace layout"
                ref={dialog}
            >
                <h2>Workspace layout</h2>
                <div className="layout-options">
                    <button aria-pressed={!draft.advanced} onClick={() => edit({ ...draft, advanced: false })}>
                        Simple
                    </button>
                    <button aria-pressed={draft.advanced} onClick={() => edit({ ...draft, advanced: true })}>
                        Advanced
                    </button>
                </div>
                {draft.advanced
                    ? (
                        <>
                            <label>
                                Workspace preset<select
                                    value={custom ? 'Custom' : draft.preset}
                                    onChange={(event) => {
                                        const preset = presetNames.find((name) => name === event.target.value);
                                        if (preset) {
                                            edit({ ...draft, preset, pins: presets[preset] });
                                        }
                                    }}
                                >
                                    {custom && <option disabled>Custom</option>}
                                    {presetNames.map((name) => <option key={name}>{name}</option>)}
                                </select>
                            </label>
                            <p>Tap a pinned tool or press 1, 2 or 3. Choosing a preset replaces all three rows.</p>
                            {modes.map((mode) => (
                                <fieldset key={mode}>
                                    <legend>{mode}</legend>
                                    <div className="layout-options">
                                        {draft.pins[mode].map((tool, i) => (
                                            <label key={i}>
                                                {i + 1}
                                                <select
                                                    aria-label={mode + ' shortcut ' + (i + 1)}
                                                    value={tool}
                                                    onChange={(event) => pin(mode, i, event.target.value)}
                                                >
                                                    {workspaceTools[mode].map((name) => (
                                                        <option key={name}>{name}</option>
                                                    ))}
                                                </select>
                                            </label>
                                        ))}
                                    </div>
                                </fieldset>
                            ))}
                            <small>Pick an already pinned tool to swap places.</small>
                        </>
                    )
                    : <p>Keep the usual controls. Your pins stay saved until you reset the layout.</p>}
                <button onClick={() => edit(defaultWorkspace)}>Reset layout</button>
                <div className="layout-options layout-confirm">
                    <button onClick={() => dialog.current?.close()}>Cancel layout</button>
                    <button
                        className="primary"
                        onClick={() => {
                            apply(draft);
                            dialog.current?.close();
                        }}
                    >
                        Apply layout
                    </button>
                </div>
            </dialog>
        </>
    );
}
