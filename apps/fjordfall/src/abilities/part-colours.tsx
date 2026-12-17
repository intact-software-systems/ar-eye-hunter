export const partColours = { Coral: 0xff514a, Berry: 0xff3399, Aqua: 0x41e3d1 };

interface PartColoursProps {
    readonly label: string;
    readonly current: number;
    readonly choose: (tint: number) => void;
}

export function PartColours({ label, current, choose }: PartColoursProps) {
    return (
        <div className="row part-colours" role="group" aria-label={label}>
            {Object.entries(partColours).map(([name, tint]) => (
                <button
                    key={name}
                    aria-pressed={current === tint}
                    onClick={() => choose(tint)}
                >
                    <i style={{ background: '#' + tint.toString(16) }} />
                    {name}
                    {current === tint && <span className="choice-check" aria-hidden="true">✓</span>}
                </button>
            ))}
        </div>
    );
}
