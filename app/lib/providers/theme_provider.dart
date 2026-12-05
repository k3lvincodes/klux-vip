import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

class ThemeProvider extends ChangeNotifier {
  ThemeProvider() {
    _loadTheme();
  }

  final ThemeMode _themeMode = ThemeMode.dark;
  static const String _themePrefKey = 'theme_mode';

  ThemeMode get themeMode => _themeMode;

  Future<void> _loadTheme() async {
    final prefs = await SharedPreferences.getInstance();
    if (prefs.getString(_themePrefKey) != 'dark') {
      await prefs.setString(_themePrefKey, 'dark');
    }
  }

  Future<void> setThemeMode(ThemeMode mode) async {
    // Light mode is disabled; always keep dark mode active.
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_themePrefKey, 'dark');
    notifyListeners();
  }
}
