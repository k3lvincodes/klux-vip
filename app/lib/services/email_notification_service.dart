import 'package:supabase_flutter/supabase_flutter.dart';

class EmailNotificationService {
  Future<bool> sendVerificationSuccessEmail({
    required String toEmail,
    required String userName,
  }) async {
    try {
      final res = await Supabase.instance.client.functions.invoke(
        'email-notifications',
        body: {
          'type': 'verification_approved',
          'to': toEmail,
          'data': {'user_name': userName},
        },
      );
      return res.status == 200;
    } catch (_) {
      return false;
    }
  }

  Future<bool> sendVerificationFailedEmail({
    required String toEmail,
    required String userName,
    String? reason,
  }) async {
    try {
      final res = await Supabase.instance.client.functions.invoke(
        'email-notifications',
        body: {
          'type': 'verification_declined',
          'to': toEmail,
          'data': {
            'user_name': userName,
            'reason': reason?.trim() ?? '',
          },
        },
      );
      return res.status == 200;
    } catch (_) {
      return false;
    }
  }
}
