/// Cross-platform entry point for the embedded game view.
///
/// Resolves to the right implementation at compile time:
///   - web      -> game_web_view_web.dart  (<iframe> via platform view)
///   - mobile   -> game_web_view_io.dart   (native WebView; desktop shows notice)
///
/// All implementations expose the same `GameWebView({onLoaded})` widget.
library;

export 'game_web_view_stub.dart'
    if (dart.library.io) 'game_web_view_io.dart'
    if (dart.library.html) 'game_web_view_web.dart';
