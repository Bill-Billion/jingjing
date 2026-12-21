package com.jingjingshangri.jingjingshangri_app

import android.app.Activity
import android.content.pm.ApplicationInfo
import com.alipay.sdk.app.EnvUtils
import com.alipay.sdk.app.PayTask
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel
import java.util.concurrent.Executors

internal class AlipaySandbox(
    private val activity: Activity,
    messenger: BinaryMessenger,
) {
    private val trial = BuildConfig.ALIPAY_CONTROLLED_TRIAL
    private val channel = MethodChannel(messenger,
        if (trial) "jingjing/trade/alipay_trial" else "jingjing/trade/alipay_sandbox")
    private val unavailable = if (trial) "ALIPAY_UNAVAILABLE" else "SANDBOX_UNAVAILABLE"
    private val worker = Executors.newSingleThreadExecutor()
    private var inFlight = false
    private var disposed = false

    init {
        channel.setMethodCallHandler { call, result ->
            val debug = (activity.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
            val enabled = !disposed && if (trial) {
                !debug && activity.packageName == "com.jingjingshangri.jingjingshangri_app"
            } else {
                debug && activity.packageName.endsWith(".alipaysandbox")
            }
            if (call.method == "isAvailable") {
                result.success(enabled && !activity.isFinishing)
                return@setMethodCallHandler
            }
            if (call.method != "pay") {
                result.notImplemented()
                return@setMethodCallHandler
            }
            if (!enabled || inFlight) {
                result.error(unavailable, null, null)
                return@setMethodCallHandler
            }
            val order = call.argument<String>("order_string")
            if (order.isNullOrBlank() || order.length > 16384 || activity.isFinishing) {
                result.error(unavailable, null, null)
                return@setMethodCallHandler
            }
            inFlight = true
            worker.execute {
                val returned = try {
                    EnvUtils.setEnv(if (trial) EnvUtils.EnvEnum.ONLINE else EnvUtils.EnvEnum.SANDBOX)
                    PayTask(activity).payV2(order, true)
                    true
                } catch (_: Exception) {
                    false
                }
                activity.runOnUiThread {
                    inFlight = false
                    // The result of the SDK never sets financial state.
                    if (!disposed) result.success(returned)
                }
            }
        }
    }

    fun dispose() {
        disposed = true
        channel.setMethodCallHandler(null)
        worker.shutdown()
    }
}
