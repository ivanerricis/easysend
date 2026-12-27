plugins {
    alias(libs.plugins.android.application)
}

/** The version of the whole project (root package.json), kept by release-please. */
val projectVersion: String =
    Regex("\"version\":\\s*\"(\\d+\\.\\d+\\.\\d+)\"")
        .find(providers.fileContents(layout.projectDirectory.file("../../../package.json")).asText.get())!!
        .groupValues[1]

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

    buildTypes {
        release {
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
    // Android's own org.json is only a stub in unit tests.
    testImplementation(libs.json)
}
