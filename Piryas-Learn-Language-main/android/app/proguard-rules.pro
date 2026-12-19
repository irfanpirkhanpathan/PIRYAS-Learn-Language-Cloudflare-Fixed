# Keep Capacitor native plugins and PlayBillingPlugin bridge methods intact under R8
-keep @com.getcapacitor.annotation.CapacitorPlugin public class * { *; }
-keep class com.piryas.learn.PlayBillingPlugin { *; }
-keep class * extends com.getcapacitor.Plugin { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
}

# Google Play Billing Library 7.1.1 keep rules
-keep class com.android.billingclient.** { *; }
-dontwarn com.android.billingclient.**
