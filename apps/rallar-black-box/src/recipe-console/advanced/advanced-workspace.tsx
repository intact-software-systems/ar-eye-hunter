import { AccountAccessPanel } from '../rooms/account-access-panel.tsx';
import { PasswordResetPanel } from '../rooms/password-reset-panel.tsx';
import { RoomOperationsPanel } from '../rooms/room-operations-panel.tsx';
import { SignedInAccount } from '../rooms/signed-in-account.tsx';
import type { AdvancedWorkspaceProps } from './advanced-workspace-contract.ts';
import { createAdvancedWorkspaceModel } from './advanced-workspace-model.ts';
import { AdvancedContextSummary } from './AdvancedContextSummary.tsx';
import { AdvancedSurfaceSections } from './AdvancedSurfaceSections.tsx';
import styles from './AdvancedWorkspace.module.css';

export default function AdvancedWorkspace(props: AdvancedWorkspaceProps) {
    const model = createAdvancedWorkspaceModel(props);
    return (
        <div
            className={styles.workspace}
            data-advanced-workspace
            data-preview-view="advanced"
        >
            <RoomOperationsPanel />
            <AccountAccessPanel />
            <PasswordResetPanel />
            <SignedInAccount />
            <AdvancedContextSummary model={model} />
            <AdvancedSurfaceSections sections={model.sections} />
        </div>
    );
}
