package com.jingjingshangri.jingjingshangri_app

import android.app.Activity
import android.content.Intent
import android.net.Uri
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.util.concurrent.Executors

internal class PrivateDocument(private val activity: Activity, messenger: BinaryMessenger) {
    private val channel = MethodChannel(messenger, "jingjingshangri/private_document")
    private val executor = Executors.newSingleThreadExecutor()
    private var selected: Uri? = null
    private var selection: MethodChannel.Result? = null

    init {
        channel.setMethodCallHandler { call, result ->
            when (call.method) {
                "choose" -> {
                    val name = call.argument<String>("name")
                    if (selection != null || name == null || !name.matches(Regex("[a-fA-F0-9-]{36}\\.mp4"))) {
                        result.error("INVALID_DOCUMENT", "无法打开文件保存位置。", null)
                    } else {
                        selected = null
                        selection = result
                        try {
                            activity.startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                                addCategory(Intent.CATEGORY_OPENABLE)
                                type = "video/mp4"
                                putExtra(Intent.EXTRA_TITLE, name)
                            }, REQUEST_CODE)
                        } catch (_: Exception) {
                            selection = null
                            result.error("DOCUMENT_CHOOSER_UNAVAILABLE", "无法打开文件保存位置。", null)
                        }
                    }
                }
                "copy" -> {
                    val target = selected
                    selected = null
                    val source = call.argument<String>("path")?.let { File(it).canonicalFile }
                    if (target == null || source == null || !source.isFile ||
                        source.name != "preview.mp4" ||
                        source.parentFile?.name?.startsWith("jingjing-private-preview-") != true ||
                        !source.path.startsWith(activity.cacheDir.canonicalPath + File.separator)) {
                        result.error("PRIVATE_DOCUMENT_UNAVAILABLE", "受控文件或保存位置失效。", null)
                    } else {
                        executor.execute {
                            try {
                                val output = activity.contentResolver.openOutputStream(target, "w")
                                    ?: throw IllegalStateException()
                                output.use { stream -> source.inputStream().use { it.copyTo(stream, 1024 * 1024) } }
                                activity.runOnUiThread { result.success(true) }
                            } catch (_: Exception) {
                                activity.runOnUiThread { result.error("DOCUMENT_WRITE_FAILED", "保存未完成。", null) }
                            }
                        }
                    }
                }
                "forget" -> {
                    selected = null
                    result.success(null)
                }
                else -> result.notImplemented()
            }
        }
    }

    fun onResult(resultCode: Int, data: Intent?) {
        selected = if (resultCode == Activity.RESULT_OK) data?.data else null
        selection?.success(selected != null)
        selection = null
    }

    fun dispose() {
        selection?.success(false)
        selection = null
        selected = null
        channel.setMethodCallHandler(null)
        executor.shutdown()
    }

    companion object {
        const val REQUEST_CODE = 43218
    }
}
