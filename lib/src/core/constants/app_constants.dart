/// App-wide constants. Keeping magic strings/paths in one place makes the
/// project easy to navigate and change.
class AppConstants {
  AppConstants._();

  static const String appName = 'Arrows';

  /// Stylized title shown on the native splash (matches the web logo).
  static const String displayTitle = '▲rrows';

  /// Entry point of the bundled offline web game (declared in pubspec assets).
  static const String gameEntryAsset = 'assets/www/index.html';
}
