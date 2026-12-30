plugins {
    alias(libs.plugins.android.application)
}

/** The version of the whole project (root package.json), kept by release-please. */
val projectVersion: String =
    Regex("\"version\":\\s*\"(\\d+\\.\\d+\\.\\d+)\"")
        .find(providers.fileContents(layout.projectDirectory.file("../../../package.json")).asText.get())!!
        .groupValues[1]

/** Release signing, from the environment: without all three the release APK is unsigned. */
fun signingValue(name: String): String? = providers.environmentVariable(name).orNull?.takeIf { it.isNotEmpty() }

val keystoreFile = signingValue("ANDROID_KEYSTORE_FILE")
val keystorePassword = signingValue("ANDROID_KEYSTORE_PASSWORD")
val signingKeyAlias = signingValue("ANDROID_KEY_ALIAS")

android {
    namespace = "io.github.ivanerricis.easysend"
    compileSdk = 37

    defaultConfig {
        applicationId = "io.github.ivanerricis.easysend"
        minSdk = 29
        targetSdk = 37
        versionName = projectVersion
        // 1.2.3 is 10203: it grows with every release.
        versionCode = projectVersion.split(".").fold(0) { code, part -> code * 100 + part.toInt() }
    }

    signingConfigs {
        if (keystoreFile != null && keystorePassword != null && signingKeyAlias != null) {
            create("release") {
                storeFile = file(keystoreFile)
                storePassword = keystorePassword
                keyAlias = signingKeyAlias
                // One password for the store and the key, as PKCS12 wants.
                keyPassword = keystorePassword
            }
        }
    }

    buildTypes {
        debug {
            // For the tests: a debug build could not install a release anyway, whose signature is another.
            buildConfigField("String", "RELEASES_URL", "\"http://localhost:18099/releases\"")
        }
        release {
            buildConfigField("String", "RELEASES_URL", "\"https://github.com/ivanerricis/easysend/releases\"")
            signingConfig = signingConfigs.findByName("release")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
    }

    lint {
        warningsAsErrors = true
        // New library versions arrive with Dependabot.
        disable += setOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion", "OldTargetApi")
    }
}

dependencies {
    implementation(project(":engine"))
    implementation(libs.androidx.activity)
    implementation(libs.androidx.webkit)
    implementation(libs.okhttp)
    testImplementation(libs.junit)
    testImplementation(libs.mockwebserver)
    // Android's own org.json is only a stub in unit tests.
    testImplementation(libs.json)
}
