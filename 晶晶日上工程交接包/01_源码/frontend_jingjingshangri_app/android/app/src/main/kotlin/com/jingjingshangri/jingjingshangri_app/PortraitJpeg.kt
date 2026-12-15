package com.jingjingshangri.jingjingshangri_app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.ExifInterface
import android.os.Build
import android.os.Handler
import android.os.Looper
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal class PortraitJpeg(messenger: BinaryMessenger) {
    private val channel = MethodChannel(messenger, "jingjingshangri/portrait_jpeg")
    private val executor = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    init {
        channel.setMethodCallHandler { call, result ->
            if (call.method != "encode") {
                result.notImplemented()
                return@setMethodCallHandler
            }
            val bytes = call.argument<ByteArray>("bytes")
            val media = call.argument<String>("media")
            if (bytes == null || bytes.isEmpty() || bytes.size > 20 * 1024 * 1024) {
                result.error("PORTRAIT_SOURCE_SIZE", null, null)
                return@setMethodCallHandler
            }
            executor.execute {
                try {
                    val jpeg = encode(bytes)
                    main.post { result.success(jpeg) }
                } catch (failure: PortraitFailure) {
                    main.post { result.error(failure.code, null, null) }
                } catch (_: Exception) {
                    val code = if (media == "image/heic") "PORTRAIT_HEIC_UNAVAILABLE" else "PORTRAIT_DECODE_FAILED"
                    main.post { result.error(code, null, null) }
                }
            }
        }
    }

    private class PortraitFailure(val code: String) : Exception()

    private fun dimensions(width: Int, height: Int): Pair<Int, Int> {
        if (width !in 1..16384 || height !in 1..16384 || width.toLong() * height > 64_000_000) {
            throw PortraitFailure("PORTRAIT_SOURCE_DIMENSIONS")
        }
        val scale = min(1.0, 3072.0 / max(width, height))
        return max(1, (width * scale).roundToInt()) to max(1, (height * scale).roundToInt())
    }

    private fun decodeLegacy(bytes: ByteArray): Bitmap {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth < 1 || bounds.outHeight < 1) {
            throw IllegalArgumentException("Invalid source")
        }
        val (width, height) = dimensions(bounds.outWidth, bounds.outHeight)
        val options = BitmapFactory.Options().apply {
            inSampleSize = 1
            while (max(bounds.outWidth, bounds.outHeight) / (inSampleSize * 2) >= 3072) {
                inSampleSize *= 2
            }
        }
        val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
            ?: throw IllegalArgumentException("Invalid source")
        val scaled = Bitmap.createScaledBitmap(decoded, width, height, true)
        if (scaled !== decoded) decoded.recycle()
        val orientation = try {
            ExifInterface(ByteArrayInputStream(bytes)).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1)
        } catch (_: java.io.IOException) {
            1
        }
        val transform = Matrix()
        when (orientation) {
            2 -> transform.setScale(-1f, 1f)
            3 -> transform.setRotate(180f)
            4 -> transform.setScale(1f, -1f)
            5 -> { transform.setRotate(90f); transform.postScale(-1f, 1f) }
            6 -> transform.setRotate(90f)
            7 -> { transform.setRotate(270f); transform.postScale(-1f, 1f) }
            8 -> transform.setRotate(270f)
        }
        val oriented = Bitmap.createBitmap(scaled, 0, 0, width, height, transform, true)
        if (oriented !== scaled) scaled.recycle()
        return oriented
    }

    private fun encode(bytes: ByteArray): ByteArray {
        val decoded = if (Build.VERSION.SDK_INT >= 28) {
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, info, _ ->
                val (width, height) = dimensions(info.size.width, info.size.height)
                decoder.setTargetSize(width, height)
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
        } else {
            decodeLegacy(bytes)
        }
        val flat = Bitmap.createBitmap(decoded.width, decoded.height, Bitmap.Config.ARGB_8888)
        try {
            Canvas(flat).apply {
                drawColor(Color.WHITE)
                drawBitmap(decoded, 0f, 0f, null)
            }
            val output = ByteArrayOutputStream()
            for (quality in intArrayOf(92, 82, 70, 55)) {
                output.reset()
                if (flat.compress(Bitmap.CompressFormat.JPEG, quality, output) &&
                    output.size() in 1..(8 * 1024 * 1024)) {
                    return output.toByteArray()
                }
            }
        } finally {
            flat.recycle()
            decoded.recycle()
        }
        throw PortraitFailure("PORTRAIT_JPEG_OUTPUT")
    }

    fun dispose() {
        channel.setMethodCallHandler(null)
        executor.shutdown()
    }
}
