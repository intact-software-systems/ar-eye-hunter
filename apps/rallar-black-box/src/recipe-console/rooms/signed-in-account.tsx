import { useContext, useState } from 'react';
import { RoomOperatorContext } from './room-operations-provider.tsx';
import styles from './room-operations.module.css';

export function SignedInAccount() {
    const clientId = useContext(RoomOperatorContext)?.clientId ?? null;
    return clientId === null ? null : <AccountId key={clientId} clientId={clientId} />;
}

function AccountId({ clientId }: { readonly clientId: string; }) {
    const [copyResult, setCopyResult] = useState<string | null>(null);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(clientId);
            setCopyResult('Account id copied.');
        }
        catch {
            setCopyResult('This browser did not copy the id. Select it and copy it by hand.');
        }
    };
    return (
        <section className={styles.panel} aria-label="Signed-in account">
            <div className={styles.stack}>
                <p>
                    Id of the signed-in account: <code>{clientId}</code>
                </p>
                <div className={styles.actions}>
                    <button type="button" onClick={() => void copy()}>Copy account id</button>
                </div>
                {copyResult !== null && <p role="status">{copyResult}</p>}
            </div>
        </section>
    );
}
