import { rallar } from '@shared-web/browser/rallar.ts';
import { useEffect, useState } from 'react';
import { explorerGestures } from '../../play/explorer-gesture.ts';
import { answers, isExplorer, type Explorer } from './explorer.ts';

interface Look {
    readonly name: string;
    readonly design: Explorer;
}
async function wardrobe(looks?: readonly Look[]) {
    const store = await rallar.data.open<readonly Look[]>('looks', {
        dbName: 'fjordfall-wardrobe',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
    try {
        if (looks) {
            await store.set('saved', looks);
            return looks;
        }
        const saved = await store.get('saved');
        if (saved === undefined || saved === null) {
            return [];
        }
        if (
            !Array.isArray(saved) || saved.length > 8 ||
            !saved.every((item) =>
                item && typeof item.name === 'string' && item.name.length <= 24 && isExplorer(item.design)
            )
        ) {
            throw new Error('Invalid wardrobe');
        }
        return saved;
    }
    finally {
        await store.close();
    }
}
interface Props {
    readonly design: Explorer;
    readonly change: (value: Explorer) => void;
    readonly close: () => void;
}

function useSavedLooks(design: Explorer) {
    const [savedLooks, show] = useState<readonly Look[]>();
    const [busy, wait] = useState(false);
    const [notice, report] = useState('');
    const [selected, select] = useState<Look>();
    const [name, rename] = useState('');
    useEffect(() => {
        let live = true;
        void wardrobe().then((saved) => {
            if (live) {
                show(saved);
            }
        }).catch(() => {
            if (live) {
                report('Could not open your wardrobe.');
            }
        });
        return () => {
            live = false;
        };
    }, []);
    const looks = savedLooks ?? [];
    const label = name.trim();
    const canAdd = savedLooks !== undefined && looks.length < 8;
    const taken = !label || looks.some((look) => look.name === label);
    async function write(next: readonly Look[], current?: Look) {
        wait(true);
        try {
            await wardrobe(next);
            show(next);
            select(current);
            rename(current?.name ?? '');
            report('Wardrobe saved on this device.');
        }
        catch {
            report('Could not save. Try again.');
        }
        finally {
            wait(false);
        }
    }
    function save(kind: 'Add' | 'Replace' | 'Rename') {
        const look = {
            name: kind === 'Replace' && selected ? selected.name : label,
            design: kind === 'Rename' && selected ? selected.design : design
        };
        void write(kind === 'Add' ? [...looks, look] : looks.map((old) => old === selected ? look : old), look);
    }
    return { looks, busy, notice, selected, select, name, rename, taken, canAdd, write, save };
}

export function Wardrobe({ design, change, close }: Props) {
    const { looks, busy, notice, selected, select, name, rename, taken, canAdd, write, save } = useSavedLooks(design);
    return (
        <>
            <div className="explorer-looks">
                <button onClick={close}>Back to looks</button>
            </div>
            <div className="explorer-choices wardrobe">
                <Greeting design={design} change={change} />
                <input
                    aria-label="Look name"
                    disabled={busy}
                    value={name}
                    maxLength={24}
                    placeholder="Look name"
                    onChange={(e) => rename(e.target.value)}
                />
                <button disabled={busy || taken || !canAdd} onClick={() => save('Add')}>Save look</button>
                <small className="full" role="status">
                    {notice || 'Device only. Visitors see a standard explorer.'}
                </small>
                {looks.map((look) => (
                    <button
                        key={look.name}
                        disabled={busy}
                        aria-pressed={selected === look}
                        onClick={() => {
                            select(look);
                            rename(look.name);
                            change(look.design);
                        }}
                    >
                        {look.name}
                    </button>
                ))}
                {selected && (
                    <>
                        <button disabled={busy || taken} onClick={() => save('Rename')}>Rename</button>
                        <button disabled={busy} onClick={() => save('Replace')}>Replace</button>
                        <button disabled={busy} onClick={() => void write(looks.filter((look) => look !== selected))}>
                            Delete look
                        </button>
                    </>
                )}
            </div>
        </>
    );
}

function Greeting({ design, change }: Pick<Props, 'design' | 'change'>) {
    const { move = 'Wave', answer = 'Look' } = design.greeting ?? {};
    return (
        <>
            <label>
                My greeting<select
                    value={move}
                    onChange={(e) =>
                        change({ ...design, greeting: { move: explorerGestures[e.target.selectedIndex], answer } })}
                >
                    {explorerGestures.map((m) => <option key={m}>{m}</option>)}
                </select>
            </label>
            <label>
                Friend answers<select
                    value={answer}
                    onChange={(e) => change({ ...design, greeting: { move, answer: answers[e.target.selectedIndex] } })}
                >
                    {answers.map((m) => <option key={m}>{m}</option>)}
                </select>
            </label>
        </>
    );
}
