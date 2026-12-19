# PIRYAS – Google Play Console & Android Release Guide

This guide documents the exact steps to build the signed Android App Bundle (`.aab`), signed APK (`.apk`), configure Google Play Billing + Real-Time Developer Notifications (RTDN), register Firebase App Signing keys, and publish **PIRYAS – Learn Language** (`com.piryas.learn`) to Google Play Console.

---

## 1. Container vs Local Build Environment Note
The cloud AI Studio sandbox includes Node.js (`v22`) and the complete Capacitor Android project (`/capacitor.config.ts` and `/android/`), including `PlayBillingPlugin.java` (`BillingClient 7.1.1`) and Release ProGuard/Signing configuration, **but does not include a Java JDK or Android Gradle SDK (`NO_JAVA` / `NO_GRADLE`)**.
Run Section 2 & 3 on your local development machine or CI runner with **JDK 17+** and **Android SDK API 35**.

---

## 2. Generate Your Upload Keystore (Run Locally Once)

Keep `.jks` files and passwords **outside** Git (already ignored via `.gitignore`):

```bash
keytool -genkeypair -v \
  -keystore piryas-upload-keystore.jks \
  -alias piryas_upload \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

Print the SHA-1 and SHA-256 fingerprints for Google Play App Signing and Firebase Console:

```bash
keytool -list -v -keystore piryas-upload-keystore.jks -alias piryas_upload
```

---

## 3. Build Signed `.aab` & `.apk`

Export your upload keystore credentials as environment variables (do not hardcode them in Gradle):

```bash
export PIRYAS_UPLOAD_STORE_FILE="/absolute/path/to/piryas-upload-keystore.jks"
export PIRYAS_UPLOAD_STORE_PASSWORD="YOUR_KEYSTORE_PASSWORD"
export PIRYAS_UPLOAD_KEY_ALIAS="piryas_upload"
export PIRYAS_UPLOAD_KEY_PASSWORD="YOUR_KEY_PASSWORD"
```

Rebuild the web assets, sync Capacitor, and assemble release binaries:

```bash
npm ci
npm run build
npx cap sync android
cd android
./gradlew bundleRelease assembleRelease
```

Output binaries:
- Play Store App Bundle (`.aab`): `android/app/build/outputs/bundle/release/PIRYAS-release.aab` (or `app-release.aab`)
- Signed Installable APK (`.apk`): `android/app/build/outputs/apk/release/PIRYAS-release.apk` (or `app-release.apk`)

Verify APK signature before distribution:

```bash
apksigner verify --print-certs android/app/build/outputs/apk/release/PIRYAS-release.apk
```

---

## 4. Google Play Console Products Configuration (`com.piryas.learn`)

Create these exact Product IDs under **Monetize -> Products** in Google Play Console before submitting:

1. **In-app products (Managed / One-Time)**:
   - `piryas_hints_unlock_20` — Unlimited Guided Path Hints Unlock (₹20 / local equivalent)
   - `piryas_lifetime_unlock` — PIRYAS Lifetime Unlock (₹4,000 / local equivalent)
2. **Subscriptions (Auto-Renewing)** (use base plan ID `monthly-base` / `annual-base` matching Play Console):
   - `piryas_ad_free_monthly` — Ad-Free + AI Coach + Offline (1 Month, ₹200 / local equivalent)
   - `piryas_plus_monthly` — PIRYAS Plus Full Monthly (1 Month, ₹500 / local equivalent)
   - `piryas_plus_annual` — PIRYAS Plus Full Annual (1 Year, ₹4,000 / local equivalent)

> Note: Paid ₹10 tournament entries and cash payouts remain locked (`TOURNAMENT_LEGAL_CLEARANCE=LOCKED`) in compliance with Google Play Real-Money Gaming & Contests policies.

---

## 5. Google Play Developer API Service Account & RTDN Pub/Sub Webhook

1. In **Google Cloud Console** (project linked to Google Play Console -> **Setup -> API access**):
   - Create a Service Account (e.g., `piryas-play-billing-verifier@...iam.gserviceaccount.com`) and generate a JSON private key.
   - Enable the **Google Play Android Developer API** (`androidpublisher.googleapis.com`).
   - Grant the Service Account **View financial data, orders, and cancellation survey responses** + **Manage orders and subscriptions** in Play Console -> **Users and permissions**.
2. Set production server environment variables (never in client `VITE_*`):
   - `GOOGLE_PLAY_PACKAGE_NAME=com.piryas.learn`
   - `GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL=<service-account-email>`
   - `GOOGLE_PLAY_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"`
   - `GOOGLE_PLAY_RTDN_VERIFICATION_TOKEN=<32+-char CSPRNG shared token>`
3. Configure **Google Cloud Pub/Sub** Push Subscription -> Topic linked in Play Console -> **Monetization setup -> Real-time developer notifications**:
   - Push Endpoint URL:
     `https://<your-production-domain>/api/billing/google-play/rtdn?token=<GOOGLE_PLAY_RTDN_VERIFICATION_TOKEN>`

---

## 6. Production Security & Hosting Environment Checklist

Before starting `NODE_ENV=production node server.ts` (or Docker/Cloud Run):

- Set strong unique secrets (startup fails closed if missing in production):
  - `PAYMENT_SIGNING_SECRET` (64+ hex chars)
  - `ADMIN_TOKEN_SECRET` (64+ hex chars)
  - `USER_JWT_SECRET` (64+ hex chars)
  - `REFRESH_TOKEN_SECRET` (64+ hex chars)
  - `FIELD_ENCRYPTION_KEY` (64 hex chars / 32 bytes; keep `FIELD_ENCRYPTION_KEY_PREVIOUS` only during rotation)
  - `ADMIN_BOOTSTRAP_SECRET` (if bootstrapping primary vault on a fresh DB)
- Configure `ALLOWED_ORIGINS` with comma-separated production origins.
- Configure SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`) for Email OTP 2FA, or pair RFC 6238 Authenticator TOTP during first Admin login.
- Add Firebase Console Android SHA-1 and SHA-256 certificates under Firebase Project `effective-maker-z01dl` if Firebase client diagnostics are enabled.

---

## 7. Play Store Testing, Data Safety & Review Checklist

- **License Testing**: Add tester Gmail accounts under Play Console -> **Setup -> License testing** so Internal Testing purchases verify without real charges.
- **Data Safety Disclosure**:
  - Account identity (random UUID + optional display name/email), purchase history (Play purchase tokens & order IDs), audio input (microphone for Guided Path speaking exercises processed locally or via Admin-gated AI), and app learning progress (encrypted in local IndexedDB & server SQLite).
  - Data is encrypted in transit (HTTPS) and at rest (SQLite + AES-256-GCM field encryption & WebCrypto IndexedDB vault).
- **Store Listing Verification**:
  - Target API level: Android 15 (`targetSdkVersion 35`), Min API level: Android 7.0 (`minSdkVersion 24`).
  - Release tracks: Upload `PIRYAS-release.aab` to **Internal testing** first -> verify purchase, upgrade, restore purchases, and RTDN cancellation -> promote to **Closed/Production**.
