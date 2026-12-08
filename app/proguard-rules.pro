# Keep readable line numbers in release crash traces.
-keepattributes SourceFile,LineNumberTable

# kotlinx.serialization (R8 full mode safety for @Serializable models & serializers).
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt

-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}

-keep,includedescriptorclasses class xyz.cdr.builderlauncher.**$$serializer { *; }
-keepclassmembers class xyz.cdr.builderlauncher.** {
    *** Companion;
}
-keepclasseswithmembers class xyz.cdr.builderlauncher.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# Preserve enum values() / valueOf() for preferences and vault persistence.
-keepclassmembers enum xyz.cdr.builderlauncher.** {
    public static **[] values();
    public static ** valueOf(java.lang.String);
}
