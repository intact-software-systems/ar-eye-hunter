import { useEffect, useState } from 'react';

import { actionIcons, readActionLabel, type ActionLabel } from '../../play/action-label.ts';
import { savedActionLabel } from '../../world/build/saved-action-label.ts';

export function useActionLabel(key: string) {
    const [label, setLabel] = useState<ActionLabel>();
    const [error, report] = useState('');
    const [loading, load] = useState(!!key);
    useEffect(() => {
        if (!key) {
            return;
        }
        let active = true;
        savedActionLabel(key).then((value) => {
            if (active) {
                setLabel(value);
            }
        }).catch(() => {
            if (active) {
                report('Cannot load personal labels on this device. The original action still works.');
            }
        }).finally(() => {
            if (active) {
                load(false);
            }
        });
        return () => {
            active = false;
        };
    }, [key]);
    return { label, loading, setLabel, error };
}
export function ActionLabelEditor({ original, storageKey, label, done, back }: {
    original: string;
    storageKey: string;
    label?: ActionLabel;
    done: (value?: ActionLabel) => void;
    back: () => void;
}) {
    const [name, rename] = useState(label?.name ?? '');
    const [icon, choose] = useState<string>(label?.icon ?? actionIcons[0]);
    const [error, report] = useState('');
    const [saving, busy] = useState(false);
    async function save(reset: boolean) {
        const change = reset ? null : readActionLabel({ icon, name });
        if (change === undefined) {
            report('Use 1 to 24 characters.');
            return;
        }
        busy(true);
        try {
            done(await savedActionLabel(storageKey, change));
        }
        catch {
            report('Could not save on this device. Try again.');
            busy(false);
        }
    }
    return (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                if (!saving) {
                    void save(false);
                }
            }}
        >
            <strong>{original}</strong>
            <span>Personal label on this device</span>
            <label>
                Action name<input
                    autoFocus
                    maxLength={24}
                    value={name}
                    onChange={(event) => {
                        rename(event.target.value);
                        report('');
                    }}
                />
            </label>
            <label>
                Action icon<select value={icon} onChange={(event) => choose(event.target.value)}>
                    {actionIcons.map((symbol) => <option key={symbol}>{symbol}</option>)}
                </select>
            </label>
            {error && <span role="alert">{error}</span>}
            <button className="primary" disabled={saving}>Save label</button>
            {label && <button type="button" disabled={saving} onClick={() => void save(true)}>Use original</button>}
            <button type="button" data-creation-back="step" disabled={saving} onClick={back}>Back</button>
        </form>
    );
}
