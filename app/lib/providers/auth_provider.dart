import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:kenick_vip/services/firebase_service.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

enum SessionState {
  unauthenticated,
  authenticating,
  authenticated,
  biometricLocked,
  sessionExpired,
}

class AuthProvider extends ChangeNotifier {
  final SupabaseClient _supabase = Supabase.instance.client;

  bool _isLoading = false;
  String? _errorMessage;
  SessionState _sessionState = SessionState.unauthenticated;
  SessionState _previousState = SessionState.unauthenticated;
  User? _cachedUser;
  String? _userRole;
  DateTime? _lastSessionCheck;
  bool _isInitialized = false;

  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;
  SessionState get sessionState => _sessionState;
  SessionState get previousState => _previousState;
  String? get userRole => _userRole;
  bool get isInitialized => _isInitialized;

  User? get currentUser {
    final live = _supabase.auth.currentUser;
    if (live != null) return live;
    return _cachedUser;
  }

  void _setLoading(bool value) {
    _isLoading = value;
    notifyListeners();
  }

  void _setError(String? message) {
    _errorMessage = message;
    notifyListeners();
  }

  void _setSessionState(SessionState state) {
    _previousState = _sessionState;
    _sessionState = state;
    if (state == SessionState.authenticated || state == SessionState.biometricLocked) {
      _cachedUser = _supabase.auth.currentUser;
      _userRole = _cachedUser?.userMetadata?['role'] as String?;
      _lastSessionCheck = DateTime.now();
    }
    if (state == SessionState.unauthenticated || state == SessionState.sessionExpired) {
      _cachedUser = null;
      _userRole = null;
    }
    notifyListeners();
  }

  bool get isAuthenticated => _sessionState == SessionState.authenticated;

  Future<void> restoreSession() async {
    if (_isInitialized) return;
    _setSessionState(SessionState.authenticating);
    try {
      final session = _supabase.auth.currentSession;
      if (session != null) {
        _cachedUser = _supabase.auth.currentUser;
        _userRole = _cachedUser?.userMetadata?['role'] as String?;
        _setSessionState(SessionState.authenticated);
        if (_cachedUser != null) _updateLastSeen(_cachedUser!.id);
      } else {
        const storage = FlutterSecureStorage();
        final refreshToken = await storage.read(key: 'bio_session');
        final storedAtStr = await storage.read(key: 'bio_session_time');
        if (refreshToken != null && storedAtStr != null) {
          final storedAt = DateTime.parse(storedAtStr);
          final sessionAge = DateTime.now().difference(storedAt);
          if (sessionAge > const Duration(days: 7)) {
            await storage.delete(key: 'bio_session');
            await storage.delete(key: 'bio_session_time');
          } else {
            try {
              await _supabase.auth.setSession(refreshToken);
              _cachedUser = _supabase.auth.currentUser;
              if (_cachedUser != null) {
                _userRole = _cachedUser?.userMetadata?['role'] as String?;
                _setSessionState(SessionState.authenticated);
                _updateLastSeen(_cachedUser!.id);
                _isInitialized = true;
                return;
              }
            } catch (_) {}
          }
        }
        _setSessionState(SessionState.unauthenticated);
      }
    } catch (_) {
      _setSessionState(SessionState.unauthenticated);
    }
    _isInitialized = true;
  }

  Future<void> silentRefreshSession() async {
    try {
      final session = _supabase.auth.currentSession;
      if (session != null && session.isExpired) {
        await _supabase.auth.refreshSession();
        _cachedUser = _supabase.auth.currentUser;
        _userRole = _cachedUser?.userMetadata?['role'] as String?;
        _lastSessionCheck = DateTime.now();
        notifyListeners();
      }
    } catch (_) {}
  }

  Future<void> restoreUserContext() async {
    final user = currentUser;
    if (user == null) return;
    try {
      final role = user.userMetadata?['role'] as String?;
      if (role != _userRole) {
        _userRole = role;
        notifyListeners();
      }
    } catch (_) {}
  }

  void setBiometricLocked() {
    if (_sessionState == SessionState.authenticated) {
      _setSessionState(SessionState.biometricLocked);
    }
  }

  void clearBiometricLock() {
    if (_sessionState == SessionState.biometricLocked) {
      _setSessionState(SessionState.authenticated);
    }
  }

  bool checkSessionExpiry() {
    if (_lastSessionCheck == null) return false;
    final session = _supabase.auth.currentSession;
    if (session != null && session.isExpired) {
      _setSessionState(SessionState.sessionExpired);
      return true;
    }
    return false;
  }

  void _updateLastSeen(String userId) {
    _supabase
        .from('profiles')
        .update({'last_seen_at': DateTime.now().toUtc().toIso8601String()})
        .eq('id', userId)
        .then((_) {})
        .catchError((_) {});
  }

  Future<bool> signUp(
    String email,
    String password,
    String name,
    String role, {
    Map<String, dynamic>? extraData,
  }) async {
    try {
      _setLoading(true);
      _setError(null);
      final metadata = <String, dynamic>{'name': name};
      if (role.isNotEmpty) {
        metadata['role'] = role;
      }
      if (extraData != null) {
        metadata.addAll(extraData);
      }
      final response = await _supabase.auth.signUp(
        email: email,
        password: password,
        data: metadata,
      );

      if (response.user != null && response.user!.identities != null && response.user!.identities!.isEmpty) {
        _setError('An account with this email already exists');
        return false;
      }

      return true;
    } on AuthException catch (e) {
      _setError(e.message);
      return false;
    } catch (e) {
      _setError(e.toString());
      return false;
    } finally {
      _setLoading(false);
    }
  }

  Future<bool> signIn(String email, String password) async {
    try {
      _setLoading(true);
      _setError(null);
      _setSessionState(SessionState.authenticating);
      final response = await _supabase.auth.signInWithPassword(
        email: email,
        password: password,
      );

      if (response.user != null) {
        _userRole = response.user!.userMetadata?['role'] as String?;
        _setSessionState(SessionState.authenticated);
        FirebaseService().registerDevice(response.user!.id).ignore();
        _updateLastSeen(response.user!.id);
      }

      if (response.session?.refreshToken != null) {
        const storage = FlutterSecureStorage();
        final storedAt = DateTime.now().toIso8601String();
        await storage.write(key: 'bio_session', value: response.session!.refreshToken!);
        await storage.write(key: 'bio_session_time', value: storedAt);
      }

      return true;
    } on AuthException catch (e) {
      _setSessionState(SessionState.unauthenticated);
      _setError(e.message);
      return false;
    } catch (e) {
      _setSessionState(SessionState.unauthenticated);
      _setError(e.toString());
      return false;
    } finally {
      _setLoading(false);
    }
  }

  Future<bool> verifyOtp(String email, String token, {bool isSignup = false, bool isPasswordReset = false}) async {
    try {
      _setLoading(true);
      _setError(null);

      OtpType type = OtpType.magiclink;
      if (isSignup) type = OtpType.signup;
      if (isPasswordReset) type = OtpType.recovery;

      final response = await _supabase.auth.verifyOTP(
        email: email,
        token: token,
        type: type,
      );

      if (response.user != null && !isPasswordReset) {
        _userRole = response.user!.userMetadata?['role'] as String?;
        _setSessionState(SessionState.authenticated);
        FirebaseService().registerDevice(response.user!.id).ignore();
        _updateLastSeen(response.user!.id);
      }

      return true;
    } on AuthException catch (e) {
      _setError(e.message);
      return false;
    } catch (e) {
      _setError(e.toString());
      return false;
    } finally {
      _setLoading(false);
    }
  }

  Future<bool> sendPasswordResetOtp(String email) async {
    try {
      _setLoading(true);
      _setError(null);
      await _supabase.auth.resetPasswordForEmail(email);
      return true;
    } on AuthException catch (e) {
      _setError(e.message);
      return false;
    } catch (e) {
      _setError(e.toString());
      return false;
    } finally {
      _setLoading(false);
    }
  }

  Future<bool> updatePassword(String newPassword) async {
    try {
      _setLoading(true);
      _setError(null);
      await _supabase.auth.updateUser(
        UserAttributes(password: newPassword),
      );
      return true;
    } on AuthException catch (e) {
      _setError(e.message);
      return false;
    } catch (e) {
      _setError(e.toString());
      return false;
    } finally {
      _setLoading(false);
    }
  }

  Future<bool> updateUserRole(String role) async {
    if (_userRole != null && _userRole!.isNotEmpty) {
      _setError('Role cannot be changed after onboarding.');
      return false;
    }
    try {
      _setLoading(true);
      _setError(null);
      await _supabase.auth.updateUser(
        UserAttributes(
          data: {'role': role},
        ),
      );
      final uid = _supabase.auth.currentUser?.id;
      if (uid != null) {
        final isChauffeurOrAffiliate = role == 'Chauffeur' || role == 'Affiliate';
        await _supabase.from('profiles').update({
          'role': isChauffeurOrAffiliate ? 'chauffeur' : 'client',
          'is_affiliate': role == 'Affiliate',
        }).eq('id', uid);
      }
      _userRole = role;
      return true;
    } on AuthException catch (e) {
      _setError(e.message);
      return false;
    } catch (e) {
      _setError(e.toString());
      return false;
    } finally {
      _setLoading(false);
    }
  }

  Future<void> signOut() async {
    try {
      _setLoading(true);
      const storage = FlutterSecureStorage();
      await storage.delete(key: 'bio_session');
      await storage.delete(key: 'bio_session_time');
      await _supabase.auth.signOut();
      _cachedUser = null;
      _userRole = null;
      _isInitialized = false;
      _setSessionState(SessionState.unauthenticated);
    } catch (e) {
      _setError(e.toString());
    } finally {
      _setLoading(false);
    }
  }
}
