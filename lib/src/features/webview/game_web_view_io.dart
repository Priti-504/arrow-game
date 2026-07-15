import 'dart:io' show Platform;

import 'package:flutter/material.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../../core/constants/app_colors.dart';
import '../../core/constants/app_constants.dart';
import 'webview_config.dart';

/// Native (io) implementation.
///
/// On Android/iOS it uses a real WebView loading the bundled offline assets.
/// On desktop (Windows/macOS/Linux) the WebView plugin isn't applicable, so we
/// show a friendly notice — run on Chrome (`-d chrome`) or a phone instead.
class GameWebView extends StatefulWidget {
  const GameWebView({super.key, required this.onLoaded});

  final VoidCallback onLoaded;

  @override
  State<GameWebView> createState() => _GameWebViewState();
}

class _GameWebViewState extends State<GameWebView> {
  @override
  Widget build(BuildContext context) {
    final isMobile = Platform.isAndroid || Platform.isIOS;
    if (!isMobile) return const _DesktopNotice();

    // ===== TEMP DIAGNOSTIC (Layer 1) — remove after release diagnosis =====
    // Listener is NON-consuming (observational), so it does not change touch
    // delivery to the WebView; it just logs raw pointers reaching the widget.
    // Everything is prefixed "[webview]" so `adb logcat | grep webview` shows the
    // whole ordered pipeline: [T1] flutter -> [T2] raw JS -> [T3] delegation -> [T4] action.
    return Listener(
      behavior: HitTestBehavior.translucent,
      onPointerDown: (e) =>
          debugPrint('[webview] [T1] flutter pointerDown @ ${e.localPosition}'),
      onPointerUp: (e) => debugPrint('[webview] [T1] flutter pointerUp'),
      child: InAppWebView(
        initialFile: AppConstants.gameEntryAsset,
        initialSettings: WebViewConfig.settings,
        onLoadStop: (controller, url) {
          debugPrint('[webview] [T1] onLoadStop (page finished loading)');
          widget.onLoaded();
        },
        onReceivedError: (controller, request, error) {
          debugPrint('[webview] [T1] onReceivedError ${error.description}');
          widget.onLoaded();
        },
        onConsoleMessage: (controller, msg) =>
            debugPrint('[webview] ${msg.message}'),
      ),
    );
    // ===== END TEMP DIAGNOSTIC =====
  }
}

class _DesktopNotice extends StatelessWidget {
  const _DesktopNotice();

  @override
  Widget build(BuildContext context) {
    return Container(
      color: AppColors.background,
      padding: const EdgeInsets.all(28),
      alignment: Alignment.center,
      child: const Text(
        'The WebView runs on Android, iOS and Chrome.\n\n'
        'Run it with:  flutter run -d chrome\n'
        'or on an Android emulator / phone.',
        textAlign: TextAlign.center,
        style: TextStyle(color: AppColors.navy, fontSize: 16, height: 1.5),
      ),
    );
  }
}
