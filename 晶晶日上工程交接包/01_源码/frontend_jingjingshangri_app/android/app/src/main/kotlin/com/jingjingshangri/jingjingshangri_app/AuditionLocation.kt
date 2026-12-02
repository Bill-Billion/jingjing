package com.jingjingshangri.jingjingshangri_app

import android.Manifest
import android.app.AppOpsManager
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel
import kotlin.math.abs
import kotlin.math.roundToInt

internal class AuditionLocation(private val activity: MainActivity, messenger: BinaryMessenger) {
    companion object {
        const val PERMISSION_REQUEST = 4871
        private const val SAMPLE_TIMEOUT_MS = 12_000L
    }

    private val channel = MethodChannel(messenger, "jingjingshangri/audition_location")
    private val manager = activity.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
    private val main = Handler(Looper.getMainLooper())
    private var foreground = false
    private var permissionPending = false
    private var pending: MethodChannel.Result? = null
    private var listener: LocationListener? = null
    private val timeout = Runnable { complete() }

    init {
        channel.setMethodCallHandler { call, result ->
            when (call.method) {
                "available" -> result.success(available())
                "acquire" -> acquire(result)
                "cancel" -> {
                    complete()
                    result.success(null)
                }
                else -> result.notImplemented()
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun permitted(): Boolean {
        val permission = Manifest.permission.ACCESS_COARSE_LOCATION
        if (activity.checkPermission(permission, Process.myPid(), Process.myUid()) !=
            PackageManager.PERMISSION_GRANTED
        ) return false
        if (Build.VERSION.SDK_INT < 23) return true
        val appOps = activity.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager ?: return false
        return try {
            val mode = appOps.checkOpNoThrow(AppOpsManager.OPSTR_COARSE_LOCATION, Process.myUid(), activity.packageName)
            mode == AppOpsManager.MODE_ALLOWED ||
                mode == AppOpsManager.MODE_DEFAULT ||
                (Build.VERSION.SDK_INT >= 29 && mode == AppOpsManager.MODE_FOREGROUND && foreground)
        } catch (_: RuntimeException) {
            false
        }
    }

    private fun providers(): List<String> {
        val source = manager ?: return emptyList()
        return try {
            if (Build.VERSION.SDK_INT >= 28 && !source.isLocationEnabled) return emptyList()
            val coarseProviders = if (Build.VERSION.SDK_INT >= 31) {
                listOf(LocationManager.FUSED_PROVIDER, LocationManager.NETWORK_PROVIDER)
            } else {
                listOf(LocationManager.NETWORK_PROVIDER)
            }
            coarseProviders.filter { source.isProviderEnabled(it) }
        } catch (_: RuntimeException) {
            emptyList()
        }
    }

    private fun available(): Boolean = foreground && permitted() && providers().isNotEmpty()

    private fun acquire(result: MethodChannel.Result) {
        if (!foreground || pending != null || permissionPending || providers().isEmpty()) {
            result.success(null)
            return
        }
        pending = result
        if (permitted()) {
            sample()
        } else if (Build.VERSION.SDK_INT >= 23) {
            try {
                permissionPending = true
                activity.requestPermissions(arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION), PERMISSION_REQUEST)
            } catch (_: RuntimeException) {
                permissionPending = false
                complete()
            }
        } else {
            complete()
        }
    }

    fun permissionResult() {
        permissionPending = false
        // Permission results can precede the activity's onPostResume.
        if (foreground) sample()
    }

    fun resume() {
        foreground = true
        sample()
    }

    fun pause() {
        foreground = false
        if (listener != null) complete()
    }

    @Suppress("DEPRECATION")
    private fun sample() {
        if (!foreground || permissionPending || pending == null || listener != null) return
        val source = manager
        if (source == null || !permitted()) {
            complete()
            return
        }
        val request = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                if (listener !== this) return
                complete(if (available()) quantize(location.latitude, location.longitude) else null)
            }

            override fun onProviderDisabled(provider: String) {
                if (listener === this && !available()) complete()
            }

            override fun onProviderEnabled(provider: String) = Unit
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
        }
        listener = request
        var registered = false
        for (provider in providers()) {
            try {
                source.requestLocationUpdates(provider, 0L, 0f, request, Looper.getMainLooper())
                registered = true
                break
            } catch (_: RuntimeException) {
                // Providers can disappear or permission can change between check and registration.
            }
        }
        if (registered) main.postDelayed(timeout, SAMPLE_TIMEOUT_MS) else complete()
    }

    private fun complete(grid: Map<String, Int>? = null) {
        main.removeCallbacks(timeout)
        val request = listener
        listener = null
        if (request != null) {
            try {
                manager?.removeUpdates(request)
            } catch (_: RuntimeException) {
                // Any late platform callback is ignored after clearing listener.
            }
        }
        val result = pending
        pending = null
        result?.success(grid)
    }

    fun dispose() {
        complete()
        channel.setMethodCallHandler(null)
    }

    private fun quantize(latitude: Double, longitude: Double): Map<String, Int>? {
        if (latitude !in -90.0..90.0 || longitude !in -180.0..180.0) return null
        val lat = (latitude * 100).roundToInt()
        val lng = (longitude * 100).roundToInt()
        return mapOf(
            "latitude_grid" to lat,
            "longitude_grid" to when {
                abs(lat) == 9000 -> 0
                lng == 18000 -> -18000
                else -> lng
            },
        )
    }
}
