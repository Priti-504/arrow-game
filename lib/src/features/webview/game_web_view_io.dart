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

    return InAppWebView(
      initialFile: AppConstants.gameEntryAsset,
      initialSettings: WebViewConfig.settings,
      onLoadStop: (controller, url) => widget.onLoaded(),
      onReceivedError: (controller, request, error) => widget.onLoaded(),
      onConsoleMessage: (controller, msg) =>
          debugPrint('[webview] ${msg.message}'),
    );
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
