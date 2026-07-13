# Arrows — Flutter WebView App

A Flutter application that ships the **Arrows** puzzle game. The game is a
self-contained **offline web build** (HTML/CSS/JS) bundled into the app and
rendered full-screen inside a WebView.

> **Monetization is intentionally NOT wired yet.** AdMob and in-app purchases
> will be added on the native (Flutter) side when this shell becomes the
> published app. See *Adding monetization later* below.

---

## Why this architecture

- The game logic, screens, levels, solver, and UI all live in the web build
  (`assets/www/`) — fast to iterate, runs anywhere.
- Flutter provides the **native shell**: a real installable Android/iOS app,
  full-screen WebView, splash, portrait lock, and hardware-back handling.
- The WebView loads **local bundled assets** (not a remote URL), so the game
  works **fully offline** and loads instantly.

---

## Project structure (feature-first / industry standard)

```
arrows_app/
├─ lib/
│  ├─ main.dart                         # thin entry point (bootstrap only)
│  └─ src/
│     ├─ app/
│     │  └─ app.dart                    # ArrowsApp: MaterialApp, theme, home
│     ├─ core/
│     │  └─ constants/
│     │     ├─ app_colors.dart          # brand colors (match the web game)
│     │     └─ app_constants.dart       # app name, asset entry path
│     └─ features/
│        └─ webview/
│           ├─ game_webview_page.dart   # the WebView host page
│           ├─ webview_config.dart      # WebView settings (single source)
│           └─ widgets/
│              └─ splash_overlay.dart   # branded loading splash
├─ assets/
│  └─ www/                              # the bundled offline game
│     ├─ index.html
│     ├─ css/styles.css
│     └─ js/ (engine.js · levels.js · ui.js)
├─ test/
│  └─ widget_test.dart                  # pure-widget tests (splash)
└─ pubspec.yaml                         # deps + asset declarations
```

**Layering:** `main` → `app` → `features/*`, with shared bits in `core`. New
native features (e.g. a paywall) become new folders under `features/`.

---

## Requirements

- Flutter SDK (3.10+; built with 3.38.5)
- Android Studio + Android SDK (to build/run Android)
- A Mac + Xcode (only to build/run iOS)

## Run it

```bash
cd arrows_app
flutter pub get

# Run in Chrome on your laptop (the game shows in an <iframe>):
flutter run -d chrome

# Run on a connected Android device / emulator (native WebView):
flutter run

# Build an installable debug APK:
flutter build apk --debug
# output: build/app/outputs/flutter-apk/app-debug.apk
```

### Cross-platform notes
- **Web (Chrome):** the game is embedded as an `<iframe>` served from `web/game/`.
  `flutter run -d chrome` works.
- **Android / iOS:** the game runs in a native WebView loading `assets/www/`.
- **Windows/macOS/Linux desktop:** the WebView isn't applicable; the app shows a
  short notice telling you to use Chrome or a phone.

## Build a release APK (for sharing/testing)

```bash
flutter build apk --release
# build/app/outputs/flutter-apk/app-release.apk  → install on any Android phone
```

For the Play Store, build an App Bundle instead:

```bash
flutter build appbundle --release
```

### Release build troubleshooting (low memory)
If a **release** build fails with `Could not start thread DartWorker` /
`os_thread.cc` / "Unable to determine engine version", the machine is **out of
RAM** for the Dart AOT compiler (debug builds use JIT and are unaffected). Fixes:
- Close memory-heavy apps (Chrome with many tabs, Android Studio) or reboot, then
  rebuild. Aim for at least ~2–3 GB free.
- The Gradle heap has already been trimmed in `android/gradle.properties`
  (`-Xmx1536m`) to leave room for AOT.
- Always pass `--no-tree-shake-icons` if the icon tree-shaker fails to spawn threads.
- Or build on CI / another machine with more RAM.

## Test & quality

```bash
flutter analyze     # static analysis — currently: No issues found
flutter test        # widget tests — currently: all pass
```

The game logic has its own dedicated tests in the web build
(`../prototype/tests/`): 30 engine unit tests (incl. a solver-vs-brute-force
oracle) plus a Playwright end-to-end smoke test.

---

## Updating the game

The game is the web build under `assets/www/`. To update gameplay/levels/UI,
edit those files (or re-copy from the web project), then rebuild the app. No
Dart changes are needed for game updates.

---

## Adding monetization later (when this becomes the published app)

Because ads/purchases can't run inside a WebView, they go on the **native
Flutter side**:

1. Add `google_mobile_ads` → native banner above/below the WebView, plus native
   interstitial/rewarded ads triggered from the game through a JS↔Dart bridge
   (`InAppWebView` supports `addJavaScriptHandler`).
2. Add `in_app_purchase` → native "Remove Ads" / hint packs + Restore.
3. Bridge example: the web game calls
   `window.flutter_inappwebview.callHandler('showRewardedAd')`; Flutter handles
   it natively and calls back into JS to grant the reward.
