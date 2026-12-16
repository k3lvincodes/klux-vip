import 'package:kenick_vip/models/ride.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

class RideRepository {
  final SupabaseClient _supabase = Supabase.instance.client;

  Future<String> requestRide({
    required String passengerId,
    required double pickupLat,
    required double pickupLng,
    required String pickupAddress,
    required double dropoffLat,
    required double dropoffLng,
    required String dropoffAddress,
    required double fareAmount,
    String type = 'instant',
    DateTime? scheduledTime,
    String? passengerNote,
    String? vehicleCategory,
    String? quoteStatus,
    DateTime? expiresAt,
  }) async {
    try {
      final response = await _supabase
          .from('ride_requests')
          .insert({
            'passenger_id': passengerId,
            'pickup_location': 'POINT($pickupLng $pickupLat)',
            'pickup_address': pickupAddress,
            'dropoff_location': 'POINT($dropoffLng $dropoffLat)',
            'dropoff_address': dropoffAddress,
            'fare_amount': fareAmount,
            'type': type,
            'scheduled_time': scheduledTime?.toIso8601String(),
            if (passengerNote != null && passengerNote.isNotEmpty) 'passenger_note': passengerNote,
            if (vehicleCategory != null && vehicleCategory.isNotEmpty) 'vehicle_category': vehicleCategory,
            if (quoteStatus != null && quoteStatus.isNotEmpty) 'quote_status': quoteStatus,
            if (expiresAt != null) 'expires_at': expiresAt.toIso8601String(),
            'status': 'pending',
          })
          .select()
          .single();

      final requestId = response['id'] as String;

      // Trigger booking confirmation & instant matchmaker in parallel
      final tasks = <Future<void>>[
        _supabase.functions
            .invoke('booking-confirmation', body: {'ride_request_id': requestId})
            .then((_) {})
            .catchError((_) {}),
      ];
      if (type == 'instant' && vehicleCategory != 'Buses') {
        tasks.add(
          _supabase.functions
              .invoke(
                'matchmaker',
                body: {
                  'ride_id': requestId,
                  'pickup_lat': pickupLat,
                  'pickup_lng': pickupLng,
                },
              )
              .then((_) {})
              .catchError((_) {}),
        );
      }
      await Future.wait(tasks);

      return requestId;
    } catch (e) {
      throw Exception('Failed to request ride: $e');
    }
  }

  Future<String> submitBusQuote({
    required String rideRequestId,
    required double amount,
    String? notes,
  }) async {
    final res = await _supabase.rpc('submit_bus_quote', params: {
      'p_ride_request_id': rideRequestId,
      'p_amount': amount,
      if (notes != null && notes.isNotEmpty) 'p_notes': notes,
    });
    return res.toString();
  }

  Future<Map<String, dynamic>> declineBusQuote(String quoteId) async {
    final res = await _supabase.rpc('decline_bus_quote', params: {
      'p_quote_id': quoteId,
    });
    return Map<String, dynamic>.from(res as Map);
  }

  Future<String> acceptBusQuote(String quoteId) async {
    final res = await _supabase.rpc('accept_bus_quote', params: {
      'p_quote_id': quoteId,
    });
    return res.toString();
  }

  Future<bool> acceptRide(String rideId, String driverId) async {
    try {
      final res = await _supabase.rpc(
        'accept_ride',
        params: {'ride_uuid': rideId, 'driver_uuid': driverId},
      );
      return res == true;
    } catch (e) {
      throw Exception('Failed to accept ride: $e');
    }
  }

  Future<void> updateRideStatus(String rideId, String status) async {
    try {
      await _supabase.from('rides').update({'status': status}).eq('id', rideId);
    } catch (e) {
      throw Exception('Failed to update ride status: $e');
    }
  }

  Future<void> updateDriverLocation(String rideId, double lat, double lng) async {
    try {
      await _supabase.from('rides').update({
        'driver_lat': lat,
        'driver_lng': lng,
      }).eq('id', rideId);
    } catch (_) {
      // Location update is non-critical; ignore failures.
    }
  }

  Stream<Ride> listenToRide(String rideId) {
    return _supabase
        .from('rides')
        .stream(primaryKey: ['id'])
        .eq('id', rideId)
        .where((events) => events.isNotEmpty)
        .map((events) => Ride.fromJson(events.first));
  }

  Stream<List<Map<String, dynamic>>> listenToRequestedRides() {
    return _supabase
        .from('ride_requests')
        .stream(primaryKey: ['id'])
        .eq('status', 'pending')
        .map((events) => events)
        .handleError((Object error) {

          return <Map<String, dynamic>>[];
        });
  }

  Future<List<Ride>> getDriverCompletedRides(String driverId, {int limit = 50, int offset = 0}) async {
    try {
      final response = await _supabase
          .from('rides')
          .select()
          .eq('driver_id', driverId)
          .eq('status', 'completed')
          .order('created_at', ascending: false)
          .range(offset, offset + limit - 1);
      return (response as List).map((e) => Ride.fromJson(e as Map<String, dynamic>)).toList();
    } catch (e) {
      throw Exception('Failed to fetch completed rides: $e');
    }
  }

  Future<double> calculateFare({
    required double distanceMeters,
    required int durationSeconds,
    String bookingType = 'instant',
  }) async {
    try {
      final response = await _supabase.rpc(
        'calculate_fare',
        params: {
          'distance_meters': distanceMeters,
          'duration_seconds': durationSeconds,
        },
      );
      return (response as num).toDouble();
    } catch (e) {
      throw Exception('Failed to calculate fare: $e');
    }
  }

  Future<void> cancelRide({
    required String rideId,
    String? reason,
  }) async {
    try {
      try {
        await _supabase.rpc('cancel_ride', params: {
          'p_ride_id': rideId,
          'p_reason': ?reason,
        });
        return;
      } on PostgrestException catch (e) {
        final isMissingRpc = e.code == 'PGRST202' || e.code == '42883';
        if (!isMissingRpc) rethrow;
      }

      await _supabase
          .from('ride_requests')
          .update({
            'status': 'cancelled',
            'passenger_note': ?reason != null ? 'Cancelled: $reason' : null,
          })
          .eq('id', rideId);

      await _supabase
          .from('rides')
          .update({
            'status': 'cancelled',
            'cancelled_reason': ?reason,
          })
          .eq('id', rideId);
    } catch (e) {
      throw Exception('Failed to cancel ride: $e');
    }
  }

  Future<Ride?> getPassengerActiveRide(String passengerId) async {
    try {
      final now = DateTime.now().toUtc();

      // 1. Check in active rides first (accepted, arrived, in_progress)
      // Only consider rides created within the last 24 hours to prevent stale ghost rides
      final oneDayAgo = now.subtract(const Duration(hours: 24)).toIso8601String();
      final activeRides = await _supabase
          .from('rides')
          .select()
          .eq('passenger_id', passengerId)
          .inFilter('status', ['accepted', 'arriving', 'in_progress'])
          .gte('created_at', oneDayAgo)
          .order('created_at', ascending: false)
          .limit(1);

      if (activeRides.isNotEmpty) {
        return Ride.fromJson(activeRides.first);
      }

      // 2. Check in pending ride requests (matching window: strictly max 30 minutes)
      final thirtyMinutesAgo = now.subtract(const Duration(minutes: 30)).toIso8601String();
      final pendingReqs = await _supabase
          .from('ride_requests')
          .select()
          .eq('passenger_id', passengerId)
          .inFilter('status', ['pending', 'requested', 'searching'])
          .gte('created_at', thirtyMinutesAgo)
          .order('created_at', ascending: false)
          .limit(1);

      if (pendingReqs.isNotEmpty) {
        return Ride.fromJson(pendingReqs.first);
      }

      return null;
    } catch (_) {
      return null;
    }
  }
}
