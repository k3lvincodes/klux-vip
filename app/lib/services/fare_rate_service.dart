import 'package:kenick_vip/services/currency_service.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

class FareRate {
  FareRate({
    required this.id,
    required this.countryCode,
    this.stateOrRegion,
    this.vehicleCategory = 'Default',
    required this.perKmRate,
    required this.baseFare,
    required this.perMinuteRate,
    this.vipAmount = 0.0,
    required this.currencyCode,
    required this.currencySymbol,
  });

  factory FareRate.fromMap(Map<String, dynamic> map) {
    final country = (map['country_code'] as String?)?.toUpperCase() ?? 'US';
    final currency = CurrencyService.getCurrency(country);

    double base = (map['base_fare'] as num).toDouble();
    double perKm = (map['per_km_rate'] as num).toDouble();
    double perMin = (map['per_minute_rate'] as num).toDouble();
    final double vip = (map['vip_amount'] as num?)?.toDouble() ?? 0.0;

    // If database has placeholder USD-scale values for Nigeria (e.g. 1.20, 2.00)
    // sanitize to proper NGN rates
    if (country == 'NG' && base < 50) {
      base = 500.0;
      perKm = 250.0;
      perMin = 80.0;
    }

    return FareRate(
      id: map['id'] as String,
      countryCode: country,
      stateOrRegion: map['state_or_region'] as String?,
      vehicleCategory: (map['vehicle_category'] as String?) ?? 'Default',
      perKmRate: perKm,
      baseFare: base,
      perMinuteRate: perMin,
      vipAmount: vip,
      currencyCode: currency.code,
      currencySymbol: currency.symbol,
    );
  }

  final String id;
  final String countryCode;
  final String? stateOrRegion;
  final String vehicleCategory;
  final double perKmRate;
  final double baseFare;
  final double perMinuteRate;
  final double vipAmount;
  final String currencyCode;
  final String currencySymbol;
}

class FareRateService {
  static final _supabase = Supabase.instance.client;

  static final Map<String, _CachedRate> _cache = {};
  static const Duration _cacheTtl = Duration(minutes: 15);

  static const Map<String, Map<String, double>> _countryDefaults = {
    'NG': {'baseFare': 500.0, 'perKmRate': 250.0, 'perMinuteRate': 80.0},
    'US': {'baseFare': 3.50, 'perKmRate': 1.85, 'perMinuteRate': 0.45},
    'GB': {'baseFare': 2.80, 'perKmRate': 1.45, 'perMinuteRate': 0.35},
    'CA': {'baseFare': 4.50, 'perKmRate': 2.45, 'perMinuteRate': 0.60},
    'AU': {'baseFare': 5.00, 'perKmRate': 2.75, 'perMinuteRate': 0.65},
    'DE': {'baseFare': 3.20, 'perKmRate': 1.70, 'perMinuteRate': 0.42},
    'FR': {'baseFare': 3.20, 'perKmRate': 1.70, 'perMinuteRate': 0.42},
  };

  static Future<FareRate> getRate(
    String countryCode, {
    String vehicleCategory = 'Default',
    String? stateOrRegion,
  }) async {
    final upperCountry = countryCode.toUpperCase();
    final cacheKey = '$upperCountry|${stateOrRegion ?? ''}|$vehicleCategory';
    final cached = _cache[cacheKey];
    if (cached != null && !cached.isExpired) {
      return cached.rate;
    }

    try {
      final rows = await _supabase
          .from('fare_rates')
          .select()
          .ilike('country_code', upperCountry);

      final list = List<Map<String, dynamic>>.from(rows as List);
      Map<String, dynamic>? pick = _matchRow(list, vehicleCategory, stateOrRegion) ??
          _matchRow(list, vehicleCategory, null) ??
          _matchRow(list, 'Default', stateOrRegion) ??
          _matchRow(list, 'Default', null);

      if (pick != null) {
        final rate = FareRate.fromMap(pick);
        _cache[cacheKey] = _CachedRate(rate);
        return rate;
      }
    } catch (_) {}

    final defaults = _countryDefaults[upperCountry] ?? _countryDefaults['US']!;
    final currency = CurrencyService.getCurrency(upperCountry);

    final fallback = FareRate(
      id: 'default',
      countryCode: upperCountry,
      vehicleCategory: vehicleCategory,
      perKmRate: defaults['perKmRate']!,
      baseFare: defaults['baseFare']!,
      perMinuteRate: defaults['perMinuteRate']!,
      currencyCode: currency.code,
      currencySymbol: currency.symbol,
    );
    _cache[cacheKey] = _CachedRate(fallback);
    return fallback;
  }

  static Map<String, dynamic>? _matchRow(
    List<Map<String, dynamic>> rows,
    String category,
    String? stateOrRegion,
  ) {
    for (final r in rows) {
      final rowCat = (r['vehicle_category'] as String?) ?? 'Default';
      final rowState = r['state_or_region'] as String?;
      if (rowCat == category &&
          ((stateOrRegion == null && rowState == null) ||
              (stateOrRegion != null &&
                  rowState != null &&
                  rowState.toLowerCase() == stateOrRegion.toLowerCase()))) {
        return r;
      }
    }
    return null;
  }

  static Future<Map<String, FareRate>> getCategoryRates(
    String countryCode, {
    String? stateOrRegion,
  }) async {
    const categories = ['Sedans', 'SUVs', 'Vans'];
    final results = await Future.wait(
      categories.map((c) => getRate(countryCode, vehicleCategory: c, stateOrRegion: stateOrRegion)),
    );
    return {
      for (var i = 0; i < categories.length; i++) categories[i]: results[i],
    };
  }

  static double? _cachedMinTipPercentage;
  static DateTime? _minTipCachedAt;

  /// Fetches the admin-configured minimum chauffeur tip percentage from
  /// `app_settings` (`min_tip_percentage`), defaulting to 10%.
  static Future<double> getMinTipPercentage({bool forceRefresh = false}) async {
    if (!forceRefresh &&
        _cachedMinTipPercentage != null &&
        _minTipCachedAt != null &&
        DateTime.now().difference(_minTipCachedAt!) <= _cacheTtl) {
      return _cachedMinTipPercentage!;
    }

    try {
      final row = await _supabase
          .from('app_settings')
          .select('value')
          .eq('key', 'min_tip_percentage')
          .maybeSingle();
      if (row != null && row['value'] != null) {
        final raw = row['value'];
        final parsed = raw is num
            ? raw.toDouble()
            : double.tryParse(raw.toString());
        if (parsed != null && parsed >= 0 && parsed <= 100) {
          _cachedMinTipPercentage = parsed;
          _minTipCachedAt = DateTime.now();
          return parsed;
        }
      }
    } catch (_) {}

    return _cachedMinTipPercentage ?? 10.0;
  }
}

class _CachedRate {
  _CachedRate(this.rate) : cachedAt = DateTime.now();
  final FareRate rate;
  final DateTime cachedAt;
  bool get isExpired => DateTime.now().difference(cachedAt) > FareRateService._cacheTtl;
}
