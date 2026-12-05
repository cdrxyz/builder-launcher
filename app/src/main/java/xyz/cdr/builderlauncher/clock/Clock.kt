package xyz.cdr.builderlauncher.clock

import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

enum class ClockTab { Timer, Alarm, Zones }

object Clock {
    const val BACK = "<"
    const val ALARM_HINT =
        "Type 7:30am, Take out garbage Wednesdays 10:30pm, or Advil every 4 hours starting at 8pm."
    const val COMMAND = "clock"
    val PRESETS_MIN = listOf(1, 5, 10, 15, 25, 30)
    const val DEFAULT_TIMER_MS = 5 * 60_000L
    const val SNOOZE_MS = 8 * 60_000L
    const val CATCH_UP_MS = 2 * 60 * 60_000L
    const val RAMP_MS = 10_000L
    const val PEAK_GAIN = 1.0f
    const val FLOOR_GAIN = 0f
    const val DEFAULT_VOLUME = 50
    val VOLUME_STEPS = listOf(25, 50, 75, 100)
    const val TIMER_TICK_MS = 200L
    const val ANALOG_TICK_MS = 1_000L
    const val DIGITAL_TICK_MS = 15_000L

    fun homeTickMs(timerRunning: Boolean, analog: Boolean, snoozeActive: Boolean = false): Long = when {
        timerRunning || snoozeActive -> TIMER_TICK_MS
        analog -> ANALOG_TICK_MS
        else -> DIGITAL_TICK_MS
    }

    fun formatTimer(ms: Long): String {
        val total = (ms.coerceAtLeast(0L) + 999) / 1000
        val h = total / 3600
        val m = (total % 3600) / 60
        val s = total % 60
        return if (h > 0) {
            "%d:%02d:%02d".format(h, m, s)
        } else {
            "%d:%02d".format(m, s)
        }
    }

    fun remainingMs(timer: TimerState, now: Long): Long {
        val cap = timer.durationMs.coerceAtLeast(0L)
        if (!timer.running || timer.endsAt == null) return timer.remainingMs.coerceIn(0L, cap)
        return (timer.endsAt - now).coerceIn(0L, cap)
    }

    fun homeClockLabel(timer: TimerState, now: Long, clockText: String): String =
        homeClockLabel(listOf(timer), emptyList(), now, clockText)

    fun homeClockLabel(timer: TimerState, alarms: List<ClockAlarm>, now: Long, clockText: String): String =
        homeClockLabel(listOf(timer), alarms, now, clockText)

    fun homeClockLabel(timers: List<TimerState>, alarms: List<ClockAlarm>, now: Long, clockText: String): String {
        val running = soonestRunning(timers, now)
        if (running != null) return formatTimer(remainingMs(running, now))
        val snooze = activeSnooze(alarms, now) ?: return clockText
        return formatTimer(snoozeRemainingMs(snooze, now))
    }

    fun soonestRunning(timers: List<TimerState>, now: Long): TimerState? =
        timers.filter { it.running }.minByOrNull { remainingMs(it, now) }

    fun anyTimerRunning(timers: List<TimerState>): Boolean = timers.any { it.running }

    fun overdueTimers(timers: List<TimerState>, now: Long): List<TimerState> =
        timers.filter { overdueTimer(it, now) }.sortedBy { it.endsAt ?: Long.MAX_VALUE }

    fun ensureId(timer: TimerState): TimerState =
        if (timer.id.isNotBlank()) timer else timer.copy(id = newTimerId())

    fun newTimerId(): String = "${System.currentTimeMillis().toString(36)}-${System.nanoTime().toString(36)}"

    fun replaceTimer(timers: List<TimerState>, timer: TimerState): List<TimerState> {
        val next = ensureId(timer)
        return if (timers.any { it.id == next.id }) {
            timers.map { if (it.id == next.id) next else it }
        } else {
            timers + next
        }
    }

    fun addTimer(timers: List<TimerState>, parsed: ParsedTimer, id: String = newTimerId()): List<TimerState> {
        val next = setDuration(TimerState(id = id), parsed.durationMs, parsed.label)
        val only = timers.singleOrNull()
        if (only != null && unusedDefault(only)) {
            return listOf(next.copy(id = only.id.ifBlank { id }))
        }
        return timers + next
    }

    fun unusedDefault(timer: TimerState): Boolean =
        !timer.running && timer.label.isBlank() && timer.remainingMs == timer.durationMs &&
            timer.durationMs == DEFAULT_TIMER_MS && timer.id.isBlank() && timer.endsAt == null

    fun timersOf(snapshot: ClockSnapshot): List<TimerState> = normalize(snapshot).timers

    fun normalize(snapshot: ClockSnapshot, now: Long = System.currentTimeMillis()): ClockSnapshot {
        val raw = if (snapshot.timers.isNotEmpty()) {
            snapshot.timers
        } else if (unusedDefault(snapshot.timer)) {
            emptyList()
        } else {
            listOf(snapshot.timer)
        }
        val timers = raw.filterNot { unusedDefault(it) }.map { ensureId(it) }.distinctBy { it.id }
        val primary = soonestRunning(timers, now) ?: timers.firstOrNull() ?: TimerState()
        return snapshot.copy(timer = primary, timers = timers)
    }

    fun keepLocalTimers(local: ClockSnapshot, remote: ClockSnapshot): ClockSnapshot {
        val kept = normalize(local)
        return normalize(
            remote.copy(
                timer = kept.timer,
                timers = kept.timers,
                alert = local.alert ?: remote.alert,
            ),
        )
    }

    fun activeSnooze(alarms: List<ClockAlarm>, now: Long): ClockAlarm? =
        alarms.filter { snoozed(it, now) }.minByOrNull { it.snoozeUntil ?: Long.MAX_VALUE }

    fun snoozeRemainingMs(alarm: ClockAlarm, now: Long): Long =
        ((alarm.snoozeUntil ?: now) - now).coerceAtLeast(0L)

    fun start(timer: TimerState, now: Long): TimerState {
        val left = remainingMs(timer, now).coerceAtLeast(1L)
        return timer.copy(running = true, endsAt = now + left, remainingMs = left)
    }

    fun pause(timer: TimerState, now: Long): TimerState {
        val left = remainingMs(timer, now)
        return timer.copy(running = false, endsAt = null, remainingMs = left)
    }

    fun reset(timer: TimerState): TimerState =
        timer.copy(running = false, endsAt = null, remainingMs = timer.durationMs)

    fun setDuration(timer: TimerState, durationMs: Long, label: String = ""): TimerState {
        val ms = durationMs.coerceIn(1_000L, 24 * 60 * 60_000L)
        return timer.copy(durationMs = ms, remainingMs = ms, running = false, endsAt = null, label = label.trim())
    }

    fun parseTimer(raw: String): Long? = parseTimerInput(raw)?.durationMs

    fun parseTimerInput(raw: String): ParsedTimer? {
        val original = raw.trim()
        if (original.isEmpty()) return null
        parseTimerDuration(original)?.let { return ParsedTimer(it) }
        val found = findTimerDuration(original) ?: return null
        val label = cleanTimerLabel(original.removeRange(found.second).replace(Regex("\\s+"), " ").trim())
        return ParsedTimer(found.first, label)
    }

    fun parseAlarm(raw: String): Pair<Int, Int>? = parseAlarmInput(raw)?.let { it.hour to it.minute }

    fun parseAlarmInput(raw: String): ParsedAlarm? = parseAlarmInputs(raw).firstOrNull()

    fun parseAlarmInputs(raw: String): List<ParsedAlarm> {
        val original = raw.trim()
        if (original.isEmpty()) return emptyList()
        val interval = findInterval(original)
        if (interval == null && looseInterval(original)) return emptyList()
        val body = if (interval != null) original.removeRange(interval.range) else original
        val (withoutDays, days) = extractDays(body)
        val timeHit = findAlarmTime(withoutDays) ?: return emptyList()
        val leftover = withoutDays.removeRange(timeHit.second).replace(Regex("\\s+"), " ").trim()
        val label = if (interval != null) cleanIntervalLabel(leftover) else cleanAlarmLabel(leftover)
        if (interval == null) {
            return listOf(ParsedAlarm(timeHit.first.first, timeHit.first.second, label, days))
        }
        val times = expandClockTimes(timeHit.first.first, timeHit.first.second, interval.minutes)
            ?: return emptyList()
        return times.map { (hour, minute) -> ParsedAlarm(hour, minute, label, days) }
    }

    fun formatAlarm(hour: Int, minute: Int): String = "%02d:%02d".format(hour, minute)

    fun formatDays(days: Set<Int>): String {
        val wanted = days.filter { it in 1..7 }.toSortedSet()
        if (wanted.isEmpty()) return ""
        if (wanted == (1..7).toSortedSet()) return "daily"
        if (wanted == (1..5).toSortedSet()) return "weekdays"
        if (wanted == sortedSetOf(6, 7)) return "weekends"
        val names = listOf("", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
        return wanted.joinToString(" ") { names[it] }
    }

    fun alarmStatus(alarm: ClockAlarm, now: Long = System.currentTimeMillis()): String {
        if (snoozed(alarm, now)) {
            val left = ((alarm.snoozeUntil ?: now) - now).coerceAtLeast(0L)
            val min = ((left + 59_999L) / 60_000L).coerceAtLeast(1L)
            return "snoozed  $min min"
        }
        val on = if (alarm.enabled) "on" else "off"
        val days = formatDays(alarm.days)
        return if (days.isEmpty()) on else "$on  $days"
    }

    fun snoozed(alarm: ClockAlarm, now: Long = System.currentTimeMillis()): Boolean {
        val until = alarm.snoozeUntil ?: return false
        return alarm.enabled && until > now
    }

    fun nextTrigger(
        hour: Int,
        minute: Int,
        now: Long,
        days: Set<Int> = emptySet(),
        zone: ZoneId = ZoneId.systemDefault(),
    ): Long {
        val zoned = Instant.ofEpochMilli(now).atZone(zone)
        var candidate = zoned.withHour(hour).withMinute(minute).withSecond(0).withNano(0)
        if (!candidate.isAfter(zoned)) candidate = candidate.plusDays(1)
        val wanted = days.filter { it in 1..7 }.toSet()
        if (wanted.isEmpty()) return candidate.toInstant().toEpochMilli()
        repeat(8) {
            if (candidate.dayOfWeek.value in wanted && candidate.isAfter(zoned)) {
                return candidate.toInstant().toEpochMilli()
            }
            candidate = candidate.plusDays(1)
        }
        return candidate.toInstant().toEpochMilli()
    }

    fun previousTrigger(
        hour: Int,
        minute: Int,
        now: Long,
        days: Set<Int> = emptySet(),
        zone: ZoneId = ZoneId.systemDefault(),
    ): Long? {
        val zoned = Instant.ofEpochMilli(now).atZone(zone)
        var candidate = zoned.withHour(hour).withMinute(minute).withSecond(0).withNano(0)
        if (candidate.isAfter(zoned)) candidate = candidate.minusDays(1)
        val wanted = days.filter { it in 1..7 }.toSet()
        if (wanted.isEmpty()) return candidate.toInstant().toEpochMilli()
        repeat(8) {
            if (candidate.dayOfWeek.value in wanted && !candidate.isAfter(zoned)) {
                return candidate.toInstant().toEpochMilli()
            }
            candidate = candidate.minusDays(1)
        }
        return null
    }

    fun catchUpDue(
        alarm: ClockAlarm,
        now: Long,
        zone: ZoneId = ZoneId.systemDefault(),
    ): Boolean {
        if (!alarm.enabled) return false
        val snooze = alarm.snoozeUntil
        if (snooze != null) {
            if (snooze > now) return false
            return (now - snooze) < CATCH_UP_MS
        }
        val prev = previousTrigger(alarm.hour, alarm.minute, now, alarm.days, zone) ?: return false
        val age = now - prev
        if (age !in 1 until CATCH_UP_MS) return false
        val last = alarm.lastFiredAt
        return last == null || last < prev
    }

    fun overdueTimer(timer: TimerState, now: Long): Boolean {
        val ends = timer.endsAt
        return timer.running && ends != null && ends <= now
    }

    fun formatZoneTime(zoneId: String, now: Long): String {
        val zone = runCatching { ZoneId.of(zoneId) }.getOrDefault(ZoneId.of("UTC"))
        return DateTimeFormatter.ofPattern("HH:mm", Locale.US)
            .format(Instant.ofEpochMilli(now).atZone(zone))
    }

    fun formatZoneDate(
        zoneId: String,
        now: Long,
        localZone: ZoneId = ZoneId.systemDefault(),
    ): String {
        val zone = runCatching { ZoneId.of(zoneId) }.getOrDefault(ZoneId.of("UTC"))
        val there = Instant.ofEpochMilli(now).atZone(zone)
        val fmt = DateTimeFormatter.ofPattern("EEE d MMM", Locale.US)
        val date = fmt.format(there)
        val offset = formatOffset(offsetMinutes(zoneId, now, localZone))
        return "$date  $offset"
    }

    fun offsetMinutes(
        zoneId: String,
        now: Long,
        localZone: ZoneId = ZoneId.systemDefault(),
    ): Long {
        val zone = runCatching { ZoneId.of(zoneId) }.getOrDefault(ZoneId.of("UTC"))
        val instant = Instant.ofEpochMilli(now)
        val there = instant.atZone(zone)
        val here = instant.atZone(localZone)
        return ((there.offset.totalSeconds - here.offset.totalSeconds) / 60).toLong()
    }

    fun formatOffset(totalMinutes: Long): String {
        val sign = if (totalMinutes >= 0L) "+" else "-"
        val abs = kotlin.math.abs(totalMinutes)
        val hours = abs / 60L
        val mins = abs % 60L
        return if (mins == 0L) {
            "$sign${hours}h"
        } else {
            "$sign$hours:%02d".format(Locale.US, mins)
        }
    }

    fun offsetHours(
        zoneId: String,
        now: Long,
        localZone: ZoneId = ZoneId.systemDefault(),
    ): Long = offsetMinutes(zoneId, now, localZone) / 60L

    fun volumePercent(raw: Int?): Int {
        val n = raw ?: DEFAULT_VOLUME
        return VOLUME_STEPS.minBy { kotlin.math.abs(it - n) }
    }

    fun volumeGain(percent: Int): Float = volumePercent(percent) / 100f

    fun fadeGain(
        elapsedMs: Long,
        rampMs: Long = RAMP_MS,
        peak: Float = PEAK_GAIN,
        floor: Float = FLOOR_GAIN,
    ): Float {
        val start = floor.coerceIn(0f, peak)
        if (elapsedMs <= 0L) return start
        if (elapsedMs >= rampMs) return peak
        return start + (peak - start) * (elapsedMs.toFloat() / rampMs.toFloat())
    }

    fun useMediaStream(preview: Boolean): Boolean = preview

    fun fireTimer(timer: TimerState): TimerFire {
        val duration = timer.durationMs.coerceAtLeast(1_000L)
        return TimerFire(
            timer = reset(timer),
            alert = ClockAlert(
                kind = ClockAlertKind.TIMER,
                durationMs = duration,
                timerId = timer.id,
                label = timer.label,
            ),
        )
    }

    fun runAgain(alert: ClockAlert, now: Long): TimerState {
        val duration = alert.durationMs.coerceAtLeast(1_000L)
        val id = alert.timerId.ifBlank { newTimerId() }
        return start(TimerState(id = id, durationMs = duration, remainingMs = duration, label = alert.label), now)
    }

    fun fireAlarm(alarm: ClockAlarm, now: Long): AlarmFire {
        return AlarmFire(
            alarm = alarm.copy(snoozeUntil = null, lastFiredAt = now, updatedAt = now),
            alert = ClockAlert(
                kind = ClockAlertKind.ALARM,
                alarmId = alarm.id,
                hour = alarm.hour,
                minute = alarm.minute,
                label = alarm.label,
            ),
        )
    }

    fun snooze(alarm: ClockAlarm, now: Long): ClockAlarm {
        return alarm.copy(enabled = true, snoozeUntil = now + SNOOZE_MS, updatedAt = now)
    }

    fun acknowledge(alarm: ClockAlarm, now: Long): ClockAlarm {
        val last = alarm.lastFiredAt
        return alarm.copy(
            enabled = if (alarm.days.isEmpty()) false else alarm.enabled,
            snoozeUntil = null,
            lastFiredAt = if (last == null || now > last) now else last,
            updatedAt = now,
        )
    }

    fun occurrenceHandled(
        alarm: ClockAlarm,
        now: Long,
        zone: ZoneId = ZoneId.systemDefault(),
    ): Boolean {
        if (!alarm.enabled) return true
        val snooze = alarm.snoozeUntil
        if (snooze != null && snooze <= now) return false
        val prev = previousTrigger(alarm.hour, alarm.minute, now, alarm.days, zone) ?: return true
        val last = alarm.lastFiredAt ?: return false
        return last >= prev
    }

    fun nextFireAt(
        alarm: ClockAlarm,
        now: Long,
        zone: ZoneId = ZoneId.systemDefault(),
    ): Long {
        val snooze = alarm.snoozeUntil
        if (snooze != null) return if (snooze > now) snooze else now
        return nextTrigger(alarm.hour, alarm.minute, now, alarm.days, zone)
    }

    private fun parseTimerDuration(raw: String): Long? {
        val t = raw.trim().lowercase()
        if (t.isEmpty()) return null
        Regex("""^(\d+)\s*(?:hours?|hrs?|h)\s*(?:and\s*)?(\d+)\s*(?:minutes?|mins?|m)?$""").matchEntire(t)?.let { m ->
            val h = m.groupValues[1].toLong()
            val min = m.groupValues[2].toLong()
            return (((h * 3600) + (min * 60)) * 1000L).takeIf { it in 1_000L..24 * 60 * 60_000L }
        }
        Regex("""^(\d+)\s*(?:hours?|hrs?|h)$""").matchEntire(t)?.let { m ->
            val n = m.groupValues[1].toLong()
            return (n * 3_600_000L).takeIf { it in 1_000L..24 * 60 * 60_000L }
        }
        Regex("""^(\d+)\s*(?:minutes?|mins?|m)$""").matchEntire(t)?.let { m ->
            val n = m.groupValues[1].toLong()
            return (n * 60_000L).takeIf { it in 1_000L..24 * 60 * 60_000L }
        }
        Regex("""^(\d+)\s*(?:seconds?|secs?|s)$""").matchEntire(t)?.let { m ->
            val n = m.groupValues[1].toLong()
            return (n * 1000L).takeIf { it in 1_000L..24 * 60 * 60_000L }
        }
        Regex("""^(\d{1,2}):(\d{2})(?::(\d{2}))?$""").matchEntire(t)?.let { hm ->
            val a = hm.groupValues[1].toLong()
            val b = hm.groupValues[2].toLong()
            val c = hm.groupValues[3].toLongOrNull() ?: 0L
            if (b > 59 || c > 59) return null
            val ms = if (hm.groupValues[3].isNotEmpty()) {
                ((a * 3600) + (b * 60) + c) * 1000L
            } else {
                ((a * 60) + b) * 1000L
            }
            return ms.takeIf { it in 1_000L..24 * 60 * 60_000L }
        }
        val minutes = Regex("""^(\d+)$""").matchEntire(t) ?: return null
        val n = minutes.groupValues[1].toLongOrNull() ?: return null
        return (n * 60_000L).takeIf { it in 1_000L..24 * 60 * 60_000L }
    }

    private fun findTimerDuration(raw: String): Pair<Long, IntRange>? {
        fun last(re: Regex, convert: (MatchResult) -> Long?): Pair<Long, IntRange>? {
            for (m in re.findAll(raw).toList().asReversed()) {
                val ms = convert(m)?.takeIf { it in 1_000L..24 * 60 * 60_000L } ?: continue
                return ms to m.range
            }
            return null
        }
        last(Regex("""(?i)(\d+)\s*(?:hours?|hrs?|h)\s*(?:and\s*)?(\d+)\s*(?:minutes?|mins?|m)?""")) { m ->
            val h = m.groupValues[1].toLong()
            val min = m.groupValues[2].toLong()
            ((h * 3600) + (min * 60)) * 1000L
        }?.let { return it }
        last(Regex("""(?i)(\d+)\s*(?:hours?|hrs?|h)""")) { m ->
            m.groupValues[1].toLong() * 3_600_000L
        }?.let { return it }
        last(Regex("""(?i)(\d+)\s*(?:minutes?|mins?|m)""")) { m ->
            m.groupValues[1].toLong() * 60_000L
        }?.let { return it }
        last(Regex("""(?i)(\d+)\s*(?:seconds?|secs?|s)""")) { m ->
            m.groupValues[1].toLong() * 1000L
        }?.let { return it }
        last(Regex("""(\d{1,2}):(\d{2})(?::(\d{2}))?""")) { hm ->
            val a = hm.groupValues[1].toLong()
            val b = hm.groupValues[2].toLong()
            val c = hm.groupValues[3].toLongOrNull() ?: 0L
            if (b > 59 || c > 59) return@last null
            if (hm.groupValues[3].isNotEmpty()) {
                ((a * 3600) + (b * 60) + c) * 1000L
            } else {
                ((a * 60) + b) * 1000L
            }
        }?.let { return it }
        last(Regex("""(?<![A-Za-z0-9:])(\d+)(?![A-Za-z0-9:])""")) { m ->
            m.groupValues[1].toLong() * 60_000L
        }?.let { return it }
        return null
    }

    private fun parseAlarmTime(raw: String): Pair<Int, Int>? {
        val t = raw.trim().lowercase().replace(".", "")
        if (t.isEmpty()) return null
        Regex("""^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)$""").matchEntire(t)?.let { ampm ->
            var hour = ampm.groupValues[1].toInt()
            val minute = ampm.groupValues[2].ifEmpty { "0" }.toInt()
            val pm = ampm.groupValues[3].startsWith("p")
            if (hour !in 1..12 || minute !in 0..59) return null
            hour = when {
                hour == 12 && !pm -> 0
                hour == 12 && pm -> 12
                pm -> hour + 12
                else -> hour
            }
            return hour to minute
        }
        Regex("""^(\d{1,2}):(\d{2})$""").matchEntire(t)?.let { colon ->
            val hour = colon.groupValues[1].toInt()
            val minute = colon.groupValues[2].toInt()
            if (hour !in 0..23 || minute !in 0..59) return null
            return hour to minute
        }
        val compact = Regex("""^(\d{3,4})$""").matchEntire(t) ?: return null
        val n = compact.groupValues[1]
        val hour = if (n.length == 3) n.take(1).toInt() else n.take(2).toInt()
        val minute = n.takeLast(2).toInt()
        if (hour !in 0..23 || minute !in 0..59) return null
        return hour to minute
    }

    private fun findAlarmTime(raw: String): Pair<Pair<Int, Int>, IntRange>? {
        parseAlarmTime(raw.trim())?.let { return it to IntRange(0, raw.length - 1) }
        val re = Regex("""(?i)(\d{1,2}:\d{2}\s*(?:am|pm|a|p)?|\d{1,2}\s*(?:am|pm|a|p)|\d{3,4})""")
        for (m in re.findAll(raw).toList().asReversed()) {
            val hm = parseAlarmTime(m.value) ?: continue
            return hm to m.range
        }
        return null
    }

    private fun extractDays(raw: String): Pair<String, Set<Int>> {
        var text = raw
        val days = mutableSetOf<Int>()
        fun strip(pattern: String, add: Iterable<Int>) {
            val re = Regex(pattern, RegexOption.IGNORE_CASE)
            if (re.containsMatchIn(text)) {
                days += add
                text = text.replace(re, " ")
            }
        }
        strip("""\b(?:every\s+)?weekdays?\b""", 1..5)
        strip("""\b(?:every\s+)?weekends?\b""", 6..7)
        strip("""\b(?:every\s+day|everyday|daily)\b""", 1..7)
        val aliases = listOf(
            1 to listOf("mondays", "monday", "mon"),
            2 to listOf("tuesdays", "tuesday", "tues", "tue"),
            3 to listOf("wednesdays", "wednesday", "weds", "wed"),
            4 to listOf("thursdays", "thursday", "thurs", "thu"),
            5 to listOf("fridays", "friday", "fri"),
            6 to listOf("saturdays", "saturday", "sat"),
            7 to listOf("sundays", "sunday", "sun"),
        )
        for ((n, words) in aliases) {
            strip("""\b(?:every\s+)?(?:${words.joinToString("|")})\b""", listOf(n))
        }
        text = text.replace(Regex("(?i)\\bevery\\b"), " ")
        text = text.replace(Regex("\\s+"), " ").trim()
        return text to days
    }

    private fun cleanTimerLabel(raw: String): String {
        return raw.trim()
            .replace(Regex("(?i)^(for|in|a|an)\\s+"), "")
            .replace(Regex("(?i)\\s+timer$"), "")
            .trim()
    }

    private fun cleanAlarmLabel(raw: String): String {
        return raw.trim()
            .replace(Regex("""(?i)\b(set|an|a|alarm|for|at)\b"""), " ")
            .replace(Regex("""\s+"""), " ")
            .trim()
    }

    private data class IntervalHit(val minutes: Int, val range: IntRange)

    private fun findInterval(raw: String): IntervalHit? {
        val re = Regex(
            """(?i)\bevery\s+(\d+)(?![\d.])\s*(hours?|hrs?|h|minutes?|mins?|m)\b(?:\s*,?\s*(?:(?:starting|starts|begins|beginning|from|start)\b(?:\s+at\b)?|\bat\b))?""",
        )
        val match = re.find(raw) ?: return null
        val count = match.groupValues[1].toIntOrNull() ?: return null
        if (count <= 0 || count > 24 * 60) return null
        val hours = match.groupValues[2].startsWith("h", ignoreCase = true)
        if (hours && count > 24) return null
        val minutes = if (hours) count * 60 else count
        return IntervalHit(minutes, match.range)
    }

    private fun looseInterval(raw: String): Boolean {
        return Regex("""(?i)\bevery\s+\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m)\b""")
            .containsMatchIn(raw)
    }

    private fun expandClockTimes(hour: Int, minute: Int, intervalMinutes: Int): List<Pair<Int, Int>>? {
        if (hour !in 0..23 || minute !in 0..59 || intervalMinutes <= 0) return null
        val day = 24 * 60
        if (day % intervalMinutes != 0) return null
        val count = day / intervalMinutes
        if (count !in 1..24) return null
        val start = hour * 60 + minute
        return (0 until count).map { step ->
            val at = (start + step * intervalMinutes) % day
            (at / 60) to (at % 60)
        }.distinct().sortedWith(compareBy({ it.first }, { it.second }))
    }

    private fun cleanIntervalLabel(raw: String): String {
        var text = raw.trim()
        val edge = Regex(
            """(?i)(?:^(?:starting|starts|start|begins|beginning|from|on|at)\b\s*|\s*\b(?:starting|starts|start|begins|beginning|from|on|at)$)""",
        )
        repeat(6) {
            val next = text.replace(edge, " ").replace(Regex("""\s+"""), " ").trim()
            if (next == text) return cleanAlarmLabel(text)
            text = next
        }
        return cleanAlarmLabel(text)
    }
}

data class ParsedTimer(val durationMs: Long, val label: String = "")

data class ParsedAlarm(
    val hour: Int,
    val minute: Int,
    val label: String = "",
    val days: Set<Int> = emptySet(),
)

@Serializable
data class TimerState(
    val id: String = "",
    val durationMs: Long = Clock.DEFAULT_TIMER_MS,
    val remainingMs: Long = Clock.DEFAULT_TIMER_MS,
    val running: Boolean = false,
    val endsAt: Long? = null,
    val label: String = "",
)

@Serializable
data class ClockAlarm(
    val id: String,
    val hour: Int,
    val minute: Int,
    val enabled: Boolean = true,
    val label: String = "",
    val days: Set<Int> = emptySet(),
    val snoozeUntil: Long? = null,
    val lastFiredAt: Long? = null,
    val updatedAt: Long = 0,
)

@Serializable
enum class ClockAlertKind { TIMER, ALARM }

@Serializable
data class ClockAlert(
    val kind: ClockAlertKind,
    val durationMs: Long = 0,
    val alarmId: String = "",
    val timerId: String = "",
    val hour: Int = 0,
    val minute: Int = 0,
    val label: String = "",
)

data class TimerFire(val timer: TimerState, val alert: ClockAlert)

data class AlarmFire(val alarm: ClockAlarm, val alert: ClockAlert)

@Serializable
enum class ClockSound {
    PULSE,
    CHIME,
    BELL,
    ORTHODOX,
    HUM,
    OFF,
    ;

    val label: String get() = name.lowercase()
    val silent: Boolean get() = this == OFF

    companion object {
        fun parse(raw: String?): ClockSound =
            entries.find { it.name.equals(raw, ignoreCase = true) } ?: PULSE
    }
}

@Serializable
data class WorldClock(
    val id: String,
    val label: String,
    val zoneId: String,
)

@Serializable
data class ClockSnapshot(
    val timer: TimerState = TimerState(),
    val timers: List<TimerState> = emptyList(),
    val alarms: List<ClockAlarm> = emptyList(),
    val zones: List<WorldClock> = emptyList(),
    val alert: ClockAlert? = null,
    val deletedAlarmIds: List<String> = emptyList(),
    val deletedZoneIds: List<String> = emptyList(),
)
