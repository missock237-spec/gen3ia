# GEN3IA LIVE — règles ProGuard : conserver le binding JNI de libwebrtc.
-keep class org.webrtc.** { *; }
-dontwarn org.webrtc.**
