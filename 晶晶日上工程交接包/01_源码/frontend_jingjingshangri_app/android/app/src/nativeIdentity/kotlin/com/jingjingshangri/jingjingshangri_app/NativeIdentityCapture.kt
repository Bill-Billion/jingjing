package com.jingjingshangri.jingjingshangri_app

import android.app.Activity
import android.os.Build
import com.bytedance.labcv.bytedcertsdk.manager.BytedFaceLiveManager
import com.bytedance.labcv.bytedcertsdk.model.CertConfigV2

internal object NativeIdentityCapture {
    val available: Boolean get() = Build.SUPPORTED_ABIS.any { it == "arm64-v8a" || it == "armeabi-v7a" }

    fun start(activity: Activity, access: String, secret: String, sts: String,
              token: String, config: String, done: (Boolean) -> Unit) {
        val sdk = BytedFaceLiveManager.getInstance()
        sdk.setSignAccessKeySecretAccessKey(activity.applicationContext, sts, access, secret, 1) {
            activity.runOnUiThread {
                if (activity.isFinishing || activity.isDestroyed) {
                    done(false)
                } else {
                    try {
                        sdk.startFaceCert(activity, CertConfigV2(true, 1, false), token, config) { code, _, _ ->
                            activity.runOnUiThread { done(code == 0) }
                        }
                    } catch (_: RuntimeException) {
                        done(false)
                    } catch (_: LinkageError) {
                        done(false)
                    }
                }
            }
        }
    }
}
