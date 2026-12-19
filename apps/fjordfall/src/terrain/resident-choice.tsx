import {
    createContext,
    useContext,
    useEffect,
    useState,
    type ReactNode
} from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { ResidentName } from './residents.ts';

import './resident-choice.css';

interface ResidentChoice {
    readonly meet: boolean;
    readonly eligible: boolean;
    readonly visible: boolean;
    readonly busy: boolean;
    readonly temporary: boolean;
    readonly setDefault: (meet: boolean) => void;
    readonly setWorld: (id: string, visible: boolean) => void;
}

interface ResidentPreferencesProps {
    readonly playingWorld: string | undefined;
    readonly children: ReactNode;
}

const Choice = createContext<ResidentChoice | undefined>(undefined);

export function useResidentChoice() {
    const choice = useContext(Choice);
    if (!choice) {
        throw Error('Missing resident preferences');
    }
    return choice;
}

export function ResidentPreferences({ playingWorld, children }: ResidentPreferencesProps) {
    const [preferences, setPreferences] = useState(new Map<string, boolean>());
    const [busy, setBusy] = useState(true);
    const [temporary, setTemporary] = useState(false);
    useEffect(() => {
        let current = true;
        void readResidentPreferences().then((saved) => {
            if (current) {
                setPreferences(saved);
            }
        }).catch(() => {
            if (current) {
                setTemporary(true);
            }
        }).finally(() => {
            if (current) {
                setBusy(false);
            }
        });
        return () => {
            current = false;
        };
    }, []);

    async function change(key: string, value: boolean) {
        setPreferences((previous) => new Map(previous).set(key, value));
        if (temporary) {
            return;
        }
        setBusy(true);
        try {
            await writeResidentPreference(key, value);
        }
        catch {
            setTemporary(true);
        }
        finally {
            setBusy(false);
        }
    }

    const enabled = playingWorld ? preferences.get('world:' + playingWorld) : undefined;
    const choice: ResidentChoice = {
        meet: preferences.get('default') ?? true,
        eligible: enabled !== undefined,
        visible: enabled === true,
        busy,
        temporary,
        setDefault: (meet) => change('default', meet),
        setWorld: (id, visible) => change('world:' + id, visible)
    };
    return <Choice.Provider value={choice}>{children}</Choice.Provider>;
}

export function MeetResidents() {
    const { meet, busy, temporary, setDefault } = useResidentChoice();
    return (
        <label className="meet-residents">
            <ResidentPortrait name="Pip" />
            <span>
                <strong>Meet residents</strong>
                <small>One per world except Blank</small>
                {temporary && <small role="status">Choice for this session only</small>}
            </span>
            <input
                type="checkbox"
                aria-label="Meet residents"
                disabled={busy}
                checked={meet}
                onChange={(event) => setDefault(event.target.checked)}
            />
        </label>
    );
}

function silhouette(name: ResidentName) {
    switch (name) {
        case 'Skim':
            return (
                <>
                    <path fill="#5ad5d6" d="M3 13L22 19Q32 8 42 19L61 13 50 37 32 49 14 37Z" />
                    <path fill="#ff9361" d="M4 14L18 19 14 31ZM60 14L46 19 50 31Z" />
                </>
            );
        case 'Tumble':
            return (
                <>
                    <path fill="#ffbd58" d="M16 24Q3 9 20 4L26 22M48 24Q61 9 44 4L38 22" />
                    <path fill="#98a9c9" d="M5 20L19 21 24 15H40L45 21 59 20 50 32 42 49H22L14 32Z" />
                </>
            );
        case 'Glim':
            return (
                <>
                    <circle cx="32" cy="12" r="9" fill="none" strokeWidth="4" />
                    <rect x="13" y="15" width="38" height="36" rx="10" fill="#ffcb53" />
                    <path fill="#ccf8ff" d="M10 22Q6 12 18 12Q25 2 34 10Q48 6 49 15Q60 17 52 23L38 19 25 22Z" />
                </>
            );
        case 'Bramble':
            return (
                <>
                    <path fill="none" d="M14 29Q6 14 21 11M50 29Q58 14 43 11" />
                    <circle cx="31" cy="12" r="9" fill="#ff624d" />
                    <path fill="#7dda75" d="M8 34Q10 13 32 19Q54 13 56 34L49 46H15Z" />
                    <circle cx="15" cy="46" r="8" fill="#7794a4" />
                    <circle cx="49" cy="46" r="8" fill="#7794a4" />
                </>
            );
        case 'Kite':
            return (
                <>
                    <path fill="#64dbf7" d="M21 24L2 8Q3 33 21 37M43 24L62 8Q61 33 43 37" />
                    <rect x="14" y="15" width="36" height="33" rx="5" fill="#ff9068" />
                    <path fill="#fff2d9" d="M15 15H49L32 26Z" />
                    <path d="M18 48V52H24V48M40 48V52H46V48" />
                </>
            );
        case 'Pip':
            return (
                <>
                    <path fill="#19bfaf" d="M19 44h10v11H11q-2-7 8-7zM36 44h10v4q10 0 8 7H36z" />
                    <path fill="none" strokeWidth="5" d="M45 20q25-8 9 17l-8 4" />
                    <path fill="#ffbf43" d="M18 15h26q16 20 1 32H19l-7-12L2 21l8-3 7 9z" />
                    <path fill="#ff725a" d="M14 16Q15 7 27 7V3h9v4q10 0 12 9z" />
                </>
            );
    }
}

export function ResidentPortrait({ name }: { readonly name: ResidentName; }) {
    return (
        <svg aria-hidden="true" viewBox="0 0 64 58" stroke="#282540" strokeWidth="2.5" strokeLinejoin="round">
            {silhouette(name)}
            <g className="resident-eyes">
                <g fill="#fff">
                    <ellipse cx="24" cy="29" rx="8" ry="10" />
                    <ellipse cx="40" cy="29" rx="8" ry="10" />
                </g>
                <g className="resident-pupils" fill="#282540">
                    <circle cx="25" cy="30" r="3" />
                    <circle cx="41" cy="30" r="3" />
                </g>
            </g>
            <path fill="none" d="M28 40q4 5 8 0" />
        </svg>
    );
}

function openResidentPreferences() {
    return rallar.data.open<boolean>('residents', {
        dbName: 'fjordfall-residents',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'eager',
        sync: false
    });
}

async function readResidentPreferences() {
    const store = await openResidentPreferences();
    try {
        const entries = await store.getEntries();
        return new Map(entries.filter(([, value]) => typeof value === 'boolean'));
    }
    finally {
        await store.close();
    }
}

async function writeResidentPreference(key: string, value: boolean) {
    const store = await openResidentPreferences();
    try {
        await store.set(key, value);
    }
    finally {
        await store.close();
    }
}
