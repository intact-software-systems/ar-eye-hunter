import {
    createContext,
    useContext,
    useEffect,
    useState,
    type ReactNode
} from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';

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
            <PipPortrait />
            <span>
                <strong>Meet residents</strong>
                <small>Pip lives in Fjordfall</small>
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

export function PipPortrait() {
    return (
        <svg aria-hidden="true" viewBox="0 0 64 58" stroke="#282540" strokeWidth="2.5" strokeLinejoin="round">
            <path fill="#19bfaf" d="M19 44h10v11H11q-2-7 8-7zM36 44h10v4q10 0 8 7H36z" />
            <path fill="none" strokeWidth="5" d="M45 20q25-8 9 17l-8 4" />
            <path fill="#ffbf43" d="M18 15h26q16 20 1 32H19l-7-12L2 21l8-3 7 9z" />
            <path fill="#ff725a" d="M14 16Q15 7 27 7V3h9v4q10 0 12 9z" />
            <g className="pip-eyes">
                <g fill="#fff">
                    <ellipse cx="24" cy="29" rx="8" ry="10" />
                    <ellipse cx="40" cy="29" rx="8" ry="10" />
                </g>
                <g className="pip-pupils" fill="#282540">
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
