import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/constants/app_colors.dart';
import 'game_web_view.dart';
import 'widgets/splash_overlay.dart';

/// Hosts the offline web game full-screen.
///
/// Platform specifics (native WebView vs web iframe) live in [GameWebView];
/// this page only owns the scaffold + a splash shown until the game loads.
class GameWebViewPage extends StatefulWidget {
  const GameWebViewPage({super.key});

  @override
  State<GameWebViewPage> createState() => _GameWebViewPageState();
}

class _GameWebViewPageState extends State<GameWebViewPage> {
  bool _loading = true;
  Timer? _splashTimeout;

  @override
  void initState() {
    super.initState();
    // Safety net: hide splash after 10 s even if WebView fires no event.
    _splashTimeout = Timer(const Duration(seconds: 10), _onLoaded);
  }

  @override
  void dispose() {
    _splashTimeout?.cancel();
    super.dispose();
  }

  void _onLoaded() {
    _splashTimeout?.cancel();
    if (mounted) setState(() => _loading = false);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      body: SafeArea(
        child: Stack(
          children: [
            GameWebView(onLoaded: _onLoaded),
            if (_loading) const SplashOverlay(),
          ],
        ),
      ),
    );
  }
}
