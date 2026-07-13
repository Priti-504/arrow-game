import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:arrows/src/features/webview/widgets/splash_overlay.dart';

void main() {
  // NOTE: GameWebViewPage embeds a native InAppWebView, which requires platform
  // channels not available in `flutter test`. We unit-test the pure widgets
  // here; the WebView itself is verified on a device and via the web game's own
  // Playwright smoke test.
  testWidgets('SplashOverlay renders the branded title and a spinner',
      (WidgetTester tester) async {
    await tester.pumpWidget(
      const MaterialApp(home: Scaffold(body: SplashOverlay())),
    );

    expect(find.text('▲rrows'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
  });
}
