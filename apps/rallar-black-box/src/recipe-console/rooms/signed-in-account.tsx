import { useContext } from 'react';
import { CopyButton } from './copy-button.tsx';
import { RoomOperatorContext } from './room-operations-provider.tsx';
import styles from './room-operations.module.css';

export function SignedInAccount() {
    const clientId = useContext(RoomOperatorContext)?.clientId ?? null;
    if (clientId === null) {
        return null;
    }
    return (
        <section className={styles.panel} aria-label="Signed-in account">
            <div className={styles.stack}>
                <p>
                    Id of the signed-in account: <code>{clientId}</code>
                </p>
                <CopyButton
                    key={clientId}
                    label="Copy account id"
                    value={clientId}
                    copied="Account id copied."
                    refused="This browser did not copy the id. Select it and copy it by hand."
                />
            </div>
        </section>
    );
}
