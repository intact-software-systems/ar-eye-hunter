import { useState } from 'react';

interface CopyButtonProps {
    readonly label: string;
    readonly value: string;
    readonly copied: string;
    /** What to do instead when the browser does not copy. */
    readonly refused: string;
}

export function CopyButton({ label, value, copied, refused }: CopyButtonProps) {
    const [result, setResult] = useState<string | null>(null);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(value);
            setResult(copied);
        }
        catch {
            setResult(refused);
        }
    };
    return (
        <div>
            <button type="button" onClick={() => void copy()}>{label}</button>
            {result !== null && <p role="status">{result}</p>}
        </div>
    );
}
