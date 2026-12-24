import java.security.MessageDigest
import java.security.KeyStore
import java.util.Properties
import java.io.FileInputStream

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// 正式包只使用正式证书；无证书时输出未签名包，绝不回退调试签名。
val keystoreProperties = Properties()
val worktreeRoot = rootProject.projectDir.resolve("../../../..").canonicalFile.toPath()
val alipayTrialSdk = providers.gradleProperty("alipayControlledTrial").orNull == "true"
val keystorePropertiesFile = if (alipayTrialSdk) {
    val settingsPath = providers.gradleProperty("alipayReleaseProperties").orNull
        ?: error("Controlled trial needs external release signing configuration")
    val settingsFile = file(settingsPath).canonicalFile
    require(!settingsFile.toPath().startsWith(worktreeRoot))
    settingsFile
} else rootProject.file("key.properties")
val hasReleaseKeystore = keystorePropertiesFile.exists()
if (hasReleaseKeystore) {
    FileInputStream(keystorePropertiesFile).use { keystoreProperties.load(it) }
    if (alipayTrialSdk) {
        val archive = file(keystoreProperties.getProperty("storeFile")).canonicalFile
        require(!archive.toPath().startsWith(worktreeRoot))
        val store = KeyStore.getInstance("PKCS12")
        archive.inputStream().use { store.load(it, keystoreProperties.getProperty("storePassword").toCharArray()) }
        val alias = keystoreProperties.getProperty("keyAlias")
        require(store.isKeyEntry(alias))
        val fingerprint = MessageDigest.getInstance("SHA-256").digest(store.getCertificate(alias).encoded)
            .joinToString("") { "%02X".format(it) }
        require(fingerprint == keystoreProperties.getProperty("approvedCertificateSha256")) {
            "Signing certificate does not match the registered application"
        }
    }
}

val nativeIdentitySdk = providers.gradleProperty("pm04NativeIdentitySdk").orNull?.let(::file)
nativeIdentitySdk?.let { aar ->
    require(aar.isFile) { "pm04NativeIdentitySdk must point to the official Android 3.5.0 AAR" }
    val digest = MessageDigest.getInstance("SHA-256").digest(aar.readBytes())
        .joinToString("") { "%02x".format(it) }
    require(digest == "00faecfd7733aa2456353361b9b93a1a76704bba3d5879c394d063385a69bc47") {
        "Unexpected PM04 native identity AAR checksum"
    }
}

val alipaySandboxSdk = providers.gradleProperty("alipayAppSandbox").orNull == "true"

// No default release variant has the payment SDK. A trial requires explicit
// release signing and a separate Dart opt-in. It never falls back to debug.
require(!alipayTrialSdk || (!alipaySandboxSdk && hasReleaseKeystore)) {
    "Controlled Alipay trial requires release signing and no sandbox"
}

androidComponents {
    beforeVariants(selector().all()) { variant ->
        if (alipaySandboxSdk && variant.buildType != "debug") variant.enable = false
        if (alipayTrialSdk && variant.buildType != "release") variant.enable = false
    }
}

android {
    sourceSets["main"].java.srcDir(
        if (alipaySandboxSdk || alipayTrialSdk) "src/alipaySandbox/kotlin" else "src/noAlipaySandbox/kotlin"
    )
    sourceSets["main"].java.srcDir(
        if (nativeIdentitySdk == null) "src/noNativeIdentity/kotlin" else "src/nativeIdentity/kotlin"
    )

    namespace = "com.jingjingshangri.jingjingshangri_app"
    compileSdk = 36
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures { buildConfig = true }
    defaultConfig {
        buildConfigField("boolean", "ALIPAY_CONTROLLED_TRIAL", alipayTrialSdk.toString())
        applicationId = "com.jingjingshangri.jingjingshangri_app"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                keyAlias = keystoreProperties["keyAlias"] as String
                keyPassword = keystoreProperties["keyPassword"] as String
                if (alipayTrialSdk) storeType = "PKCS12"
                storeFile = file(keystoreProperties["storeFile"] as String)
                storePassword = keystoreProperties["storePassword"] as String
            }
        }
    }

    buildTypes {
        debug {
            // Opt-in joint test package; keep existing installed/offline App intact.
            if (alipaySandboxSdk) {
                applicationIdSuffix = ".alipaysandbox"
            } else if (nativeIdentitySdk != null) {
                applicationIdSuffix = ".nativeidentity"
            } else if (providers.gradleProperty("pm03Isolated").orNull == "true") {
                applicationIdSuffix = ".pm03joint"
            }
        }
        release {
            // 本地模拟器使用 debug；release 无正式证书时保持未签名。
            signingConfig = if (hasReleaseKeystore) {
                signingConfigs.getByName("release")
            } else {
                null
            }
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
        allWarningsAsErrors = false
    }
}

flutter {
    source = "../.."
}

dependencies {
    if (alipayTrialSdk) releaseImplementation("com.alipay.sdk:alipaysdk-android:15.8.43")
    if (alipaySandboxSdk) debugImplementation("com.alipay.sdk:alipaysdk-android:15.8.43")
    nativeIdentitySdk?.let { aar ->
        implementation(files(aar))
        implementation("androidx.constraintlayout:constraintlayout:2.1.4")
        implementation("androidx.window:window-java:1.1.0")
        implementation("androidx.appcompat:appcompat:1.7.1")
        implementation("com.squareup.okhttp3:okhttp:4.12.0")
        implementation("com.amazonaws:aws-android-sdk-s3:2.12.7")
        implementation("org.bouncycastle:bcprov-jdk15to18:1.70")
        implementation("org.bouncycastle:bcpkix-jdk15to18:1.70")
    }
}
