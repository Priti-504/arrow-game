import 'package:flutter/widgets.dart';

/// Fallback used only if neither dart:io nor dart:html is available.
/// Never reached on Android/iOS/web/desktop; present so the conditional export
/// always resolves.
class GameWebView extends StatelessWidget {
  const GameWebView({super.key, required this.onLoaded});

  final VoidCallback onLoaded;

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
