package com.jingjingshangri.jingjingshangri_app

import android.app.Activity

@Suppress("UNUSED_PARAMETER")
internal object NativeIdentityCapture {
    val available = false

    fun start(activity: Activity, access: String, secret: String, sts: String,
              token: String, config: String, done: (Boolean) -> Unit) = done(false)
}
