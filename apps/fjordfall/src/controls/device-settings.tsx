import { rallar } from '@shared-web/browser/rallar.ts';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { qualities } from '../scene/graphics-quality.ts';
import type { Studio } from '../world/studio.ts';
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
import './device-settings.css';
import './themes.css';

async function deviceSettings(change?: TouchLayout | Theme) {
    const store = await rallar.data.open<TouchLayout | Theme>('controls', {
        dbName: 'fjordfall-controls',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
    try {
        if (change) {
            await store.set(typeof change === 'string' ? 'theme' : 'touch', change);
            return;
        }
        return { layout: readTouchLayout(await store.get('touch')), theme: readTheme(await store.get('theme')) };
    }
    finally {
        await store.close();
    }
}

interface Settings {
    readonly layout: TouchLayout;
    readonly theme: Theme;
    readonly busy: boolean;
    readonly notice: string;
    readonly save: (change: TouchLayout | Theme) => void;
}
const DeviceContext = createContext<Settings | null>(null);

export function DevicePreferences({ children }: { children: ReactNode; }) {
    const [theme, setTheme] = useState<Theme>('Dark');
    const [layout, apply] = useState(defaultLayout);
    const [busy, wait] = useState(true);
    const [notice, message] = useState('');
    useEffect(() => {
        let active = true;
        void deviceSettings().then((value) => {
            if (active && value) {
                apply(value.layout);
                setTheme(value.theme);
            }
        }).catch(() => {
            if (active) {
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
    }, []);
    async function save(next: TouchLayout | Theme) {
        wait(true);
        message('');
        const appearance = typeof next === 'string';
        if (appearance) {
            setTheme(next);
        }
        else {
            apply(next);
        }
        try {
            await deviceSettings(next);
            message(appearance ? 'Theme saved on this device.' : 'Touch controls saved on this device.');
        }
        catch {
            message(
                appearance
                    ? 'Could not save. This theme lasts for this session.'
                    : 'Could not save. These controls last for this session.'
            );
        }
        finally {
            wait(false);
        }
    }
    return (
        <DeviceContext.Provider value={{ layout, theme, busy, notice, save }}>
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
                    onChange={(event) => settings.save(readTheme(event.target.value))}
                >
                    {themes.map((theme) => <option key={theme}>{theme}</option>)}
                </select>
            </label>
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
    const { layout, busy, save } = settings;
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
