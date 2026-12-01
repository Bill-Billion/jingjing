package com.jingjingshangri.jingjingshangri_app

import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine

class MainActivity : FlutterActivity() {
    private var auditionLocation: AuditionLocation? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        auditionLocation = AuditionLocation(this, flutterEngine.dartExecutor.binaryMessenger)
    }

    override fun onPostResume() {
        super.onPostResume()
        auditionLocation?.resume()
    }

    override fun onPause() {
        auditionLocation?.pause()
        super.onPause()
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        auditionLocation?.dispose()
        auditionLocation = null
        super.cleanUpFlutterEngine(flutterEngine)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == AuditionLocation.PERMISSION_REQUEST) {
            auditionLocation?.permissionResult()
        }
    }
}
