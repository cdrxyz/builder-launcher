package xyz.cdr.builderlauncher.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.ZonedDateTime

@Serializable
enum class HabitKind {
    @SerialName("daily") DAILY,
    @SerialName("weekly") WEEKLY,
    @SerialName("monthly") MONTHLY,
    @SerialName("yearly") YEARLY,
    @SerialName("interval") INTERVAL,
    @SerialName("times") TIMES,
}

@Serializable
data class Habit(
    val id: String,
    val name: String,
    val kind: HabitKind,
    val everyMinutes: Int = 0,
    val times: List<Int> = emptyList(),
    val createdAt: Long,
    val updatedAt: Long = 0,
    val enabled: Boolean = true,
    val remind: Boolean = true,
    val order: Long = 0,
    val orderedAt: Long = 0,
    val startDate: String = "",
)

data class HabitDraft(
    val name: String,
    val kind: HabitKind,
    val everyMinutes: Int = 0,
    val times: List<Int> = emptyList(),
    val remind: Boolean = true,
    val startDate: String = "",
)

@Serializable
data class HabitMark(
    val id: String,
    val habitId: String,
    val slotAt: Long,
    val done: Boolean,
    val updatedAt: Long,
)

data class DayStat(
    val startMs: Long,
    val completed: Int,
    val due: Int,
) {
    val percent: Int get() = if (due == 0) 0 else (completed * 100) / due
}

data class HabitReminder(
    val habitId: String,
    val slotAt: Long,
    val name: String,
)

object Habits {
    const val DEFAULT_MINUTE = 8 * 60
    const val DAY_MINUTES = 24 * 60
    const val REMINDED_MAX_AGE_MS = 7L * 24 * 60 * 60 * 1_000L
    const val PREVIEW = 3
    const val GRAPH_DAYS = 14
    const val TITLE = "habits"
    const val MORE = "… more habits >"
    const val EMPTY = "No habits yet."
    const val HINT = "stretch daily · trash weekly on Tue · rent monthly on the 1st · taxes yearly every Feb 28"
    val INTERVAL_PRESETS = listOf(30, 60, 120, 180, 240, 360, 480, 720)
    val TIME_PRESETS = listOf(7 * 60, 8 * 60, 12 * 60, 18 * 60, 21 * 60)

    private val ISO_DATE = Regex("""(?i)\b(?:(?:starting|starts|from|on)\s+)?(\d{4})-(\d{2})-(\d{2})\b""")
    private val ISO_DATE_EXACT = Regex("""^(\d{4})-(\d{2})-(\d{2})$""")
    private val INTERVAL = Regex("""(?i)\bevery\s+(\d+)\s*(hours?|hrs?|h|minutes?|mins?|m)\b""")
    private val YEARLY_WORD = Regex("""(?i)\b(?:yearly|annually|annual|(?:every(?:\s+1)?|each|once\s+a)\s+year)\b""")
    private val MONTH_NAMES_PATTERN = """jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?"""
    private val MONTH_DAY = Regex("""(?i)\b(?:(?:every|on)\s+(?:the\s+)?)?($MONTH_NAMES_PATTERN)\s+(\d{1,2})(?:st|nd|rd|th)?\b""")
    private val EVERY_MONTH_DAY = Regex("""(?i)\bevery\s+($MONTH_NAMES_PATTERN)\s+(\d{1,2})(?:st|nd|rd|th)?\b""")
    private val MONTHLY_WORD = Regex("""(?i)\b(?:monthly|(?:every(?:\s+1)?|each|once\s+a)\s+month)\b""")
    private val MONTHLY_ORDINAL = Regex("""(?i)\b(?:(?:every|on)\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)(?:\s+of\s+(?:every|each|the)\s+month)?\b""")
    private val MONTHLY_ON_DAY = Regex("""(?i)\bon\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?(?:\s+of\s+(?:every|each|the)\s+month)?\b(?!\s*(?:am|pm|a|p|:)\b)""")
    private val MONTHLY_EVERY_ORDINAL = Regex("""(?i)\bevery\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)(?:\s+of\s+(?:every|each|the)\s+month)?\b""")
    private val MONTHLY_OF_MONTH = Regex("""(?i)\b(?:on\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\s+of\s+(?:every|each|the)\s+month\b""")
    private val WEEKLY_WORD = Regex("""(?i)\b(?:weekly|(?:every(?:\s+1)?|each|once\s+a)\s+week)\b""")
    private val WEEKDAY_PATTERN = """mon(?:days?)?|tue(?:s(?:days?)?)?|wed(?:nesdays?)?|thu(?:r(?:s(?:days?)?)?)?|fri(?:days?)?|sat(?:urdays?)?|sun(?:days?)?"""
    private val WEEKLY_DAY = Regex("""(?i)\b(?:(?:every|on)\s+)?($WEEKDAY_PATTERN)\b""")
    private val EVERY_WEEKDAY = Regex("""(?i)\bevery\s+($WEEKDAY_PATTERN)\b""")
    private val ON_PLURAL_WEEKDAY = Regex("""(?i)\bon\s+(mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays)\b""")
    private val NAMED = Regex("""(?i)(?<![A-Za-z0-9])(noon|midday|midnight)\b""")
    private val AMPM = Regex("""(?i)(?<![A-Za-z0-9])(\d{1,2})(?::([0-5]\d))?\s*(am|pm|a|p)\b""")
    private val COLON = Regex("""(?<![A-Za-z0-9])([01]?\d|2[0-3]):([0-5]\d)\b""")
    private val COMPACT = Regex("""(?<![A-Za-z0-9])(\d{3,4})\b""")
    private val DAILY_WORD = Regex("""(?i)\b(?:daily|everyday|(?:every(?:\s+1)?|each|once\s+a)\s+day)\b""")
    private val FILLER = Regex("""(?i)\b(?:starting at|starts at|from|at|and|daily|everyday|(?:every(?:\s+1)?|each|once\s+a)\s+day)\b|[,]+""")
    private val WS = Regex("""\s+""")

    fun parse(raw: String, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): HabitDraft? {
        val text = raw.trim().replace(WS, " ")
        if (text.isEmpty()) return null
        val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()

        var explicitDate: LocalDate? = null
        var work = text
        val isoHit = ISO_DATE.find(work)
        if (isoHit != null) {
            val y = isoHit.groupValues[1].toIntOrNull()
            val m = isoHit.groupValues[2].toIntOrNull()
            val d = isoHit.groupValues[3].toIntOrNull()
            if (y != null && m != null && d != null) {
                val parsed = runCatching { LocalDate.of(y, m, d) }.getOrNull()
                if (parsed != null) {
                    explicitDate = parsed
                    work = work.removeRange(isoHit.range).replace(WS, " ").trim()
                }
            }
        }
        val explicitIso = explicitDate?.toString() ?: ""

        val interval = INTERVAL.find(work)
        if (interval != null) {
            val count = interval.groupValues[1].toIntOrNull() ?: return null
            val unit = interval.groupValues[2].lowercase()
            val minutes = if (unit.startsWith("h")) count * 60 else count
            if (minutes <= 0 || minutes > DAY_MINUTES || DAY_MINUTES % minutes != 0) return null
            val start = clockHits(work).firstOrNull { it.range.first > interval.range.last }?.minute ?: DEFAULT_MINUTE
            val name = cleanName(work.removeRange(interval.range))
            if (name.isEmpty()) return null
            return HabitDraft(name, HabitKind.INTERVAL, minutes, listOf(start), startDate = explicitIso)
        }

        // Yearly
        val yearlyWord = YEARLY_WORD.find(work)
        val everyMonthDay = EVERY_MONTH_DAY.find(work)
        if (yearlyWord != null || everyMonthDay != null) {
            var rest = if (yearlyWord != null) work.removeRange(yearlyWord.range) else work
            var month = 0
            var day = 0
            val mdHit = MONTH_DAY.find(rest)
            if (mdHit != null) {
                val parsedMonth = parseMonth(mdHit.groupValues[1])
                val parsedDay = mdHit.groupValues[2].toIntOrNull() ?: 0
                if (parsedMonth in 1..12 && parsedDay in 1..maxMonthDay(parsedMonth)) {
                    month = parsedMonth
                    day = parsedDay
                    rest = rest.removeRange(mdHit.range)
                }
            }
            if (yearlyWord != null || month in 1..12) {
                val minute = clockHits(rest).firstOrNull()?.minute ?: DEFAULT_MINUTE
                val name = cleanName(rest)
                if (name.isEmpty()) return null
                val start = explicitDate ?: if (month in 1..12) nextYearlyDate(today, month, day) else today
                return HabitDraft(name, HabitKind.YEARLY, 0, listOf(minute), startDate = start.toString())
            }
        }

        // Monthly
        val monthlyWord = MONTHLY_WORD.find(work)
        val monthlyStanding = if (monthlyWord == null) {
            MONTHLY_EVERY_ORDINAL.find(work) ?: MONTHLY_OF_MONTH.find(work)
        } else null
        if (monthlyWord != null || monthlyStanding != null) {
            var rest = if (monthlyWord != null) work.removeRange(monthlyWord.range) else work
            var day = 0
            val dayHit = if (monthlyWord != null) {
                MONTHLY_ORDINAL.find(rest) ?: MONTHLY_ON_DAY.find(rest)
            } else {
                monthlyStanding
            }
            if (dayHit != null) {
                val parsedDay = dayHit.groupValues[1].toIntOrNull() ?: 0
                if (parsedDay in 1..31) {
                    day = parsedDay
                    rest = rest.removeRange(dayHit.range)
                }
            }
            if (monthlyWord != null || day in 1..31) {
                val minute = clockHits(rest).firstOrNull()?.minute ?: DEFAULT_MINUTE
                val name = cleanName(rest)
                if (name.isEmpty()) return null
                val start = explicitDate ?: if (day in 1..31) nextMonthlyDate(today, day) else today
                return HabitDraft(name, HabitKind.MONTHLY, 0, listOf(minute), startDate = start.toString())
            }
        }

        // Weekly
        val weeklyWord = WEEKLY_WORD.find(work)
        val weeklyStanding = if (weeklyWord == null) {
            EVERY_WEEKDAY.find(work) ?: ON_PLURAL_WEEKDAY.find(work)
        } else null
        if (weeklyWord != null || weeklyStanding != null) {
            var rest = if (weeklyWord != null) work.removeRange(weeklyWord.range) else work
            var dow: DayOfWeek? = null
            val dayHit = if (weeklyWord != null) WEEKLY_DAY.find(rest) else weeklyStanding
            if (dayHit != null) {
                val parsedDow = parseWeekday(dayHit.groupValues[1])
                if (parsedDow != null) {
                    dow = parsedDow
                    rest = rest.removeRange(dayHit.range)
                }
            }
            val minute = clockHits(rest).firstOrNull()?.minute ?: DEFAULT_MINUTE
            val name = cleanName(rest)
            if (name.isEmpty()) return null
            val start = explicitDate ?: if (dow != null) nextWeeklyDate(today, dow) else today
            return HabitDraft(name, HabitKind.WEEKLY, 0, listOf(minute), startDate = start.toString())
        }

        val times = clockHits(work).map { it.minute }
        if (times.size >= 2) {
            val name = cleanName(work)
            if (name.isEmpty()) return null
            return HabitDraft(name, HabitKind.TIMES, 0, times.distinct().sorted(), startDate = explicitIso)
        }
        if (DAILY_WORD.containsMatchIn(work) || times.size == 1) {
            val name = cleanName(work)
            if (name.isEmpty()) return null
            return HabitDraft(name, HabitKind.DAILY, 0, listOf(times.singleOrNull() ?: DEFAULT_MINUTE), startDate = explicitIso)
        }
        return null
    }

    fun phrase(draft: HabitDraft, zone: ZoneId = ZoneId.systemDefault()): String = when (draft.kind) {
        HabitKind.DAILY -> {
            val minute = draft.times.firstOrNull() ?: DEFAULT_MINUTE
            if (minute == DEFAULT_MINUTE) "${draft.name} daily" else "${draft.name} daily at ${formatMinute(minute)}"
        }
        HabitKind.WEEKLY -> {
            val minute = draft.times.firstOrNull() ?: DEFAULT_MINUTE
            val anchor = parseIsoDate(draft.startDate)
            val base = if (anchor != null) "${draft.name} weekly on ${weekdayName(anchor.dayOfWeek)}" else "${draft.name} weekly"
            if (minute == DEFAULT_MINUTE) base else "$base at ${formatMinute(minute)}"
        }
        HabitKind.MONTHLY -> {
            val minute = draft.times.firstOrNull() ?: DEFAULT_MINUTE
            val anchor = parseIsoDate(draft.startDate)
            val base = if (anchor != null) "${draft.name} monthly on the ${ordinal(anchor.dayOfMonth)}" else "${draft.name} monthly"
            if (minute == DEFAULT_MINUTE) base else "$base at ${formatMinute(minute)}"
        }
        HabitKind.YEARLY -> {
            val minute = draft.times.firstOrNull() ?: DEFAULT_MINUTE
            val anchor = parseIsoDate(draft.startDate)
            val base = if (anchor != null) "${draft.name} yearly on ${shortMonthName(anchor.monthValue)} ${anchor.dayOfMonth}" else "${draft.name} yearly"
            if (minute == DEFAULT_MINUTE) base else "$base at ${formatMinute(minute)}"
        }
        HabitKind.INTERVAL -> {
            val every = if (draft.everyMinutes % 60 == 0) {
                "every ${draft.everyMinutes / 60} hours"
            } else {
                "every ${draft.everyMinutes} minutes"
            }
            val start = draft.times.firstOrNull() ?: DEFAULT_MINUTE
            if (start == DEFAULT_MINUTE) "${draft.name} $every" else "${draft.name} $every starting at ${formatMinute(start)}"
        }
        HabitKind.TIMES -> "${draft.name} ${draft.times.joinToString(" and ") { formatMinute(it) }}"
    }

    fun phrase(habit: Habit, zone: ZoneId = ZoneId.systemDefault()): String {
        val effectiveStart = habit.startDate.ifBlank {
            if (habit.kind in listOf(HabitKind.WEEKLY, HabitKind.MONTHLY, HabitKind.YEARLY)) {
                Instant.ofEpochMilli(habit.createdAt).atZone(zone).toLocalDate().toString()
            } else {
                ""
            }
        }
        return phrase(HabitDraft(habit.name, habit.kind, habit.everyMinutes, habit.times, habit.remind, effectiveStart), zone)
    }

    fun applyEdit(habit: Habit, draft: HabitDraft, now: Long): Habit = habit.copy(
        name = draft.name,
        kind = draft.kind,
        everyMinutes = draft.everyMinutes,
        times = draft.times,
        remind = draft.remind,
        startDate = draft.startDate,
        updatedAt = now,
    )

    fun rank(habit: Habit): Long = if (habit.order != 0L) habit.order else habit.createdAt

    fun ordered(habits: List<Habit>): List<Habit> =
        habits.sortedByDescending { rank(it) }

    fun stampOrder(sequence: List<Habit>, now: Long, orderedAt: Long = now): List<Habit> {
        if (sequence.isEmpty()) return sequence
        val top = if (now > sequence.size) now - 1 else sequence.size.toLong()
        return sequence.mapIndexed { index, habit ->
            habit.copy(order = top - index, orderedAt = orderedAt)
        }
    }

    fun move(habits: List<Habit>, from: Int, to: Int, now: Long = System.currentTimeMillis()): List<Habit> {
        val current = ordered(habits)
        val moved = ListReorder.move(current, from, to)
        if (moved === current) return habits
        return stampOrder(moved, now)
    }

    fun dayStart(epoch: Long, zone: ZoneId): Long =
        Instant.ofEpochMilli(epoch).atZone(zone).toLocalDate().atStartOfDay(zone).toInstant().toEpochMilli()

    fun plusDays(dayStart: Long, days: Int, zone: ZoneId): Long =
        Instant.ofEpochMilli(dayStart).atZone(zone).toLocalDate().plusDays(days.toLong())
            .atStartOfDay(zone).toInstant().toEpochMilli()

    fun slotsOnDay(habit: Habit, dayStart: Long, zone: ZoneId): List<Long> {
        if (!habit.enabled) return emptyList()
        val date = Instant.ofEpochMilli(dayStart).atZone(zone).toLocalDate()
        val end = date.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
        return slotsOnDate(habit, dayStart, end, date, zone)
    }

    fun parseIsoDate(raw: String): LocalDate? {
        val match = ISO_DATE_EXACT.matchEntire(raw.trim()) ?: return null
        val y = match.groupValues[1].toIntOrNull() ?: return null
        val m = match.groupValues[2].toIntOrNull() ?: return null
        val d = match.groupValues[3].toIntOrNull() ?: return null
        return runCatching { LocalDate.of(y, m, d) }.getOrNull()
    }

    fun anchorDate(habit: Habit, zone: ZoneId = ZoneId.systemDefault()): LocalDate =
        parseIsoDate(habit.startDate) ?: Instant.ofEpochMilli(habit.createdAt).atZone(zone).toLocalDate()

    fun isSingleSlotKind(kind: HabitKind): Boolean = when (kind) {
        HabitKind.DAILY, HabitKind.WEEKLY, HabitKind.MONTHLY, HabitKind.YEARLY -> true
        HabitKind.INTERVAL, HabitKind.TIMES -> false
    }

    fun ordinal(day: Int): String {
        val mod100 = day % 100
        val suffix = when {
            mod100 in 11..13 -> "th"
            day % 10 == 1 -> "st"
            day % 10 == 2 -> "nd"
            day % 10 == 3 -> "rd"
            else -> "th"
        }
        return "$day$suffix"
    }

    fun weekdayName(dow: DayOfWeek): String = when (dow) {
        DayOfWeek.MONDAY -> "Monday"
        DayOfWeek.TUESDAY -> "Tuesday"
        DayOfWeek.WEDNESDAY -> "Wednesday"
        DayOfWeek.THURSDAY -> "Thursday"
        DayOfWeek.FRIDAY -> "Friday"
        DayOfWeek.SATURDAY -> "Saturday"
        DayOfWeek.SUNDAY -> "Sunday"
    }

    fun shortWeekdayName(dow: DayOfWeek): String = weekdayName(dow).take(3)

    fun shortMonthName(month: Int): String = when (month) {
        1 -> "Jan"
        2 -> "Feb"
        3 -> "Mar"
        4 -> "Apr"
        5 -> "May"
        6 -> "Jun"
        7 -> "Jul"
        8 -> "Aug"
        9 -> "Sep"
        10 -> "Oct"
        11 -> "Nov"
        12 -> "Dec"
        else -> ""
    }

    fun matchesDate(habit: Habit, date: LocalDate, zone: ZoneId): Boolean {
        val explicit = parseIsoDate(habit.startDate)
        if (explicit != null && date.isBefore(explicit)) return false
        return when (habit.kind) {
            HabitKind.DAILY, HabitKind.INTERVAL, HabitKind.TIMES -> true
            HabitKind.WEEKLY -> {
                val anchor = explicit ?: Instant.ofEpochMilli(habit.createdAt).atZone(zone).toLocalDate()
                date.dayOfWeek == anchor.dayOfWeek
            }
            HabitKind.MONTHLY -> {
                val anchor = explicit ?: Instant.ofEpochMilli(habit.createdAt).atZone(zone).toLocalDate()
                date.dayOfMonth == minOf(anchor.dayOfMonth, date.lengthOfMonth())
            }
            HabitKind.YEARLY -> {
                val anchor = explicit ?: Instant.ofEpochMilli(habit.createdAt).atZone(zone).toLocalDate()
                date.monthValue == anchor.monthValue && date.dayOfMonth == minOf(anchor.dayOfMonth, date.lengthOfMonth())
            }
        }
    }

    fun nextMatchingDate(habit: Habit, afterOrOn: LocalDate, zone: ZoneId): LocalDate {
        val explicit = parseIsoDate(habit.startDate)
        val base = if (explicit != null && explicit.isAfter(afterOrOn)) explicit else afterOrOn
        val anchor = explicit ?: Instant.ofEpochMilli(habit.createdAt).atZone(zone).toLocalDate()
        return when (habit.kind) {
            HabitKind.DAILY, HabitKind.INTERVAL, HabitKind.TIMES -> base
            HabitKind.WEEKLY -> {
                val diff = (anchor.dayOfWeek.value - base.dayOfWeek.value + 7) % 7
                base.plusDays(diff.toLong())
            }
            HabitKind.MONTHLY -> {
                val dayThis = minOf(anchor.dayOfMonth, base.lengthOfMonth())
                val candidate = base.withDayOfMonth(dayThis)
                if (!candidate.isBefore(base)) {
                    candidate
                } else {
                    val nextM = base.plusMonths(1)
                    nextM.withDayOfMonth(minOf(anchor.dayOfMonth, nextM.lengthOfMonth()))
                }
            }
            HabitKind.YEARLY -> {
                val ymThis = YearMonth.of(base.year, anchor.monthValue)
                val candidate = LocalDate.of(base.year, anchor.monthValue, minOf(anchor.dayOfMonth, ymThis.lengthOfMonth()))
                if (!candidate.isBefore(base)) {
                    candidate
                } else {
                    val nextY = base.year + 1
                    val ymNext = YearMonth.of(nextY, anchor.monthValue)
                    LocalDate.of(nextY, anchor.monthValue, minOf(anchor.dayOfMonth, ymNext.lengthOfMonth()))
                }
            }
        }
    }

    private fun slotsOnDate(habit: Habit, dayStart: Long, dayEnd: Long, date: LocalDate, zone: ZoneId): List<Long> {
        if (!habit.enabled || habit.createdAt >= dayEnd) return emptyList()
        if (!matchesDate(habit, date, zone)) return emptyList()
        return when (habit.kind) {
            HabitKind.DAILY, HabitKind.WEEKLY, HabitKind.MONTHLY, HabitKind.YEARLY -> listOf(dayStart)
            HabitKind.TIMES -> minutesOn(habit.times, date, zone).filter { it >= habit.createdAt }
            HabitKind.INTERVAL -> minutesOn(intervalMinutes(habit), date, zone).filter { it >= habit.createdAt }
        }
    }

    fun openSlot(habit: Habit, now: Long, zone: ZoneId): Long? {
        val date = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        val start = date.atStartOfDay(zone).toInstant().toEpochMilli()
        val end = date.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
        return openSlotOnDate(habit, now, start, end, date, zone)
    }

    private fun openSlotOnDate(
        habit: Habit,
        now: Long,
        dayStart: Long,
        dayEnd: Long,
        date: LocalDate,
        zone: ZoneId,
    ): Long? {
        val slots = slotsOnDate(habit, dayStart, dayEnd, date, zone)
        if (slots.isEmpty()) return null
        if (isSingleSlotKind(habit.kind)) return slots.single()
        return slots.lastOrNull { it <= now } ?: slots.firstOrNull { it > now }
    }

    fun markId(habitId: String, slotAt: Long): String = "$habitId:$slotAt"

    fun done(marks: List<HabitMark>, habitId: String, slotAt: Long): Boolean =
        marks.any { it.habitId == habitId && it.slotAt == slotAt && it.done }

    fun toggle(marks: List<HabitMark>, habitId: String, slotAt: Long, now: Long): List<HabitMark> {
        val id = markId(habitId, slotAt)
        val prev = marks.find { it.id == id }
        val next = HabitMark(id, habitId, slotAt, done = prev?.done != true, updatedAt = now)
        return marks.filterNot { it.id == id } + next
    }

    fun graph(habits: List<Habit>, marks: List<HabitMark>, dayStarts: List<Long>, zone: ZoneId): List<DayStat> {
        val doneKeys = marks.asSequence().filter { it.done }.mapTo(HashSet()) { it.id }
        val activeHabits = habits.filter { it.enabled }
        return dayStarts.map { day ->
            val date = Instant.ofEpochMilli(day).atZone(zone).toLocalDate()
            val dayEnd = date.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
            var due = 0
            var completed = 0
            for (habit in activeHabits) {
                val slots = slotsOnDate(habit, day, dayEnd, date, zone)
                for (slot in slots) {
                    due++
                    if (markId(habit.id, slot) in doneKeys) completed++
                }
            }
            DayStat(day, completed, due)
        }
    }

    fun recentDayStarts(now: Long = System.currentTimeMillis(), days: Int = GRAPH_DAYS, zone: ZoneId = ZoneId.systemDefault()): List<Long> {
        val todayDate = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        return (days - 1 downTo 0).map { offset ->
            todayDate.minusDays(offset.toLong()).atStartOfDay(zone).toInstant().toEpochMilli()
        }
    }

    fun dayLabel(stat: DayStat): String = "${stat.completed} of ${stat.due} · ${stat.percent}%"

    fun pageAfterSwipe(page: Int, dx: Float, threshold: Float): Int = when {
        dx <= -threshold -> 1
        dx >= threshold -> 0
        else -> page
    }

    fun reminderAt(habit: Habit, slotAt: Long, zone: ZoneId): Long = when {
        isSingleSlotKind(habit.kind) -> atMinute(slotAt, habit.times.firstOrNull() ?: DEFAULT_MINUTE, zone)
        else -> slotAt
    }

    private fun reminderAtOnDate(habit: Habit, slotAt: Long, date: LocalDate, zone: ZoneId): Long = when {
        isSingleSlotKind(habit.kind) -> atMinute(date, habit.times.firstOrNull() ?: DEFAULT_MINUTE, zone)
        else -> slotAt
    }

    fun dueReminders(
        habits: List<Habit>,
        marks: List<HabitMark>,
        now: Long,
        reminded: Set<String>,
        zone: ZoneId,
    ): List<HabitReminder> = buildList {
        val doneKeys = marks.asSequence().filter { it.done }.mapTo(HashSet()) { it.id }
        val todayDate = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        val todayStart = todayDate.atStartOfDay(zone).toInstant().toEpochMilli()
        val todayEnd = todayDate.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
        for (habit in habits) {
            if (!habit.enabled || !habit.remind) continue
            val slot = openSlotOnDate(habit, now, todayStart, todayEnd, todayDate, zone) ?: continue
            val key = markId(habit.id, slot)
            if (key in doneKeys || key in reminded) continue
            if (now < reminderAtOnDate(habit, slot, todayDate, zone)) continue
            add(HabitReminder(habit.id, slot, habit.name))
        }
    }

    fun dueReminder(
        habits: List<Habit>,
        marks: List<HabitMark>,
        now: Long,
        reminded: Set<String>,
        zone: ZoneId,
    ): HabitReminder? = dueReminders(habits, marks, now, reminded, zone).firstOrNull()

    fun pruneReminded(
        reminded: Set<String>,
        now: Long,
        maxAgeMs: Long = REMINDED_MAX_AGE_MS,
    ): Set<String> {
        val cutoff = now - maxAgeMs
        return reminded.filterTo(LinkedHashSet<String>()) { key ->
            val slot = key.substringAfterLast(':', "").toLongOrNull() ?: return@filterTo false
            slot >= cutoff
        }
    }

    fun nextReminderAt(
        habits: List<Habit>,
        marks: List<HabitMark>,
        now: Long,
        zone: ZoneId,
        reminded: Set<String> = emptySet(),
    ): Long? {
        val doneKeys = marks.asSequence().filter { it.done }.mapTo(HashSet()) { it.id }
        var next: Long? = null
        val todayDate = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        val todayStart = todayDate.atStartOfDay(zone).toInstant().toEpochMilli()
        val tomorrowDate = todayDate.plusDays(1)
        val tomorrowStart = tomorrowDate.atStartOfDay(zone).toInstant().toEpochMilli()
        for (habit in habits) {
            if (!habit.enabled || !habit.remind) continue
            var foundForHabit = false
            val todaySlots = slotsOnDate(habit, todayStart, tomorrowStart, todayDate, zone)
            val openToday = if (todaySlots.isEmpty()) {
                null
            } else if (isSingleSlotKind(habit.kind)) {
                todaySlots.single()
            } else {
                todaySlots.lastOrNull { it <= now } ?: todaySlots.firstOrNull { it > now }
            }
            for (slot in todaySlots) {
                val key = markId(habit.id, slot)
                if (key in doneKeys || key in reminded) continue
                val at = reminderAtOnDate(habit, slot, todayDate, zone)
                if (at <= now) {
                    if (openToday == slot) {
                        next = now
                        foundForHabit = true
                    }
                    continue
                }
                if (next == null || at < next) next = at
                foundForHabit = true
            }
            if (foundForHabit) continue
            var candidateDate = nextMatchingDate(habit, tomorrowDate, zone)
            repeat(2) {
                val candStart = candidateDate.atStartOfDay(zone).toInstant().toEpochMilli()
                if (next != null && candStart >= next!!) return@repeat
                val candEnd = candidateDate.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
                val candSlots = slotsOnDate(habit, candStart, candEnd, candidateDate, zone)
                for (slot in candSlots) {
                    val key = markId(habit.id, slot)
                    if (key in doneKeys || key in reminded) continue
                    val at = reminderAtOnDate(habit, slot, candidateDate, zone)
                    if (at > now && (next == null || at < next!!)) {
                        next = at
                        foundForHabit = true
                    }
                }
                if (foundForHabit) return@repeat
                candidateDate = nextMatchingDate(habit, candidateDate.plusDays(1), zone)
            }
        }
        return next
    }

    fun scheduleLabel(habit: Habit, zone: ZoneId = ZoneId.systemDefault()): String {
        val base = when (habit.kind) {
            HabitKind.DAILY -> {
                val minute = habit.times.firstOrNull() ?: DEFAULT_MINUTE
                if (minute == DEFAULT_MINUTE) "daily" else "daily at ${formatMinute(minute)}"
            }
            HabitKind.WEEKLY -> {
                val minute = habit.times.firstOrNull() ?: DEFAULT_MINUTE
                val anchor = anchorDate(habit, zone)
                val dayPart = "weekly on ${weekdayName(anchor.dayOfWeek)}"
                if (minute == DEFAULT_MINUTE) dayPart else "$dayPart at ${formatMinute(minute)}"
            }
            HabitKind.MONTHLY -> {
                val minute = habit.times.firstOrNull() ?: DEFAULT_MINUTE
                val anchor = anchorDate(habit, zone)
                val dayPart = "monthly on the ${ordinal(anchor.dayOfMonth)}"
                if (minute == DEFAULT_MINUTE) dayPart else "$dayPart at ${formatMinute(minute)}"
            }
            HabitKind.YEARLY -> {
                val minute = habit.times.firstOrNull() ?: DEFAULT_MINUTE
                val anchor = anchorDate(habit, zone)
                val dayPart = "yearly on ${shortMonthName(anchor.monthValue)} ${anchor.dayOfMonth}"
                if (minute == DEFAULT_MINUTE) dayPart else "$dayPart at ${formatMinute(minute)}"
            }
            HabitKind.INTERVAL -> {
                val every = if (habit.everyMinutes % 60 == 0) "every ${habit.everyMinutes / 60} hours" else "every ${habit.everyMinutes} minutes"
                val start = habit.times.firstOrNull() ?: DEFAULT_MINUTE
                if (start == DEFAULT_MINUTE) every else "$every from ${formatMinute(start)}"
            }
            HabitKind.TIMES -> habit.times.joinToString(" and ") { formatMinute(it) }
        }
        return if (habit.remind) base else "$base · alarm off"
    }

    fun formatMinute(minute: Int): String {
        val h24 = minute / 60
        val m = minute % 60
        val ap = if (h24 < 12) "am" else "pm"
        val h = if (h24 % 12 == 0) 12 else h24 % 12
        return if (m == 0) "$h$ap" else "$h:${m.toString().padStart(2, '0')}$ap"
    }

    fun mergeHabits(a: List<Habit>, b: List<Habit>): List<Habit> {
        val map = LinkedHashMap<String, Habit>()
        (a + b).forEach { item ->
            val prev = map[item.id]
            map[item.id] = if (prev == null) item else mergeHabit(prev, item)
        }
        return map.values.toList()
    }

    fun mergeHabit(a: Habit, b: Habit): Habit {
        val au = maxOf(a.updatedAt, a.createdAt)
        val bu = maxOf(b.updatedAt, b.createdAt)
        val content = when {
            au != bu -> if (au > bu) a else b
            !a.enabled && b.enabled -> a
            !b.enabled && a.enabled -> b
            else -> b
        }
        val orderSource = when {
            a.orderedAt != b.orderedAt -> if (a.orderedAt > b.orderedAt) a else b
            a.order != 0L && b.order == 0L -> a
            b.order != 0L && a.order == 0L -> b
            else -> content
        }
        return if (orderSource === content) content
        else content.copy(order = orderSource.order, orderedAt = orderSource.orderedAt)
    }

    fun mergeMarks(a: List<HabitMark>, b: List<HabitMark>): List<HabitMark> {
        val map = LinkedHashMap<String, HabitMark>()
        (a + b).forEach { item ->
            val prev = map[item.id]
            map[item.id] = if (prev == null || item.updatedAt >= prev.updatedAt) item else prev
        }
        return map.values.toList()
    }

    private fun intervalMinutes(habit: Habit): List<Int> {
        val step = habit.everyMinutes
        if (step <= 0) return emptyList()
        val phase = (habit.times.firstOrNull() ?: DEFAULT_MINUTE).mod(step)
        return generateSequence(phase) { it + step }.takeWhile { it < DAY_MINUTES }.toList()
    }

    private fun atMinute(dayStart: Long, minute: Int, zone: ZoneId): Long =
        atMinute(Instant.ofEpochMilli(dayStart).atZone(zone).toLocalDate(), minute, zone)

    private fun atMinute(date: LocalDate, minute: Int, zone: ZoneId): Long {
        val clamped = minute.coerceIn(0, DAY_MINUTES - 1)
        return ZonedDateTime.of(date, LocalTime.of(clamped / 60, clamped % 60), zone).toInstant().toEpochMilli()
    }

    private fun minutesOn(minutes: List<Int>, date: LocalDate, zone: ZoneId): List<Long> =
        minutes.map { atMinute(date, it, zone) }.distinct().sorted()

    private data class ClockHit(val minute: Int, val range: IntRange)

    private fun clockHits(text: String): List<ClockHit> {
        val found = mutableListOf<ClockHit>()
        NAMED.findAll(text).forEach { match ->
            val minute = if (match.groupValues[1].equals("midnight", ignoreCase = true)) 0 else 12 * 60
            found += ClockHit(minute, match.range)
        }
        AMPM.findAll(text).forEach { match ->
            ampmMinute(match)?.let { found += ClockHit(it, match.range) }
        }
        COLON.findAll(text).forEach { match ->
            val hour = match.groupValues[1].toInt()
            val minute = match.groupValues[2].toInt()
            if (hour in 0..23 && minute in 0..59) found += ClockHit(hour * 60 + minute, match.range)
        }
        COMPACT.findAll(text).forEach { match ->
            compactMinute(match.value)?.let { found += ClockHit(it, match.range) }
        }
        return found
            .sortedWith(compareBy<ClockHit> { it.range.first }.thenByDescending { it.range.last })
            .fold(mutableListOf()) { kept, hit ->
                if (kept.none { it.range.first <= hit.range.last && hit.range.first <= it.range.last }) kept += hit
                kept
            }
    }

    private fun ampmMinute(match: MatchResult): Int? {
        var hour = match.groupValues[1].toIntOrNull() ?: return null
        val minute = match.groupValues[2].toIntOrNull() ?: 0
        if (hour !in 1..12 || minute !in 0..59) return null
        if (hour == 12) hour = 0
        if (match.groupValues[3].startsWith("p", ignoreCase = true)) hour += 12
        return hour * 60 + minute
    }

    private fun compactMinute(raw: String): Int? {
        val hour = if (raw.length == 3) raw.take(1).toInt() else raw.take(2).toInt()
        val minute = raw.takeLast(2).toInt()
        if (hour !in 0..23 || minute !in 0..59) return null
        return hour * 60 + minute
    }

    private fun cleanName(raw: String): String {
        var text = raw
        clockHits(text).sortedByDescending { it.range.first }.forEach { hit ->
            text = text.removeRange(hit.range)
        }
        return text.replace(FILLER, " ").replace(WS, " ").trim()
    }

    private fun parseMonth(raw: String): Int = when (raw.lowercase().take(3)) {
        "jan" -> 1
        "feb" -> 2
        "mar" -> 3
        "apr" -> 4
        "may" -> 5
        "jun" -> 6
        "jul" -> 7
        "aug" -> 8
        "sep" -> 9
        "oct" -> 10
        "nov" -> 11
        "dec" -> 12
        else -> 0
    }

    private fun maxMonthDay(month: Int): Int = when (month) {
        2 -> 29
        4, 6, 9, 11 -> 30
        else -> 31
    }

    private fun parseWeekday(raw: String): DayOfWeek? = when (raw.lowercase().take(3)) {
        "mon" -> DayOfWeek.MONDAY
        "tue" -> DayOfWeek.TUESDAY
        "wed" -> DayOfWeek.WEDNESDAY
        "thu" -> DayOfWeek.THURSDAY
        "fri" -> DayOfWeek.FRIDAY
        "sat" -> DayOfWeek.SATURDAY
        "sun" -> DayOfWeek.SUNDAY
        else -> null
    }

    private fun nextWeeklyDate(today: LocalDate, target: DayOfWeek): LocalDate {
        val diff = (target.value - today.dayOfWeek.value + 7) % 7
        return today.plusDays(diff.toLong())
    }

    private fun nextMonthlyDate(today: LocalDate, day: Int): LocalDate {
        if (day <= today.lengthOfMonth()) {
            val candidate = today.withDayOfMonth(day)
            if (!candidate.isBefore(today)) return candidate
            val nextMonth = today.plusMonths(1)
            if (day <= nextMonth.lengthOfMonth()) return nextMonth.withDayOfMonth(day)
            return candidate
        }
        // Every month with < 31 days is preceded by a 31-day month; anchoring there preserves
        // the exact target day (29/30/31) while firing on the clamped last day of this month.
        val prevMonth = today.minusMonths(1)
        return prevMonth.withDayOfMonth(minOf(day, prevMonth.lengthOfMonth()))
    }

    private fun nextYearlyDate(today: LocalDate, month: Int, day: Int): LocalDate {
        if (month == 2 && day == 29) {
            var y = today.year
            while (true) {
                if (YearMonth.of(y, 2).lengthOfMonth() == 29) {
                    val candidate = LocalDate.of(y, 2, 29)
                    if (!candidate.isBefore(today)) return candidate
                }
                y++
            }
        }
        val thisYear = LocalDate.of(today.year, month, day)
        return if (!thisYear.isBefore(today)) thisYear else LocalDate.of(today.year + 1, month, day)
    }
}
