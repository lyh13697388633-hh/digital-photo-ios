package expo.modules.wifiscan

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.location.LocationManager
import android.net.wifi.WifiManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class WifiScanModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("WifiScan")

    Function("isLocationEnabled") {
      val lm = appContext.reactContext?.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
      lm?.isLocationEnabled == true
    }

    AsyncFunction("scanAsync") {
      scan()
    }
  }

  private fun scan(): List<Map<String, Any?>> {
    val ctx = appContext.reactContext ?: return emptyList()
    val app = ctx.applicationContext
    val wifi = app.getSystemService(Context.WIFI_SERVICE) as? WifiManager ?: return emptyList()
    if (!wifi.isWifiEnabled) return emptyList()

    val latch = CountDownLatch(1)
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(context: Context?, intent: Intent?) {
        latch.countDown()
      }
    }
    val filter = IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      app.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      app.registerReceiver(receiver, filter)
    }
    try {
      runCatching { wifi.startScan() }
      latch.await(6, TimeUnit.SECONDS)
    } finally {
      runCatching { app.unregisterReceiver(receiver) }
    }

    val connected = runCatching { wifi.connectionInfo?.ssid?.removeSurrounding("\"") }.getOrNull()
    return wifi.scanResults
      .filter { !it.SSID.isNullOrBlank() }
      .groupBy { it.SSID }
      .mapNotNull { (_, rs) -> rs.maxByOrNull { it.level } }
      .sortedByDescending { it.level }
      .map { r ->
        mapOf(
          "ssid" to r.SSID,
          "rssi" to r.level,
          "connected" to (r.SSID == connected),
        )
      }
  }
}
