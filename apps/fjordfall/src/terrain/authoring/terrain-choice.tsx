interface TerrainChoiceProps<T extends string | number> {
    readonly label: string;
    readonly choices: readonly T[];
    readonly value: T;
    readonly change: (choice: T) => void;
    readonly unit?: string;
}

export function TerrainChoice<T extends string | number>(
    { label, choices, value, change, unit }: TerrainChoiceProps<T>
) {
    return (
        <label>
            {label}
            <select
                value={value}
                onChange={(event) => {
                    const selected = choices.find((choice) => String(choice) === event.currentTarget.value);
                    if (selected !== undefined) {
                        change(selected);
                    }
                }}
            >
                {choices.map((choice) => <option key={choice} value={choice}>{choice}{unit}</option>)}
            </select>
        </label>
    );
}
