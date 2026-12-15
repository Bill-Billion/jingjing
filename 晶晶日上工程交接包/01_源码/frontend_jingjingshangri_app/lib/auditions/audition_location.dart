import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

class AuditionGrid {
  const AuditionGrid._(this.latitude, this.longitude);

  final int latitude, longitude;

  static AuditionGrid? fromPlatform(Map<Object?, Object?>? value) {
    if (value?.length != 2) return null;
    final latitude = value?['latitude_grid'];
    final longitude = value?['longitude_grid'];
    if (latitude is! int ||
        longitude is! int ||
        latitude.abs() > 9000 ||
        longitude < -18000 ||
        longitude > 17999 ||
        (latitude.abs() == 9000 && longitude != 0)) {
      return null;
    }
    return AuditionGrid._(latitude, longitude);
  }

  Map<String, int> toJson() => {
        'latitude_grid': latitude,
        'longitude_grid': longitude,
      };
}

class AuditionLocation {
  static const _channel = MethodChannel('jingjingshangri/audition_location');

  static bool get supported =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  static Future<AuditionGrid?> acquire() async {
    try {
      final value = await _channel.invokeMapMethod<Object?, Object?>('acquire');
      return AuditionGrid.fromPlatform(value);
    } on PlatformException {
      return null;
    } on MissingPluginException {
      return null;
    }
  }

  static Future<bool> available() async {
    try {
      return await _channel.invokeMethod<bool>('available') == true;
    } on PlatformException {
      return false;
    } on MissingPluginException {
      return false;
    }
  }

  static Future<void> cancel() async {
    try {
      await _channel.invokeMethod<void>('cancel');
    } on PlatformException {
      // The platform also stops the request when the activity leaves foreground.
    } on MissingPluginException {
      // An unsupported platform has no request to cancel.
    }
  }
}
