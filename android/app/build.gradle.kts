plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "online.gen3ia.live"
    compileSdk = 34

    defaultConfig {
        applicationId = "online.gen3ia.live"
        minSdk = 30            // Android 11+ (exigence mission)
        targetSdk = 34
        versionCode = 1
        versionName = "1.0-live-bridge"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    // WebRTC natif (fork Stream de libwebrtc, artefact Maven Central maintenu ;
    // l'encodeur vidéo matériel passe par MediaCodec H.264 en interne).
    implementation("io.getstream:stream-webrtc-android:1.1.3")
    // WebSocket de signalisation + HTTP (OkHttp 4, artefact stable).
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // Coroutines (boucle de capture et reconnexion).
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.lifecycle:lifecycle-service:2.8.4")
}
