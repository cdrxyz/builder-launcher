---
title: Backup
description: Builder account two-way sync, optional encrypted S3, and unencrypted JSON share.
---

Type `settings` or `/settings`, then **… backup >**.

![Backup: S3 endpoint, keys, frequency, share](../../../assets/screenshots/backup.png)

## Builder account (preferred)

Create an account with email and password on Android, [builder.cdr.xyz](https://builder.cdr.xyz), [iOS](../../start/ios/), or [Omarchy](../../start/omarchy/). Same login everywhere. Email and password fields ask the device password manager. **Sign in** merges this device with the account. It does not replace either side. **Sync now** does the same merge. The sign-in lasts 30 days. Clients keep a refresh token and replace that sign-in without asking for the password again. A sign-in from before refresh existed still needs one password login. The backup screen keeps **Sign in** next to **Sign out**, so that login does not require signing out first.

### End-to-end encrypted private vault

Private vault sync uses zero-knowledge client-side encryption (`BLV1` AES-256-GCM) across Android, Web, iOS, and Omarchy:

- **Password never leaves your device**: on signup and sign-in, your device derives a master key locally with PBKDF2-HMAC-SHA256 (210,000 iterations) and splits it via HMAC-SHA256 into an `authKey` (sent to the Worker and hashed with Argon2id) and a key-encryption key (`kek`, kept strictly on-device).
- **Random vault key**: a 256-bit random `vaultKey` encrypts your private vault snapshot (`BLV1`) before upload to R2. Only a `kek`-wrapped copy (`BLW1`) is stored in D1 so your other devices can unwrap it with your password. Cloudflare Workers only ever store opaque ciphertext and use optimistic revision checks (`409` conflict retry + client-side merge) to keep devices in sync.
- **Staged opt-in migration**: new accounts are end-to-end encrypted from signup. Existing legacy accounts continue syncing normally across older app builds until you update your devices and click **Enable E2EE** in Backup/Account settings. Before the upgrade proceeds, the app requires you to both **save a backup JSON copy** of your vault locally and **copy your pre-generated recovery key** (which is saved atomically with the upgrade).
- **Recovery key (strongly recommended)**: because the Worker never sees your password or vault key, it cannot reset a forgotten password on its own. Existing accounts upgrading via **Enable E2EE** copy and register their recovery key during the upgrade; new signups receive a one-time reminder to generate and save a **Recovery key** so you can recover your account and set a new password without losing your vault.
- **Shared lists and notes**: collaborative lists and notes that you explicitly share with another email are stored separately from your private vault so invite/accept and server-side multi-user merging work smoothly.

Account snapshots store subscriptions, saved videos, articles, and in-progress playback, plus watchlist tickers and order — not episode catalogs or live quotes. After sync, the client hydrates RSS and Yahoo. The encrypted blob lives in R2 for that login, not in a 2 MB D1 row.

**Include AI credentials** is off by default. Turn it on in Settings → backup if you want the current provider API key and OAuth tokens in the account snapshot, so `?` works across Android, [builder.cdr.xyz](https://builder.cdr.xyz), [iOS](../../start/ios/), and [Omarchy](../../start/omarchy/). Leave it off and those secrets stay on the device.

## S3 (optional)

Use this only if you want your own bucket. End-to-end encrypted `BLB1` snapshot (AES-256-GCM with PBKDF2-HMAC-SHA256) at `builder-launcher/backup.enc`, byte-compatible across **Android**, the **[web app](../web/)**, **[iOS](../../start/ios/)**, and **[Omarchy](../../start/omarchy/)**. Last successful S3 upload wins. S3 credentials stay strictly local to each device (encrypted SharedPreferences on Android, Keychain on iOS, `0600` local config on Omarchy, `localStorage` in the browser) and are never synced into the vault.

| Field | What it is |
| --- | --- |
| Endpoint | S3-compatible URL. R2 example: `https://ACCOUNT.r2.cloudflarestorage.com`. Also AWS, B2, MinIO. |
| Bucket | Bucket name. Object key is always `builder-launcher/backup.enc`. |
| Access key / Secret key | IAM or R2 API token. Stored locally only (encrypted SharedPreferences on Android, iOS Keychain, `0600` config on Omarchy, or `localStorage` on Web). Never synced into the vault. |
| Encryption key | Passphrase. The JSON is `BLB1` AES-256-GCM encrypted locally before upload. Lose it and the blob is unreadable. |
| Include AI credentials | Off by default. When on, the current provider API key and OAuth tokens are written into S3 backups, account snapshots, and the JSON share so the web app can ask `?`. |
| Frequency | `auto` (default), `off`, `daily`, or `weekly`. Auto uploads a few seconds after a local change, and while a podcast is playing even if you have left the launcher. It pulls every 5 minutes while the launcher is open, and when you open it. Daily/weekly still run only when you open the launcher if a backup is due. Account wins if you are signed in. |

Changing endpoint, bucket, access key, or secret key runs an S3 access test. `S3 access good` means the credentials can reach the bucket. A missing backup object is still a pass. If a backup is present, the test also tries your encryption key and reports `backup decrypts` or `Wrong encryption key`.

**Backup now** uploads to S3 when you are not signed in. **Restore from S3** asks once, then replaces local data. OAuth tokens and S3 credentials on this phone are left alone.

**Share unencrypted JSON** opens the Android share sheet with a plaintext dump (Signal, email, another program). API keys are omitted unless **Include AI credentials** is on.

Account and S3 are both optional. Leave them blank and nothing leaves the device.
