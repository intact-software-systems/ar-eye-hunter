import {
    createContext,
    useContext,
    useEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import { qualities } from '../../scene/graphics-quality.ts';
import type { Studio } from '../../world/studio.ts';
import {
    actionSizes,
    decodeTheme,
    defaultLayout,
    stickSizes,
    themes,
    type TouchLayout
} from '../input/touch-layout.ts';
import {
    readDevicePreferences,
    writeDevicePreference,
    type DeviceChange,
    type DeviceChoices
} from '../persistence/device-preferences.ts';
import {
    decodeSoundSettings,
    type SoundBank,
    type SoundSettings
} from '../sound-bank.ts';
import { SceneryPack } from './scenery-pack.tsx';
import { defaultWorkspace } from './workspace-layout.ts';
import { WorkspaceSettings } from './workspace-settings.tsx';
import './device-settings.css';
import '../themes.css';

interface Settings extends DeviceChoices {
    readonly busy: boolean;
    readonly notice: string;
    readonly save: (change: DeviceChange) => void;
}

interface DevicePreferencesProps {
    readonly children: ReactNode;
    readonly audio: SoundBank;
}

const DeviceContext = createContext<Settings | null>(null);
const notices = {
    sound: { label: 'Sound', failure: 'Sound settings last for this session.' },
    touch: { label: 'Touch controls', failure: 'These controls last for this session.' },
    theme: { label: 'Theme', failure: 'This theme lasts for this session.' },
    workspace: { label: 'Layout', failure: 'This layout lasts for this session.' },
    wildlife: { label: 'Ambient wildlife', failure: 'This choice lasts for this session.' }
};

export function useWorkspaceLayout() {
    return useContext(DeviceContext)?.workspace ?? defaultWorkspace;
}

export function useAmbientWildlife() {
    return useContext(DeviceContext)?.wildlife ?? false;
}

export function useSoundSettings() {
    const settings = useContext(DeviceContext);
    if (!settings) {
        throw new Error('Sound controls need device preferences.');
    }
    return {
        sound: settings.sound,
        busy: settings.busy,
        change: (value: SoundSettings) => settings.save({ key: 'sound', value })
    };
}

function useStoredChoices(audio: SoundBank) {
    // Keep audio and ambient movement quiet until the saved choices arrive.
    const [choices, apply] = useState<DeviceChoices>({
        sound: { muted: true, cues: true },
        touch: defaultLayout,
        workspace: defaultWorkspace,
        theme: 'Dark',
        wildlife: false
    });
    const [busy, wait] = useState(true);
    const [notice, message] = useState('');
    useEffect(() => {
        let active = true;
        void readDevicePreferences().then((value) => {
            if (active) {
                audio.configure(value.sound);
                apply(value);
            }
        }).catch(() => {
            if (active) {
                const sound = decodeSoundSettings(undefined);
                audio.configure(sound);
                apply((current) => ({ ...current, sound, wildlife: true }));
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
    return { choices, apply, busy, wait, notice, message };
}

function useDevicePreferences(audio: SoundBank): Settings {
    const { choices, apply, busy, wait, notice, message } = useStoredChoices(audio);
    async function save(change: DeviceChange) {
        wait(true);
        message('');
        apply((current) => ({ ...current, [change.key]: change.value }));
        if (change.key === 'sound') {
            audio.configure(change.value);
            if (!change.value.muted) {
                audio.unlock();
            }
        }
        try {
            await writeDevicePreference(change);
            message(`${notices[change.key].label} saved on this device.`);
        }
        catch {
            message(`Could not save. ${notices[change.key].failure}`);
        }
        finally {
            wait(false);
        }
    }
    return { ...choices, busy, notice, save };
}

export function DevicePreferences({ children, audio }: DevicePreferencesProps) {
    const settings = useDevicePreferences(audio);
    const { theme, touch: layout } = settings;
    return (
        <DeviceContext.Provider value={settings}>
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
            <SceneryPack />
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
                Ambient wildlife<select
                    value={settings.wildlife ? 'On' : 'Off'}
                    disabled={settings.busy}
                    onChange={(event) => settings.save({ key: 'wildlife', value: event.target.value === 'On' })}
                >
                    <option>On</option>
                    <option>Off</option>
                </select>
            </label>
            <label className="quality-choice">
                Interface theme<select
                    value={settings.theme}
                    disabled={settings.busy}
                    onChange={(event) => settings.save({ key: 'theme', value: decodeTheme(event.target.value) })}
                >
                    {themes.map((theme) => <option key={theme}>{theme}</option>)}
                </select>
            </label>
            <WorkspaceSettings
                current={settings.workspace}
                busy={settings.busy}
                apply={(workspace) => settings.save({ key: 'workspace', value: workspace })}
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
    const { touch: layout, busy } = settings;
    const save = (touch: TouchLayout) => settings.save({ key: 'touch', value: touch });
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
