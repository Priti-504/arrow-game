import 'package:flutter_inappwebview/flutter_inappwebview.dart';

/// Single source of truth for WebView behaviour.
///
/// The game saves progress to `localStorage`, so DOM storage must stay on.
/// Zoom/scroll/context-menu are disabled so the embedded game feels native.
class WebViewConfig {
  WebViewConfig._();

  static InAppWebViewSettings get settings => InAppWebViewSettings(
        javaScriptEnabled: true,
        transparentBackground: true,
        supportZoom: false,
        disableHorizontalScroll: true,
        disableVerticalScroll: false,
        disableContextMenu: true,
        overScrollMode: OverScrollMode.NEVER,
        // Allow the offline assets to reference each other (css/js).
        allowFileAccessFromFileURLs: true,
        allowUniversalAccessFromFileURLs: true,
        // Android
        useHybridComposition: true,
        // iOS
        allowsInlineMediaPlayback: true,
        disallowOverScroll: true,
      );
}
