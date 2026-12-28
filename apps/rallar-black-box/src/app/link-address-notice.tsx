import { useRallarBlackBoxRuntimeStore } from '../runtime-store.ts';

/** Says that the page does not use an address its link names, before the user signs in or starts anything. */
export function LinkAddressNotice() {
    const { bootstrap } = useRallarBlackBoxRuntimeStore();
    const foreign = bootstrap.issues.filter((issue) =>
        issue.launchKey === 'apiBaseUrl' || issue.launchKey === 'controlUrl' || issue.launchKey === 'reportUploadUrl'
    );
    return foreign.length === 0 ? null : (
        <div className="workbench-error" role="alert">
            {foreign.map((issue) => <p key={issue.launchKey}>{issue.message}</p>)}
        </div>
    );
}
