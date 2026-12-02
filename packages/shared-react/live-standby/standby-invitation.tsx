export function StandbyInvitation({ enabled }: { readonly enabled: boolean; }) {
    return (
        <p>
            {enabled
                ? 'Live standby is available when the lobby opens.'
                : 'Live standby is unavailable for this session.'}
        </p>
    );
}
