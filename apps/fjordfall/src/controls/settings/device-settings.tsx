import {
    createContext,
    useContext,
    useEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import { qualities } from '../../scene/graphics-quality.ts';
import { alpinePack } from '../../scene/landscape/meadow/alpine-pack.ts';
import type { Studio } from '../../world/studio.ts';
import { defaultExplorer, type Explorer } from '../explorer/explorer.ts';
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
    advanced: { label: 'Advanced tools', failure: 'This choice lasts for this session.' },
    explorer: { label: 'Explorer', failure: 'This explorer lasts for this session.' },
    sound: { label: 'Sound', failure: 'Sound settings last for this session.' },
    touch: { label: 'Touch controls', failure: 'These controls last for this session.' },
    theme: { label: 'Theme', failure: 'This theme lasts for this session.' },
    workspace: { label: 'Layout', failure: 'This layout lasts for this session.' },
    wildlife: { label: 'Ambient wildlife', failure: 'This choice lasts for this session.' }
};

export function useAdvancedSettings() {
    const settings = useContext(DeviceContext);
    if (!settings) {
        throw new Error('Advanced tools need device preferences.');
    }
    return settings;
}

export function useWorkspaceLayout() {
    return useContext(DeviceContext)?.workspace ?? defaultWorkspace;
}

export function useAmbientWildlife() {
    return useContext(DeviceContext)?.wildlife ?? false;
}

export function useExplorer() {
    const settings = useContext(DeviceContext);
    if (!settings) {
        throw new Error('Explorer controls need device preferences.');
    }
    return {
        explorer: settings.explorer,
        busy: settings.busy,
        notice: settings.notice,
        keep: (value: Explorer) => settings.save({ key: 'explorer', value })
    };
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
        advanced: [],
        explorer: defaultExplorer,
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

export function DeviceSettings({ studio }: { readonly studio: Studio; }) {
    const settings = useContext(DeviceContext);
    const controls = useRef<HTMLFieldSetElement>(null);
    const workspace = useRef<HTMLFieldSetElement>(null);
    const scenery = useRef<HTMLFieldSetElement>(null);
    function jump(target: HTMLFieldSetElement | null) {
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'start' });
    }
    if (!settings) {
        throw new Error('Settings need device preferences.');
    }
    return (
        <div className="device-settings">
            <nav aria-label="Settings sections">
                <button onClick={() => jump(controls.current)}>Touch</button>
                <button onClick={() => jump(workspace.current)}>Layout</button>
                {alpinePack && <button onClick={() => jump(scenery.current)}>Offline</button>}
            </nav>
            <GraphicsSettings studio={studio} settings={settings} />
            <fieldset>
                <legend>Sound</legend>
                <SoundChoice />
            </fieldset>
            <fieldset>
                <legend>Accessibility</legend>
                <label>
                    Interface theme<select
                        value={settings.theme}
                        disabled={settings.busy}
                        onChange={(event) => settings.save({ key: 'theme', value: decodeTheme(event.target.value) })}
                    >
                        {themes.map((theme) => <option key={theme}>{theme}</option>)}
                    </select>
                </label>
            </fieldset>
            <TouchSettings section={controls} />
            <fieldset ref={workspace} tabIndex={-1}>
                <legend>Workspace</legend>
                <WorkspaceSettings
                    current={settings.workspace}
                    busy={settings.busy}
                    apply={(workspace) => settings.save({ key: 'workspace', value: workspace })}
                />
            </fieldset>
            {settings.notice && <small role="status">{settings.notice}</small>}
            <SceneryPack section={scenery} />
        </div>
    );
}

interface GraphicsSettingsProps {
    readonly studio: Studio;
    readonly settings: Settings;
}

function GraphicsSettings({ studio, settings }: GraphicsSettingsProps) {
    return (
        <fieldset>
            <legend>Graphics</legend>
            <label>
                Graphics quality<select
                    aria-describedby="quality-duration"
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
            <small id="quality-duration">Quality applies to this session only.</small>
            <label>
                Ambient wildlife<select
                    value={settings.wildlife ? 'On' : 'Off'}
                    disabled={settings.busy}
                    onChange={(event) => settings.save({ key: 'wildlife', value: event.target.value === 'On' })}
                >
                    <option>On</option>
                    <option>Off</option>
                </select>
            </label>
            <FullScreen />
        </fieldset>
    );
}

function SoundChoice() {
    const { sound, busy, change } = useSoundSettings();
    return (
        <label>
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

function useFullScreen() {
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
    return { control, active, busy, notice, toggle };
}

function FullScreen() {
    const { control, active, busy, notice, toggle } = useFullScreen();
    if (!document.fullscreenEnabled) {
        return <small>Full screen is unavailable in this browser.</small>;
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
function TouchSettings({ section }: { readonly section: React.RefObject<HTMLFieldSetElement | null>; }) {
    const settings = useContext(DeviceContext);
    if (!settings) {
        return null;
    }
    const { touch: layout, busy } = settings;
    const save = (touch: TouchLayout) => settings.save({ key: 'touch', value: touch });
    return (
        <fieldset ref={section} tabIndex={-1} disabled={busy}>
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
