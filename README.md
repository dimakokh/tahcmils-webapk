# TahcMils WebAPK (Tauri/WebView for Android)

This repository contains the Android WebView shell (Variant A) for TahcMils.
It is **not** the native Kotlin/XML app — that lives in
`https://github.com/dimakokh/tahcmils-android`.

The Windows desktop build lives in
`https://github.com/dimakokh/tahcmils-desktop`.

## What is here

- `releases/TahcMils_1.0.0_aarch64-signed.apk` — signed arm64 WebView APK (~189 MB, stored in Git LFS).
- `frontend/` — the web UI copied from the desktop app. It talks to SlimChat directly through Tauri HTTP, so there are no CORS problems.
- `src-tauri/` — Rust/Tauri sources, including the generated Android project in `src-tauri/gen/android/`.
- `build-android.cmd` — the command line used to rebuild the APK.

## Signing key

The APK is signed with a locally generated key (`tahcmils-release.jks`, alias `tahcmils`).
The keystore is **not** committed here. Keep your copy; without it you cannot produce the same signature.

## Rebuild

Use the GNU/MinGW Rust toolchain and the installed Android SDK/NDK:

```bat
build-android.cmd
```

Equivalent command:

```bat
npx tauri android build --debug --target aarch64 --apk --ci
```

Then sign the produced `src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`
with `apksigner` and your keystore.
