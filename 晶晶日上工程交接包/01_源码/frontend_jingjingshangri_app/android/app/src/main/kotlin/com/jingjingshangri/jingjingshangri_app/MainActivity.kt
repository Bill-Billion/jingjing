package com.jingjingshangri.jingjingshangri_app

import android.content.Intent
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine

class MainActivity : FlutterActivity() {
    private var portraitJpeg: PortraitJpeg? = null
    private var privateDocument: PrivateDocument? = null
    private var nativeIdentity: NativeIdentityBridge? = null
    private var auditionLocation: AuditionLocation? = null
    private var alipaySandbox: AlipaySandbox? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        nativeIdentity = NativeIdentityBridge(this, flutterEngine.dartExecutor.binaryMessenger)
        portraitJpeg = PortraitJpeg(flutterEngine.dartExecutor.binaryMessenger)
        privateDocument = PrivateDocument(this, flutterEngine.dartExecutor.binaryMessenger)
        auditionLocation = AuditionLocation(this, flutterEngine.dartExecutor.binaryMessenger)
        alipaySandbox = AlipaySandbox(this, flutterEngine.dartExecutor.binaryMessenger)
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
        nativeIdentity?.dispose()
        nativeIdentity = null
        portraitJpeg?.dispose()
        portraitJpeg = null
        privateDocument?.dispose()
        privateDocument = null
        auditionLocation?.dispose()
        auditionLocation = null
        alipaySandbox?.dispose()
        alipaySandbox = null
        super.cleanUpFlutterEngine(flutterEngine)
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == PrivateDocument.REQUEST_CODE) {
            privateDocument?.onResult(resultCode, data)
        }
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
