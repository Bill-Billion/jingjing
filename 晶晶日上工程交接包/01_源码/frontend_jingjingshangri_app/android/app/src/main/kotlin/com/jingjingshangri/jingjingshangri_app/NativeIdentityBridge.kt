package com.jingjingshangri.jingjingshangri_app

import android.app.Activity
import android.view.WindowManager
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel

internal class NativeIdentityBridge(private val activity: Activity, messenger: BinaryMessenger) {
    private val channel = MethodChannel(messenger, "jingjingshangri/native_identity")
    private var pending: MethodChannel.Result? = null
    private var addedSecureFlag = false

    init {
        channel.setMethodCallHandler { call, result ->
            when (call.method) {
                "available" -> result.success(NativeIdentityCapture.available)
                "protect" -> {
                    protect(call.arguments == true)
                    result.success(null)
                }
                "capture" -> {
                    if (!NativeIdentityCapture.available || pending != null) {
                        result.error("NATIVE_IDENTITY_NOT_AVAILABLE", null, null)
                        return@setMethodCallHandler
                    }
                    val args = listOf("access_key", "secret_key", "session_token", "token", "client_config")
                        .map { call.argument<String>(it) }
                    if (args.take(4).any { it.isNullOrBlank() } || args[4] == null) {
                        result.error("NATIVE_IDENTITY_INVALID_SESSION", null, null)
                        return@setMethodCallHandler
                    }
                    pending = result
                    try {
                        NativeIdentityCapture.start(activity, args[0]!!, args[1]!!, args[2]!!, args[3]!!, args[4]!!) {
                            if (pending === result) {
                                pending = null
                                result.success(it)
                            }
                        }
                    } catch (_: RuntimeException) {
                        pending = null
                        result.error("NATIVE_IDENTITY_SDK_UNAVAILABLE", null, null)
                    } catch (_: LinkageError) {
                        pending = null
                        result.error("NATIVE_IDENTITY_SDK_UNAVAILABLE", null, null)
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun protect(enable: Boolean) {
        val flag = WindowManager.LayoutParams.FLAG_SECURE
        if (enable && activity.window.attributes.flags and flag == 0) {
            activity.window.addFlags(flag)
            addedSecureFlag = true
        } else if (!enable && addedSecureFlag) {
            activity.window.clearFlags(flag)
            addedSecureFlag = false
        }
    }

    fun dispose() {
        pending = null
        protect(false)
        channel.setMethodCallHandler(null)
    }
}
