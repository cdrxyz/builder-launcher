package xyz.cdr.builderlauncher.apps

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.graphics.drawable.Drawable
import android.net.Uri
import android.provider.Settings
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.core.content.ContextCompat
import androidx.core.graphics.drawable.toBitmap
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

data class LaunchableApp(
    val label: String,
    val packageName: String,
    val activityName: String,
)

class InstalledApps(context: Context) {
    private val appContext = context.applicationContext

    val version: StateFlow<Int> get() = cacheVersion

    init {
        ensurePackageReceiver(appContext)
        if (cached == null) {
            refreshAsync()
        }
    }

    fun all(): List<LaunchableApp> {
        cached?.let { return it }
        return refresh()
    }

    fun refresh(): List<LaunchableApp> = queryAndStore(appContext)

    fun refreshAsync(onDone: (() -> Unit)? = null) {
        ioExecutor.execute {
            runCatching { queryAndStore(appContext) }
            onDone?.invoke()
        }
    }

    fun search(query: String): List<LaunchableApp> = AppSearch.filter(all(), query)

    fun launch(app: LaunchableApp) {
        val intent = Intent(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .setClassName(app.packageName, app.activityName)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { appContext.startActivity(intent) }
    }

    fun icon(app: LaunchableApp): Drawable? =
        runCatching { appContext.packageManager.getApplicationIcon(app.packageName) }.getOrNull()

    fun iconBitmap(app: LaunchableApp): ImageBitmap? = iconBitmap(app.packageName)

    fun iconBitmap(packageName: String): ImageBitmap? {
        iconCache.get(packageName)?.let { return it }
        val bmp = runCatching {
            appContext.packageManager.getApplicationIcon(packageName)
                .toBitmap(width = ICON_PX, height = ICON_PX)
                .asImageBitmap()
        }.getOrNull() ?: return null
        iconCache.put(packageName, bmp)
        return bmp
    }

    fun openInfo(app: LaunchableApp) {
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
            .setData(Uri.fromParts("package", app.packageName, null))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { appContext.startActivity(intent) }
    }

    fun uninstall(app: LaunchableApp) {
        val intent = Intent(Intent.ACTION_DELETE)
            .setData(Uri.parse("package:${app.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { appContext.startActivity(intent) }
    }

    companion object {
        private const val ICON_PX = 84
        private val iconCache = LruCache<String, ImageBitmap>(96)
        @Volatile
        private var cached: List<LaunchableApp>? = null
        private val _version = MutableStateFlow(0)
        private val cacheVersion: StateFlow<Int> = _version.asStateFlow()
        private val receiverRegistered = AtomicBoolean(false)
        private val ioExecutor = Executors.newSingleThreadExecutor { runnable ->
            Thread(runnable, "installed-apps").apply { isDaemon = true }
        }

        private fun queryAndStore(appContext: Context): List<LaunchableApp> {
            val pm = appContext.packageManager
            val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            val flags = PackageManager.MATCH_ALL
            val resolved: List<ResolveInfo> = runCatching {
                pm.queryIntentActivities(intent, flags)
            }.getOrDefault(emptyList())
            val list = resolved.mapNotNull { info ->
                val activity = info.activityInfo ?: return@mapNotNull null
                if (activity.packageName == appContext.packageName) return@mapNotNull null
                LaunchableApp(
                    label = info.loadLabel(pm).toString(),
                    packageName = activity.packageName,
                    activityName = activity.name,
                )
            }.sortedBy { it.label.lowercase() }
            cached = list
            iconCache.evictAll()
            _version.value = _version.value + 1
            return list
        }

        private fun ensurePackageReceiver(appContext: Context) {
            if (!receiverRegistered.compareAndSet(false, true)) return
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_PACKAGE_ADDED)
                addAction(Intent.ACTION_PACKAGE_REMOVED)
                addAction(Intent.ACTION_PACKAGE_CHANGED)
                addAction(Intent.ACTION_PACKAGE_REPLACED)
                addDataScheme("package")
            }
            val receiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context, intent: Intent) {
                    ioExecutor.execute {
                        runCatching { queryAndStore(appContext) }
                    }
                }
            }
            runCatching {
                ContextCompat.registerReceiver(
                    appContext,
                    receiver,
                    filter,
                    ContextCompat.RECEIVER_EXPORTED,
                )
            }.onFailure {
                receiverRegistered.set(false)
            }
        }
    }
}
