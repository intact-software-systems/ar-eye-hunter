import {
    createContext,
    useContext,
    type ReactNode
} from 'react';

import type { ToolTask } from '../persistence/device-preferences.ts';
import { useAdvancedSettings } from './device-settings.tsx';

export const TrayVisible = createContext(true);

interface AdvancedToolsProps {
    readonly task: ToolTask;
    readonly children: ReactNode;
}

export function AdvancedTools({ task, children }: AdvancedToolsProps) {
    const visible = useContext(TrayVisible);
    const { advanced, busy, notice, save } = useAdvancedSettings();
    const remembered = advanced.includes(task);
    function remember() {
        const value = remembered ? advanced.filter((other) => other !== task) : [...advanced, task];
        save({ key: 'advanced', value });
    }
    if (!visible) {
        return null;
    }
    return (
        <details className="advanced-tools" open={remembered || undefined}>
            <summary>Advanced</summary>
            {children}
            <label>
                <input type="checkbox" disabled={busy} checked={remembered} onChange={remember} />
                Remember Advanced
            </label>
            {notice.startsWith('Could not save') && <small role="alert">{notice}</small>}
        </details>
    );
}
