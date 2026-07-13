import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'src/app/app.dart';

/// Application entry point. Keep this file thin — bootstrapping only.
void main() {
  WidgetsFlutterBinding.ensureInitialized();
  // Lock to portrait, matching the game design.
  SystemChrome.setPreferredOrientations([
    DeviceOrientation.portraitUp,
    DeviceOrientation.portraitDown,
  ]);
  runApp(const ArrowsApp());
}
