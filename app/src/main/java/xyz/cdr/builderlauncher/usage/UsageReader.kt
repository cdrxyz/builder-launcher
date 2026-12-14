package xyz.cdr.builderlauncher.usage

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Process
import android.provider.Settings
import java.time.Instant
import java.time.ZoneId

class UsageReader(private val context: Context) {
    fun granted(): Boolean {
        val ops = context.getSystemService(AppOpsManager::class.java) ?: return false
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ops.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName,
            )
        } else {
            @Suppress("DEPRECATION")
            ops.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName,
            )
        }
        return mode == AppOpsManager.MODE_ALLOWED
    }

    fun settingsIntent(): Intent =
        Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    fun load(
        store: UsageStore,
        period: UsagePeriod,
        nowMs: Long = System.currentTimeMillis(),
        zone: ZoneId = ZoneId.systemDefault(),
    ): UsageSnapshot {
        if (!granted()) {
            return Usage.build(emptyList(), emptyMap(), period, granted = false, zone = zone)
        }
        val usm = context.getSystemService(UsageStatsManager::class.java)
            ?: return Usage.build(emptyList(), emptyMap(), period, granted = false, zone = zone)
        val overrides = store.overrides()
        val labels = HashMap<String, String>()
        return when (period) {
            UsagePeriod.W1 -> {
                val (prevStart, prevEnd) = previousWeekRange(nowMs, zone)
                val previous = readBucket(usm, prevStart, prevEnd, labels, pickupsOverride = 0)
                Usage.build(
                    rawDays = buckets(usm, nowMs, Usage.DAYS, zone, labels),
                    overrides = overrides,
                    period = period,
                    granted = true,
                    zone = zone,
                    previousMs = Usage.totalOf(previous),
                )
            }
            UsagePeriod.M1 -> Usage.build(
                rawDays = buckets(usm, nowMs, Usage.MONTH_DAYS, zone, labels),
                overrides = overrides,
                period = period,
                granted = true,
                zone = zone,
            )
        }
    }

    fun loadToday(
        store: UsageStore,
        nowMs: Long = System.currentTimeMillis(),
        zone: ZoneId = ZoneId.systemDefault(),
    ): UsageToday {
        if (!granted()) return Usage.todayOf(UsageRawDay(0L, emptyList()), emptyMap(), granted = false)
        val usm = context.getSystemService(UsageStatsManager::class.java)
            ?: return Usage.todayOf(UsageRawDay(0L, emptyList()), emptyMap(), granted = false)
        val start = InstantDay.start(nowMs, zone)
        val end = nowMs.coerceAtLeast(start)
        val overrides = store.overrides()
        val currentHour = Instant.ofEpochMilli(end).atZone(zone).hour
        val (dots, todayPickups) = hourlyDotsAndPickups(usm, start, end, currentHour, overrides)
        return Usage.todayOf(
            readBucket(usm, start, end, HashMap(), pickupsOverride = todayPickups),
            overrides,
            granted = true,
            hourlyDots = dots,
        )
    }

    private fun hourlyDotsAndPickups(
        usm: UsageStatsManager,
        dayStart: Long,
        nowMs: Long,
        currentHour: Int,
        overrides: Map<String, UsageKind>,
    ): Pair<List<ActivityDot>, Int> {
        val events = runCatching { usm.queryEvents(dayStart, nowMs) }.getOrNull() ?: return emptyList<ActivityDot>() to 0
        val productive = LongArray(Usage.HOURS_IN_DAY)
        val distracting = LongArray(Usage.HOURS_IN_DAY)
        val event = UsageEvents.Event()
        var activePkg: String? = null
        var activeStart = dayStart
        var pickups = 0
        fun recordSpan(pkg: String, fromMs: Long, toMs: Long) {
            if (toMs <= fromMs || Usage.isNoise(pkg)) return
            val kind = Usage.kindOf(pkg, overrides)
            if (kind == UsageKind.OTHER) return
            val target = if (kind == UsageKind.PRODUCTIVE) productive else distracting
            var cursor = fromMs.coerceAtLeast(dayStart)
            val limit = toMs.coerceAtMost(nowMs)
            while (cursor < limit) {
                val hour = ((cursor - dayStart) / Usage.HOUR_MS).toInt().coerceIn(0, Usage.HOURS_IN_DAY - 1)
                val nextHourStart = dayStart + (hour + 1) * Usage.HOUR_MS
                val sliceEnd = limit.coerceAtMost(nextHourStart)
                target[hour] += (sliceEnd - cursor)
                cursor = sliceEnd
            }
        }
        while (events.hasNextEvent()) {
            events.getNextEvent(event)
            val ts = event.timeStamp
            if (event.eventType == UsageEvents.Event.SCREEN_INTERACTIVE) {
                pickups++
                continue
            }
            val pkg = event.packageName ?: continue
            when (event.eventType) {
                UsageEvents.Event.ACTIVITY_RESUMED -> {
                    activePkg?.let { recordSpan(it, activeStart, ts) }
                    activePkg = pkg
                    activeStart = ts
                }
                UsageEvents.Event.ACTIVITY_PAUSED,
                UsageEvents.Event.SCREEN_NON_INTERACTIVE,
                -> {
                    if (activePkg != null) {
                        recordSpan(activePkg, activeStart, ts)
                        activePkg = null
                    }
                }
            }
        }
        activePkg?.let { recordSpan(it, activeStart, nowMs) }
        return Usage.hourlyDotsFromTotals(currentHour, productive, distracting) to pickups
    }

    private fun buckets(
        usm: UsageStatsManager,
        nowMs: Long,
        count: Int,
        zone: ZoneId,
        labels: MutableMap<String, String>,
    ): List<UsageRawDay> {
        val ranges = dayRanges(nowMs, count, zone)
        val pickupCounts = pickupsByDay(usm, ranges, nowMs)
        return ranges.mapIndexed { idx, (start, end) ->
            if (start > nowMs) {
                UsageRawDay(start, emptyList())
            } else {
                readBucket(usm, start, end, labels, pickupsOverride = pickupCounts[idx])
            }
        }
    }

    private fun pickupsByDay(
        usm: UsageStatsManager,
        ranges: List<Pair<Long, Long>>,
        nowMs: Long,
    ): IntArray {
        val counts = IntArray(ranges.size)
        if (ranges.isEmpty()) return counts
        val rangeStart = ranges.first().first
        val rangeEnd = ranges.last().second.coerceAtMost(nowMs)
        if (rangeEnd < rangeStart) return counts
        val events = runCatching { usm.queryEvents(rangeStart, rangeEnd) }.getOrNull() ?: return counts
        val event = UsageEvents.Event()
        while (events.hasNextEvent()) {
            events.getNextEvent(event)
            if (event.eventType != UsageEvents.Event.SCREEN_INTERACTIVE) continue
            val ts = event.timeStamp
            val dayIdx = findRangeIndex(ranges, ts)
            if (dayIdx >= 0) counts[dayIdx]++
        }
        return counts
    }

    private fun readBucket(
        usm: UsageStatsManager,
        start: Long,
        end: Long,
        labels: MutableMap<String, String>,
        pickupsOverride: Int,
    ): UsageRawDay {
        if (end < start) return UsageRawDay(start, emptyList())
        val stats = runCatching { usm.queryAndAggregateUsageStats(start, end) }.getOrDefault(emptyMap())
        val apps = stats.values.mapNotNull { row ->
            val pkg = row.packageName ?: return@mapNotNull null
            val ms = row.totalTimeInForeground
            if (ms < Usage.MIN_MS) return@mapNotNull null
            UsageRawApp(packageName = pkg, label = labelOf(pkg, labels), millis = ms)
        }
        return UsageRawDay(startMs = start, apps = apps, pickups = pickupsOverride)
    }

    private fun labelOf(packageName: String, cache: MutableMap<String, String>): String {
        return cache.getOrPut(packageName) {
            runCatching {
                val pm = context.packageManager
                val info = pm.getApplicationInfo(packageName, 0)
                pm.getApplicationLabel(info).toString()
            }.getOrElse { packageName.substringAfterLast('.') }
        }
    }

    private object InstantDay {
        fun start(nowMs: Long, zone: ZoneId): Long {
            return Instant.ofEpochMilli(nowMs)
                .atZone(zone)
                .toLocalDate()
                .atStartOfDay(zone)
                .toInstant()
                .toEpochMilli()
        }
    }

    companion object {
        internal fun dayRanges(nowMs: Long, count: Int, zone: ZoneId): List<Pair<Long, Long>> {
            val todayDate = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
            return (count - 1 downTo 0).map { offset ->
                val date = todayDate.minusDays(offset.toLong())
                val start = date.atStartOfDay(zone).toInstant().toEpochMilli()
                val nextStart = date.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
                val end = (nextStart - 1).coerceAtMost(nowMs)
                start to end
            }
        }

        internal fun previousWeekRange(nowMs: Long, zone: ZoneId): Pair<Long, Long> {
            val todayDate = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
            val currentWeekStartDate = todayDate.minusDays((Usage.DAYS - 1).toLong())
            val prevWeekStart = currentWeekStartDate.minusDays(Usage.DAYS.toLong()).atStartOfDay(zone).toInstant().toEpochMilli()
            val prevWeekEnd = currentWeekStartDate.atStartOfDay(zone).toInstant().toEpochMilli() - 1
            return prevWeekStart to prevWeekEnd
        }

        internal fun findRangeIndex(ranges: List<Pair<Long, Long>>, ts: Long): Int {
            var lo = 0
            var hi = ranges.size - 1
            while (lo <= hi) {
                val mid = (lo + hi) ushr 1
                val (start, end) = ranges[mid]
                when {
                    ts < start -> hi = mid - 1
                    ts > end -> lo = mid + 1
                    else -> return mid
                }
            }
            return -1
        }
    }
}
