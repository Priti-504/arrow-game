import 'package:flutter/material.dart';

import '../core/constants/app_colors.dart';
import '../core/constants/app_constants.dart';
import '../features/webview/game_webview_page.dart';

/// Root application widget. Sets theme + home. Routing is trivial today (a
/// single WebView page); when native screens are added (e.g. a paywall for
/// monetization), introduce a router here.
class ArrowsApp extends StatelessWidget {
  const ArrowsApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: AppConstants.appName,
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        scaffoldBackgroundColor: AppColors.background,
        colorScheme: ColorScheme.fromSeed(seedColor: AppColors.accent),
      ),
      home: const GameWebViewPage(),
    );
  }
}
