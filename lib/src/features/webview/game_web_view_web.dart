import 'dart:ui_web' as ui_web;

import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;

/// Web implementation: embeds the game as an <iframe> using a platform view.
///
/// The game lives under `web/game/` (copied there for the web target), so it is
/// served at `game/index.html` relative to the app. This is what makes
/// `flutter run -d chrome` show the game.
class GameWebView extends StatefulWidget {
  const GameWebView({super.key, required this.onLoaded});

  final VoidCallback onLoaded;

  @override
  State<GameWebView> createState() => _GameWebViewState();
}

int _viewCounter = 0;

class _GameWebViewState extends State<GameWebView> {
  late final String _viewType;

  @override
  void initState() {
    super.initState();
    _viewType = 'arrows-game-view-${_viewCounter++}';

    final iframe = web.HTMLIFrameElement()
      ..src = 'game/index.html'
      ..style.border = 'none'
      ..style.width = '100%'
      ..style.height = '100%'
      ..allow = 'autoplay';

    ui_web.platformViewRegistry
        .registerViewFactory(_viewType, (int viewId) => iframe);

    // The iframe loads its own (local) content quickly; reveal it next frame.
    WidgetsBinding.instance.addPostFrameCallback((_) => widget.onLoaded());
  }

  @override
  Widget build(BuildContext context) => HtmlElementView(viewType: _viewType);
}
