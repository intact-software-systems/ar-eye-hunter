# Pickup court

Installable guest client for a Rallar room event. An organizer creates an invite-only lobby, issues a guest invitation, creates courts and controls court releases through the room event SDK. Participants can wait with the app closed and explicitly opt in to a court-ready notification on each device.

Run `node examples/pickup-event/build.mjs tmp/pickup-event` and serve the output directory over HTTPS. Place a private `event.json` beside the assets containing `lobby` (applicationId, workspaceId and groupId), `invitationSecret`, and optionally `apiBaseUrl`. Everyone with this invitation can redeem a guest seat. The example stores the issued guest credential in the browser's credential store.

## Let visitors host an event

To offer event creation, set `event.json` to an object containing `scope` (the application's `applicationId` and `workspaceId`) and optionally `apiBaseUrl`. Enable guest event creation for this application on the API. A visitor chooses court count and seats per court. The host can join the queue, play on a court, and release an occupied court independently. The participant invitation shown after creation can be shared with another browser. The browser credential store retains the host's own seat and can recover a creation response lost in transit.

## Find a room or meet before playing

For one game night, create the event directly and share its participant invitation. If players want to meet before the event and return afterwards, choose **Host a gathering** first. This uses a temporary room with its own private invitation and expiry. A visitor opens that link and chooses **Join gathering**. The host can then choose **Host a pickup event**, create courts and share the separate event invitation. Each visitor enters the event independently. **Return to gathering** uses the last gathering visited in this browser and workspace while its seat remains valid. Moving an event place to another browser leaves gathering access on the original browser.

Two optional settings on a scope-based `event.json` expose these controls independently.

```json
{
  "scope": { "applicationId": "pickup-event", "workspaceId": "nearby-pickup" },
  "nearby": true,
  "temporaryRooms": true
}
```

Enable `temporaryRooms` to offer **Host a gathering** only for an application explicitly permitted by `RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON`. This policy applies to the whole application. Pickup event creation alone does not grant permission to create temporary rooms. With only `nearby` enabled, a visitor can enter a gathering after approval or by private invitation and return to their seat. Hosting a gathering stays hidden.

Enable `nearby` only after configuring [the API network policy](../../apps/api-v1/src/configuration/README.md) for the exact scope. Keep the server secret out of `event.json`. In the gathering or event lobby, the host chooses a public label and selects **Show nearby**. **Stop sharing** withdraws the listing. Leaving the page stops renewal. If withdrawal cannot be confirmed, the listing may remain visible until expiry.

On the start page, **Find nearby** shows matching labels and availability before sign-in. Anyone sharing an internet exit could see the label, and people on the same Wi-Fi might use different exits. Keep names and secrets out of labels. A match grants no access. The invitation works independently of discovery.

Select a listing, enter a name for the host and choose **Request entry**. Compare the six-character code with the host, especially when two players have the same name. A pending request can be resumed after reload or withdrawn with **Cancel request**. The host can use **Refresh requests** to check for new arrivals, then approve or decline the matching name and code. Approval opens the gathering or event in the requesting browser without a private link. Stopping discovery invalidates outstanding requests and leaves approved seats intact.

### Browser proof

Run from the repository root with Chromium installed and unused loopback ports. This starts the existing in-memory Playwright stack with disposable test policies. Only the expiry scenario uses a 3.5-second gathering.

```sh
RALLAR_BLACK_BOX_FULL_STACK=1 RALLAR_BLACK_BOX_API_MODE=memory RALLAR_BLACK_BOX_PICKUP_DISCOVERY=1 \
VITE_RALLAR_API_BASE_URL=http://localhost:18094 VITE_RALLAR_SPA_BASE_URL=http://localhost:5194 \
RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON='{"pickup-event":{},"pickup-expiry":{"lifetimeMs":3500,"emptyReturnWindowMs":1000}}' \
RALLAR_NEARBY_JSON=$(node -p 'JSON.stringify({scopes:[{applicationId:"pickup-event",workspaceId:"nearby-pickup"}],policy:{mode:"direct",secret:crypto.randomUUID()}})') \
npm run test:rallar:full-stack -- full-stack-nearby-pickup.spec.ts full-stack-room-event.spec.ts --grep 'pickup|gathering'
```

The discovery proof attaches two elapsed times in milliseconds. It measures a search from button press to selectable result and a private link from navigation to enabled join button. These timings exclude exchanging the invitation and claiming a seat.

## Move a place to another browser

While waiting or holding a court offer, select **Get transfer code**. Open the same event on the receiving device, enter that code and select **Transfer my place** before joining. The receiving device takes over the existing place even when the lobby is full. If the response is lost, return to the event on that device and enter the same code again. The original browser can cancel an unused code or request a replacement.

The pickup example uses `GuestEventTransfer` from `packages/shared-web/browser/rooms/events/guest-event-transfer.ts`. It shares the scoped browser proof used by `GuestSessionBooking`. The original device shows that the place moved, including when an old court alert opens the event. The recipient can enable court alerts independently.

## Configure delivery

Configure all API worker replicas with the same secret environment variable `RALLAR_WEB_PUSH_VAPID_JSON`, containing a JSON object with `subject` (operator contact mailto or HTTPS URL), `publicKey` and `privateKey`. Generate the P-256 key pair once with the web-push library and keep the private key in deployment secret storage. The public capability route returns the public key or null. Apple Push Notification service, Firefox's Mozilla push service and Google's FCM endpoint are supported. Provider redirects are rejected.

On iPhone, open the invitation in Safari, use Share → Add to Home Screen, then launch the installed app. Tap Join event, then Notify me when my court is ready, and allow notifications. Join the queue and close the app. When a court is offered, tapping its notification reads the current event. A live offer can be claimed. An expired offer leaves the player free to join the queue again.

Turn off court alerts from the event to remove that device's event consent. Event closure and participant removal also revoke consent. Browser push service delivery is best effort. Each notification identifies its original offer, and assignment is always verified with the server when opened.

## Qualify Android guest transfer and closed-app alerts

Use a disposable HTTPS event with one court, a separate organizer and at least one other player. Keep the organizer's event roster open on a second device so the tester can compare the phone's result with the actual allocation. Configure Web Push before starting. Record the phone model, Android version, source browser, installed app's browser and versions. Keep invitation links, transfer codes, guest proofs and push endpoints out of the report.

1. Install the event web app on the phone. Open the event in an independent browser profile and join the queue while another player holds the court. Open the installed app at the same event. Verify it shows a separate visit before entering a code. If the two already share a seat, use an independent source browser on the phone.
2. Request a transfer code in the source browser and enter it in the installed app. Check that the organizer sees one waiting player in the same position, the source shows the place moved, and the installed app can opt in to alerts. Give notification permission there and close the app.
3. Have the organizer release the court. Tap the actual Android notification before its offer expires. Claim the court and verify on the organizer device that the player occupies exactly one seat. Reopening the notification must not add a seat or change the court occurrence.
4. Release the court, queue the transferred player again and place another player behind them. Close the installed app. Leave the next notification unopened until the organizer sees the offer expire and the other player claim the court. Tap the older notification. Verify the installed app shows the expired offer and a requeue action. Requeue and check that the other player's seat is still occupied.
5. Record what the phone and the organizer actually displayed for each case, including whether a notification arrived while the app was closed. A browser simulator or a directly opened notification URL cannot establish delivery to a physical phone.
