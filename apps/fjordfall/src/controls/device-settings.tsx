import { rallar } from '@shared-web/browser/rallar.ts';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { qualities } from '../scene/graphics-quality.ts';
import type { Studio } from '../world/studio.ts';
import { readSoundSettings, type SoundBank, type SoundSettings } from './sound-bank.ts';
import {
    actionSizes,
    defaultLayout,
    readTheme,
    readTouchLayout,
    stickSizes,
    themes,
    type Theme,
    type TouchLayout
} from './touch-layout.ts';
import { defaultWorkspace, readWorkspace, type WorkspaceLayout } from './workspace-layout.ts';
import { WorkspaceSettings } from './workspace-settings.tsx';
import './device-settings.css';
import './themes.css';

type DeviceChange = { sound: SoundSettings; } | { touch: TouchLayout; } | { theme: Theme; } | {
    workspace: WorkspaceLayout;
};
async function deviceSettings(change?: DeviceChange) {
    const store = await rallar.data.open<TouchLayout | Theme | WorkspaceLayout | SoundSettings>('controls', {
        dbName: 'fjordfall-controls',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
    try {
        if (change) {
            if ('sound' in change) {
                await store.set('sound', change.sound);
                return;
            }
            if ('touch' in change) {
                await store.set('touch', change.touch);
            }
            else if ('workspace' in change) {
                await store.set('workspace', change.workspace);
            }
            else {
                await store.set('theme', change.theme);
            }
            return;
        }
        return {
            sound: readSoundSettings(await store.get('sound')),
            workspace: readWorkspace(await store.get('workspace')),
            layout: readTouchLayout(await store.get('touch')),
            theme: readTheme(await store.get('theme'))
        };
    }
    finally {
        await store.close();
    }
}

interface Settings {
    readonly sound: SoundSettings;
    readonly layout: TouchLayout;
    readonly theme: Theme;
    readonly busy: boolean;
    readonly notice: string;
    readonly workspace: WorkspaceLayout;
    readonly save: (change: DeviceChange) => void;
}
const DeviceContext = createContext<Settings | null>(null);

export function useWorkspaceLayout() {
    return useContext(DeviceContext)?.workspace ?? defaultWorkspace;
}
export function useSoundSettings() {
    const settings = useContext(DeviceContext);
    if (!settings) {
        throw new Error('Sound controls need device preferences.');
    }
    return { sound: settings.sound, busy: settings.busy, change: (sound: SoundSettings) => settings.save({ sound }) };
}
export function DevicePreferences({ children, audio }: { children: ReactNode; audio: SoundBank; }) {
    const [sound, setSound] = useState<SoundSettings>({ muted: true, cues: true });
    const [workspace, setWorkspace] = useState(defaultWorkspace);
    const [theme, setTheme] = useState<Theme>('Dark');
    const [layout, apply] = useState(defaultLayout);
    const [busy, wait] = useState(true);
    const [notice, message] = useState('');
    useEffect(() => {
        let active = true;
        void deviceSettings().then((value) => {
            if (active && value) {
                audio.configure(value.sound);
                setSound(value.sound);
                apply(value.layout);
                setTheme(value.theme);
                setWorkspace(value.workspace);
            }
        }).catch(() => {
            if (active) {
                const defaults = readSoundSettings(undefined);
                audio.configure(defaults);
                setSound(defaults);
                message('Could not load device settings. Using defaults.');
            }
        }).finally(() => {
            if (active) {
                wait(false);
            }
        });
        return () => {
            active = false;
        };
    }, [audio]);
    async function save(next: DeviceChange) {
        wait(true);
        message('');
        let saved, failure;
        if ('sound' in next) {
            audio.configure(next.sound);
            setSound(next.sound);
            if (!next.sound.muted) {
                audio.unlock();
            }
            saved = 'Sound saved on this device.';
            failure = 'Could not save. Sound settings last for this session.';
        }
        else if ('theme' in next) {
            setTheme(next.theme);
            saved = 'Theme saved on this device.';
            failure = 'Could not save. This theme lasts for this session.';
        }
        else if ('workspace' in next) {
            setWorkspace(next.workspace);
            saved = 'Layout saved on this device.';
            failure = 'Could not save. This layout lasts for this session.';
        }
        else {
            apply(next.touch);
            saved = 'Touch controls saved on this device.';
            failure = 'Could not save. These controls last for this session.';
        }
        try {
            await deviceSettings(next);
            message(saved);
        }
        catch {
            message(failure);
        }
        finally {
            wait(false);
        }
    }
    return (
        <DeviceContext.Provider value={{ sound, layout, workspace, theme, busy, notice, save }}>
            <div
                className="touch-layout"
                data-theme={theme}
                data-hand={layout.left ? 'left' : 'right'}
                data-stick={layout.stick}
                data-action={layout.action}
            >
                {children}
            </div>
        </DeviceContext.Provider>
    );
}

export function DeviceSettings({ studio, compact = false }: { studio: Studio; compact?: boolean; }) {
    return (
        <>
            <label className="quality-choice">
                Graphics quality<select
                    value={studio.graphics.choice}
                    onChange={(event) => {
                        const choice = qualities.find((value) => value === event.target.value);
                        if (choice) {
                            studio.quality(choice);
                        }
                    }}
                >
                    {qualities.map((choice) => <option key={choice}>{choice}</option>)}
                </select>
            </label>
            <SoundChoice />
            <Appearance />
            <FullScreen />
            {compact
                ? (
                    <details>
                        <summary>Touch layout</summary>
                        <TouchSettings />
                    </details>
                )
                : <TouchSettings />}
        </>
    );
}
function SoundChoice() {
    const { sound, busy, change } = useSoundSettings();
    return (
        <label className="quality-choice">
            Sound<select
                disabled={busy}
                value={sound.muted ? 'Muted' : sound.cues ? 'All sounds' : 'Game sounds only'}
                onChange={(event) => {
                    const value = event.target.value;
                    change({ muted: value === 'Muted', cues: value === 'Muted' ? sound.cues : value === 'All sounds' });
                }}
            >
                <option>All sounds</option>
                <option>Game sounds only</option>
                <option>Muted</option>
            </select>
        </label>
    );
}
function Appearance() {
    const settings = useContext(DeviceContext);
    if (!settings) {
        return null;
    }
    return (
        <>
            <label className="quality-choice">
                Interface theme<select
                    value={settings.theme}
                    disabled={settings.busy}
                    onChange={(event) => settings.save({ theme: readTheme(event.target.value) })}
                >
                    {themes.map((theme) => <option key={theme}>{theme}</option>)}
                </select>
            </label>
            <WorkspaceSettings
                current={settings.workspace}
                busy={settings.busy}
                apply={(workspace) => settings.save({ workspace })}
            />
            {settings.notice && <small role="status">{settings.notice}</small>}
        </>
    );
}
function FullScreen() {
    const control = useRef<HTMLButtonElement>(null);
    const [active, setActive] = useState(Boolean(document.fullscreenElement));
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    useEffect(() => {
        const sync = () => {
            setActive(Boolean(document.fullscreenElement));
            setNotice('');
        };
        const dialog = control.current?.closest('dialog');
        dialog?.addEventListener('close', sync);
        document.addEventListener('fullscreenchange', sync);
        return () => {
            dialog?.removeEventListener('close', sync);
            document.removeEventListener('fullscreenchange', sync);
        };
    }, []);
    if (!document.fullscreenEnabled) {
        return <small>Full screen is unavailable in this browser.</small>;
    }
    async function toggle() {
        setBusy(true);
        setNotice('');
        try {
            if (document.fullscreenElement) {
                await document.exitFullscreen();
            }
            else {
                await document.documentElement.requestFullscreen();
            }
            setActive(Boolean(document.fullscreenElement));
        }
        catch {
            setNotice(
                active
                    ? 'Could not exit full screen. Try your browser controls.'
                    : 'Could not enter full screen. You can keep playing here.'
            );
        }
        finally {
            setBusy(false);
        }
    }
    return (
        <>
            <button ref={control} disabled={busy} onClick={toggle}>
                {active ? 'Exit full screen' : 'Full screen'}
            </button>
            {notice && <small role="status">{notice}</small>}
        </>
    );
}
function TouchSettings() {
    const settings = useContext(DeviceContext);
    if (!settings) {
        return null;
    }
    const { layout, busy } = settings;
    const save = (touch: TouchLayout) => settings.save({ touch });
    return (
        <fieldset className="touch-settings" disabled={busy}>
            <legend>Touch controls</legend>
            <label>
                Left-handed play<input
                    type="checkbox"
                    checked={layout.left}
                    onChange={(event) => save({ ...layout, left: event.target.checked })}
                />
            </label>
            <small>
                {layout.left
                    ? 'Actions on the left, movement on the right.'
                    : 'Movement on the left, actions on the right.'}
            </small>
            <label>
                Stick size<select
                    value={layout.stick}
                    onChange={(event) => {
                        const stick = stickSizes.find((n) => n === Number(event.target.value));
                        if (stick) {
                            save({ ...layout, stick });
                        }
                    }}
                >
                    {stickSizes.map((size, i) => (
                        <option key={size} value={size}>{['Small', 'Standard', 'Large'][i]}</option>
                    ))}
                </select>
            </label>
            <label>
                Action size<select
                    value={layout.action}
                    onChange={(event) => {
                        const action = actionSizes.find((n) => n === Number(event.target.value));
                        if (action) {
                            save({ ...layout, action });
                        }
                    }}
                >
                    {actionSizes.map((size, i) => (
                        <option key={size} value={size}>{['Standard', 'Large', 'Extra large'][i]}</option>
                    ))}
                </select>
            </label>
            <button onClick={() => save(defaultLayout)}>Reset touch controls</button>
        </fieldset>
    );
}
