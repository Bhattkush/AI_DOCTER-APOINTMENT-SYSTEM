# MediConnect AI patient app

The Expo app uses the same FastAPI and Supabase backend as the staff portal. Patients confirm their email, sign in, and create a patient profile before using the booking and records screens. Refresh tokens stay in the device Keychain or Keystore. The app stores access tokens in memory.

## Run locally

Use Expo Go for SDK 58 and Node.js 22.13+ on the Node 22 line or Node.js 24.3+ on the Node 24 line. If you previously ran the SDK 55 project, stop that Metro server, start with `npm start -- --go --clear`, and scan the new QR code. [Expo SDK 58 release notes](https://expo.dev/changelog/sdk-58)

1. Apply the repository’s pending [Supabase migrations](../supabase/README.md) to your development database, including migration `20261122000800`.
2. Start FastAPI from `backend`. Use `--host 0.0.0.0` when testing on a trusted local network from a phone.
3. From the `mobile` directory, install dependencies and copy the environment example.

   ```powershell
   npm ci
   Copy-Item .env.example .env
   ```

4. Set `EXPO_PUBLIC_API_URL` to the FastAPI origin. Use `http://10.0.2.2:8000` on Android Emulator, `http://127.0.0.1:8000` on iOS Simulator, or your development computer’s LAN IP on a physical device. Release bundles require an HTTPS API origin. Only non-secret values belong in `EXPO_PUBLIC_*`.
5. Start Expo Go for the patient sign-in, directory, records, and booking UI.

   ```powershell
   npm start -- --go
   ```

To bundle the native platforms, run `npm run check` and `npm run export`.

## Native and provider setup

- **Razorpay** requires a development build with the native Razorpay Checkout package. Run `npx expo run:android` with Android Studio and an Android device or emulator. Run `npx expo run:ios` on a Mac with Xcode. Configure the existing Razorpay server environment and signed `payment.captured` webhook using test-mode credentials before testing a charge. The backend verifies capture and grants clinic access before the app can submit a booking. [Razorpay React Native Checkout](https://razorpay.com/docs/payments/payment-gateway/react-native-integration/standard/)
- **Voice search** requires `AI_VOICE_API_KEY` in `backend/.env` and microphone permission. The server transcribes a short recording, then the app asks the patient to review the search before querying the directory. Text search works without a voice key. [Expo Audio](https://docs.expo.dev/versions/v58.0.0/sdk/audio/)
- **Remote push** requires a development build with APNs or FCM credentials, an Expo project ID, and a device or simulator that supports push. Set `EXPO_PUBLIC_EAS_PROJECT_ID` if it isn’t supplied by the build. Enable `EXPO_PUSH_ENABLED` in FastAPI and set `EXPO_PUSH_ACCESS_TOKEN` if enhanced security is enabled for the Expo project. Use **Account → Enable push alerts** on the device. The database stores in-app booking and cancellation notices. Push is attempted when these actions go through FastAPI. Lock-screen payloads contain a generic alert. [Expo remote notifications](https://docs.expo.dev/push-notifications/push-notifications-setup/)

## Verify a patient flow

Register and confirm an email address, sign in, then save the patient profile. Open a doctor with future availability, pick a 30-minute slot, and review the selected time in the clinic’s time zone. If the clinic requires access, use a Razorpay test-mode checkout. Confirm the appointment, open it from **Visits**, then cancel it and check **Notifications**. Prescriptions and clinical notes appear when the assigned doctor publishes them through the staff portal. A storage reference alone doesn’t expose an attachment for download.
