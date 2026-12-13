import { modelQualityChoices, type ModelQuality } from './model-quality.ts';

interface ModelQualitySelectProps {
    readonly value: ModelQuality;
    readonly onChange: (choice: ModelQuality) => void;
}

export function ModelQualitySelect({ value, onChange }: ModelQualitySelectProps) {
    return (
        <select
            aria-label="Model quality"
            value={value}
            onChange={(event) => onChange(modelQualityChoices[event.currentTarget.selectedIndex])}
        >
            {modelQualityChoices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
        </select>
    );
}
