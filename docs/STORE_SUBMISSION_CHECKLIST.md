# Zegify store-submission checklist

This repository now contains the code-side controls needed for the major Apple App Store and Google Play review risks found during the October 3, 2026 audit. Store approval can never be guaranteed: the binaries, listing metadata, live backend, reviewer credentials, catalog content, and console declarations must all match the shipped behavior.

## Required before creating production builds

Current release blockers outside this repository:

- Add the real Firebase `google-services.json` and `GoogleService-Info.plist` for `com.zhalen.zegify`. The Android build fails without the former.
- Configure and approve the Stripe Connect platform, then exercise a paid order, completion, seller transfer, refund, and transfer reversal in Stripe test mode. Each checkout produces one order per seller. At completion the backend transfers the item subtotal less the actual Stripe processing fee on that order; the delivery fee stays with the platform. The transfer ledger and retry controls are under Orders → Seller payouts in the dashboard. A transfer or reversal blocked by Stripe needs admin review.
- Set `APP_PUBLIC_URL` to the public HTTPS origin of this backend and configure a strong `STRIPE_ONBOARDING_STATE_SECRET`. Stripe returns to `/api/v1/sellers/stripe/return`, which opens the `zegify://stripe/return` app link. The page includes an Open Zegify button when the browser does not launch the app automatically. An expired Stripe link uses the signed `/api/v1/sellers/stripe/refresh` route to create a new link.
- Create and approve all Apple and Google promotion products, configure their server credentials, and test sandbox purchases and refunds. Register Apple Server Notifications V2 at `/api/v1/payments/apple/notifications` and an authenticated Google Pub/Sub push subscription at `/api/v1/payments/google/notifications`. Test a full refund on each store and confirm the promotion ends.
- Build and validate the iOS archive on macOS with the production Apple team. Apple review approval cannot be guaranteed by source inspection.

1. Confirm the final application identifier. The app is currently configured as `com.zhalen.zegify` on Android and iOS. If a Play Console or App Store Connect record already exists, use its immutable identifier instead.
2. Deploy the database migration with `npx prisma migrate deploy` before releasing the new app/API.
3. Set production backend configuration:
   - `NODE_ENV=production`
   - `APP_PUBLIC_URL=https://api.your-domain.example`
   - `SUPPORT_EMAIL=privacy@your-domain.example`
   - strong JWT/refresh secrets
   - Stripe production keys for physical-goods checkout
   - `ENABLE_WEB_PROMOTION_PAYMENTS=false` for the mobile API
4. Publish the backend over HTTPS. The release app intentionally refuses a missing or non-HTTPS `API_BASE_URL`.
5. Replace or review the supplied privacy policy and terms with qualified counsel for the countries where the service operates. Confirm that the policy reflects every production SDK and data flow.
6. Keep the moderation queue staffed. Admins can review message context and suspend, ban, or dismiss reports from the Trust & Safety dashboard.
7. Verify account-deletion requests. The public form requires the account password. Admins can review verified requests in the Trust & Safety dashboard and complete them there.

## Public URLs for store consoles

With `APP_PUBLIC_URL=https://api.your-domain.example`, use:

- Privacy policy: `https://api.your-domain.example/api/v1/legal/privacy`
- Terms: `https://api.your-domain.example/api/v1/legal/terms`
- Google account-deletion URL: `https://api.your-domain.example/api/v1/account-deletion`

Test these from a logged-out browser on both mobile and desktop. They must be reachable without a VPN, must not return development content, and must use the same app/company name shown in the listings.

## Android release

1. Generate and securely back up a Play upload keystore. Never commit it.
2. Copy `android/key.properties.example` to `android/key.properties` and enter the real key values.
3. Build against the live API:

   ```text
   flutter build appbundle --release --dart-define=API_BASE_URL=https://api.your-domain.example/api/v1 --dart-define=STRIPE_PUBLISHABLE_KEY=pk_live_...
   ```

4. Upload the `.aab` and confirm Play reports target API 36.
5. Complete Data safety consistently with the live product. The current app collects account/contact details, addresses, photos/files, purchase history, support content, reviews/listings, and messages for app functionality. It does not declare tracking. Re-audit this if analytics, advertising, crash reporting, location, contacts, or another SDK is added.
6. Complete the Content rating questionnaire and the UGC declaration. Describe seller listings, reviews, messages, reporting, user blocking, seller verification, and the moderation process accurately.
7. In App content, enter the public privacy-policy and account-deletion URLs. Supply a working buyer and seller reviewer account if review cannot create all states itself.
8. Use the system photo picker. Do not add `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, or broad storage permissions for the current occasional image-selection flows.

## iOS release

1. Open `ios/Runner.xcworkspace` on macOS with Xcode 26 or newer and select the correct Apple team/profile.
2. Confirm `com.zhalen.zegify` matches App Store Connect and the provisioning profile.
3. Archive using the iOS 26 SDK or newer. Validate the archive before upload.
4. Confirm `PrivacyInfo.xcprivacy` is present in the Runner target's Copy Bundle Resources phase.
5. Complete App Privacy labels consistently with the live app and privacy manifest. Include contact info, physical address, photos/videos or uploaded files, purchase history, customer support, and other user content as data linked to the user and used for app functionality. Update the declaration if production SDK behavior differs.
6. Add the public privacy URL in App Store Connect, provide reviewer credentials and review notes, and explain where account deletion, report, and block controls are located.
7. The app only uses Zegify email/password accounts; therefore Sign in with Apple is not currently required. Reassess before adding Google, Facebook, or another third-party/social login.

## Payments

- Stripe is used for physical goods checkout and seller Connect onboarding. A seller transfer is initiated after the order moves to `completed`. Stripe may make the funds available to the connected account later according to its settlement schedule. Refunds reverse completed transfers; a reversal can fail if the connected account lacks funds, in which case the dashboard shows it for retry.
- Test Stripe onboarding on physical Android and iOS devices. Start from signup and seller profile, finish the Stripe flow, use the browser's Open Zegify button if needed, and verify the app opens the seller home screen. Stripe returning to the app does not itself prove approval: the app reads account capabilities from the backend, and the seller profile and admin review drawer show the current status and account ID.
- Test a physical-goods PaymentSheet payment method that leaves the app for authentication. Its `zegify://payment/return` callback must return to the waiting payment sheet; it must not be treated as an onboarding callback.
- Create Apple consumable products `com.zhalen.zegify.promo.starter`, `com.zhalen.zegify.promo.premium`, `com.zhalen.zegify.promo.pro` in App Store Connect. Enable the In-App Purchase capability and configure the App Store Server API key, Apple app ID, bundle ID, and Apple root certificate in the backend.
- Create Google Play one-time products `promo_starter`, `promo_premium`, `promo_pro` in Play Console. Grant the Google Play Developer API service account access to the app and set its credentials in the backend.
- Test real sandbox purchases and transaction verification on physical devices. The app no longer activates a promotion from a simulated purchase sheet. Production activation requires a matching store transaction.
- Test refunds and voided purchases through the configured store notification endpoints. Google partial refunds and chargeback review need an operational process; only full voids automatically end a promotion.

## Regression checks for every submission

- Register a new buyer and seller and verify the terms/privacy consent is required.
- Open both legal documents in the app and from their public URLs.
- Delete both account types in-app; confirm local logout and server-side anonymization/removal.
- Submit and process the public web deletion flow.
- Report a listing and a review; report and block a chat participant; confirm blocked users cannot resume messaging.
- Complete physical checkout, payment success/failure, cancellation, and refund flows.
- Complete a sandbox promotion purchase on Android and iOS and confirm a failed or reused store transaction never activates a promotion.
- Test offline/error states, image selection, empty states, and all reviewer-account routes on a physical Android device and iPhone/iPad.
- Run `flutter analyze`, `flutter test`, backend build/tests, Android release bundle validation, and Xcode archive validation from a clean checkout.
