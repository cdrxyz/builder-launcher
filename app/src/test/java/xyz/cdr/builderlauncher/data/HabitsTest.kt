package xyz.cdr.builderlauncher.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class HabitsTest {
    private val zone = ZoneId.of("America/Toronto")
    private val day = LocalDate.of(2026, 11, 15)
    private val morning = day.atTime(6, 0).atZone(zone).toInstant().toEpochMilli()

    @Test
    fun parsesDailyEveryFourHoursAndTwoClockTimes() {
        val daily = Habits.parse("stretch daily", morning)!!
        assertEquals("stretch", daily.name)
        assertEquals(HabitKind.DAILY, daily.kind)
        assertEquals(8 * 60, daily.times.single())

        val timed = Habits.parse("vitamins daily at 9am", morning)!!
        assertEquals("vitamins", timed.name)
        assertEquals(HabitKind.DAILY, timed.kind)
        assertEquals(9 * 60, timed.times.single())

        val water = Habits.parse("water every 4 hours", morning)!!
        assertEquals("water", water.name)
        assertEquals(HabitKind.INTERVAL, water.kind)
        assertEquals(4 * 60, water.everyMinutes)
        assertEquals(8 * 60, water.times.single())

        val started = Habits.parse("water every 4 hours starting at 8am", morning)!!
        assertEquals(8 * 60, started.times.single())

        val meds = Habits.parse("meds 7am and 7pm daily", morning)!!
        assertEquals("meds", meds.name)
        assertEquals(HabitKind.TIMES, meds.kind)
        assertEquals(listOf(7 * 60, 19 * 60), meds.times)

        assertNull(Habits.parse("every 5 hours starting at 8am", morning))
        assertNull(Habits.parse("daily", morning))
    }

    @Test
    fun parsesNamedClocksInEitherOrder() {
        val noon = Habits.parse("daily at noon Vitamin D", morning)!!
        assertEquals("Vitamin D", noon.name)
        assertEquals(HabitKind.DAILY, noon.kind)
        assertEquals(12 * 60, noon.times.single())

        val reversed = Habits.parse("Vitamin D at noon", morning)!!
        assertEquals("Vitamin D", reversed.name)
        assertEquals(12 * 60, reversed.times.single())

        val midnight = Habits.parse("every day at midnight stretch", morning)!!
        assertEquals("stretch", midnight.name)
        assertEquals(0, midnight.times.single())

        val shorthand = Habits.parse("vitamins daily at 9a", morning)!!
        assertEquals(9 * 60, shorthand.times.single())

        val compact = Habits.parse("meds daily at 0730", morning)!!
        assertEquals(7 * 60 + 30, compact.times.single())

        val started = Habits.parse("water every 4 hours starting at noon", morning)!!
        assertEquals(12 * 60, started.times.single())

        val both = Habits.parse("meds noon and midnight", morning)!!
        assertEquals(HabitKind.TIMES, both.kind)
        assertEquals(listOf(0, 12 * 60), both.times)
        assertEquals("meds", both.name)

        assertNull(Habits.parse("at noon", morning))
        assertEquals("afternoon walk", Habits.parse("afternoon walk daily", morning)!!.name)
    }

    @Test
    fun phraseRoundTripsAndEditKeepsTheId() {
        val draft = Habits.parse("daily at noon Vitamin D", morning)!!
        val again = Habits.parse(Habits.phrase(draft), morning)!!
        assertEquals(draft.name, again.name)
        assertEquals(draft.kind, again.kind)
        assertEquals(draft.times, again.times)

        val saved = habit(draft, id = "d", createdAt = morning)
        val edited = Habits.applyEdit(saved, Habits.parse("Vitamin D daily at 9pm", morning)!!, morning + 5)
        assertEquals("d", edited.id)
        assertEquals(morning, edited.createdAt)
        assertEquals(21 * 60, edited.times.single())
        assertEquals(morning + 5, edited.updatedAt)
        assertTrue(edited.enabled)
    }

    @Test
    fun openSlotIsTheCurrentWindowAndACheckClearsIt() {
        val meds = habit(Habits.parse("meds 7am and 7pm", morning)!!, createdAt = morning - 86_400_000L)
        val beforeSeven = Habits.dayStart(morning, zone) + 6 * 3_600_000L
        val slot = Habits.openSlot(meds, beforeSeven, zone)!!
        assertEquals(Habits.dayStart(morning, zone) + 7 * 3_600_000L, slot)

        val checked = Habits.toggle(emptyList(), meds.id, slot, beforeSeven)
        assertTrue(Habits.done(checked, meds.id, slot))
        assertNull(Habits.dueReminder(listOf(meds), checked, beforeSeven + 3_600_000L, emptySet(), zone))

        val cleared = Habits.toggle(checked, meds.id, slot, beforeSeven + 1)
        assertFalse(Habits.done(cleared, meds.id, slot))
    }

    @Test
    fun graphCountsCompletedSlotsAgainstTheDayTotal() {
        val day = Habits.dayStart(morning, zone)
        val stretch = habit(Habits.parse("stretch daily", morning)!!, createdAt = day - 86_400_000L)
        val meds = habit(Habits.parse("meds 7am and 7pm", morning)!!, id = "meds", createdAt = day - 86_400_000L)
        val slots = Habits.slotsOnDay(meds, day, zone)
        assertEquals(2, slots.size)
        val marks = Habits.toggle(emptyList(), stretch.id, day, morning)
        val stats = Habits.graph(listOf(stretch, meds), marks, listOf(day), zone)
        assertEquals(1, stats.single().completed)
        assertEquals(3, stats.single().due)
        assertEquals(33, stats.single().percent)
        assertEquals("1 of 3 · 33%", Habits.dayLabel(stats.single()))
    }

    @Test
    fun swipeOnTasksRevealsHabitsAndBack() {
        assertEquals(1, Habits.pageAfterSwipe(0, -80f, 48f))
        assertEquals(0, Habits.pageAfterSwipe(0, -10f, 48f))
        assertEquals(0, Habits.pageAfterSwipe(1, 80f, 48f))
    }

    @Test
    fun reminderFiresAtTheSlotAndNotAfterACheck() {
        val water = habit(Habits.parse("water every 4 hours starting at 8am", morning)!!, createdAt = morning - 86_400_000L)
        val eight = Habits.dayStart(morning, zone) + 8 * 3_600_000L
        val due = Habits.dueReminder(listOf(water), emptyList(), eight, emptySet(), zone)
        assertEquals(water.id, due?.habitId)
        assertEquals(eight, due?.slotAt)
        val marks = Habits.toggle(emptyList(), water.id, eight, eight)
        assertNull(Habits.dueReminder(listOf(water), marks, eight, emptySet(), zone))
    }

    @Test
    fun nextReminderAtSkipsAlreadyRemindedSlot() {
        val water = habit(Habits.parse("water every 4 hours starting at 8am", morning)!!, createdAt = morning - 86_400_000L)
        val eight = day.atTime(8, 0).atZone(zone).toInstant().toEpochMilli()
        val noon = day.atTime(12, 0).atZone(zone).toInstant().toEpochMilli()
        val atEight = eight + 5_000L
        assertEquals(atEight, Habits.nextReminderAt(listOf(water), emptyList(), atEight, zone))
        assertEquals(
            noon,
            Habits.nextReminderAt(listOf(water), emptyList(), atEight, zone, setOf(Habits.markId(water.id, eight))),
        )

        val stretch = habit(Habits.parse("stretch daily", morning)!!, id = "stretch", createdAt = morning - 86_400_000L)
        val todaySlot = Habits.dayStart(morning, zone)
        val tomorrowEight = day.plusDays(1).atTime(8, 0).atZone(zone).toInstant().toEpochMilli()
        assertEquals(
            tomorrowEight,
            Habits.nextReminderAt(listOf(stretch), emptyList(), atEight, zone, setOf(Habits.markId(stretch.id, todaySlot))),
        )
    }

    @Test
    fun dueRemindersReturnsAllDueHabitsAtOnce() {
        val stretch = habit(Habits.parse("stretch daily", morning)!!, id = "h1", createdAt = morning - 86_400_000L)
        val vitamins = habit(Habits.parse("vitamins daily at 8am", morning)!!, id = "h2", createdAt = morning - 86_400_000L)
        val meds = habit(Habits.parse("meds daily at 9am", morning)!!, id = "h3", createdAt = morning - 86_400_000L)
        val eight = day.atTime(8, 0).atZone(zone).toInstant().toEpochMilli()
        val due = Habits.dueReminders(listOf(stretch, vitamins, meds), emptyList(), eight, emptySet(), zone)
        assertEquals(listOf("h1", "h2"), due.map { it.habitId })
        val remaining = Habits.dueReminders(
            listOf(stretch, vitamins, meds),
            emptyList(),
            eight,
            setOf(Habits.markId("h1", due[0].slotAt)),
            zone,
        )
        assertEquals(listOf("h2"), remaining.map { it.habitId })
    }

    @Test
    fun pruneRemindedDropsEntriesOlderThanSevenDays() {
        val now = day.atTime(12, 0).atZone(zone).toInstant().toEpochMilli()
        val recent = Habits.markId("h1", now - 6L * 24 * 60 * 60 * 1_000L)
        val boundary = Habits.markId("h2", now - Habits.REMINDED_MAX_AGE_MS)
        val stale = Habits.markId("h3", now - Habits.REMINDED_MAX_AGE_MS - 1L)
        val kept = Habits.pruneReminded(setOf(recent, boundary, stale, "broken"), now)
        assertEquals(setOf(recent, boundary), kept)
    }

    @Test
    fun dstTransitionsKeepWallClockReminderAndSlotTimes() {
        val springForward = LocalDate.of(2026, 3, 8)
        val springStart = springForward.atStartOfDay(zone).toInstant().toEpochMilli()
        val stretchSpring = habit(Habits.parse("stretch daily at 8am", springStart)!!, id = "ss", createdAt = springStart - 86_400_000L)
        val medsSpring = habit(Habits.parse("meds 7am and 7pm", springStart)!!, id = "ms", createdAt = springStart - 86_400_000L)
        assertEquals(
            springForward.atTime(8, 0).atZone(zone).toInstant().toEpochMilli(),
            Habits.reminderAt(stretchSpring, springStart, zone),
        )
        assertEquals(
            listOf(
                springForward.atTime(7, 0).atZone(zone).toInstant().toEpochMilli(),
                springForward.atTime(19, 0).atZone(zone).toInstant().toEpochMilli(),
            ),
            Habits.slotsOnDay(medsSpring, springStart, zone),
        )
        assertEquals(
            springForward.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli(),
            Habits.plusDays(springStart, 1, zone),
        )

        val fallBack = LocalDate.of(2026, 11, 1)
        val fallStart = fallBack.atStartOfDay(zone).toInstant().toEpochMilli()
        val stretchFall = habit(Habits.parse("stretch daily at 8am", fallStart)!!, id = "sf", createdAt = fallStart - 86_400_000L)
        val medsFall = habit(Habits.parse("meds 7am and 7pm", fallStart)!!, id = "mf", createdAt = fallStart - 86_400_000L)
        assertEquals(
            fallBack.atTime(8, 0).atZone(zone).toInstant().toEpochMilli(),
            Habits.reminderAt(stretchFall, fallStart, zone),
        )
        assertEquals(
            listOf(
                fallBack.atTime(7, 0).atZone(zone).toInstant().toEpochMilli(),
                fallBack.atTime(19, 0).atZone(zone).toInstant().toEpochMilli(),
            ),
            Habits.slotsOnDay(medsFall, fallStart, zone),
        )
        assertEquals(
            fallBack.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli(),
            Habits.plusDays(fallStart, 1, zone),
        )
    }

    @Test
    fun reorderMovesHabitsAndNewHabitStaysAtTop() {
        val h1 = habit(Habits.parse("stretch daily", morning)!!, id = "h1", createdAt = morning - 3_000L)
        val h2 = habit(Habits.parse("water every 4 hours", morning)!!, id = "h2", createdAt = morning - 2_000L)
        val h3 = habit(Habits.parse("meds 7am and 7pm", morning)!!, id = "h3", createdAt = morning - 1_000L)
        assertEquals(listOf("h3", "h2", "h1"), Habits.ordered(listOf(h1, h2, h3)).map { it.id })

        val moved = Habits.move(listOf(h1, h2, h3), from = 2, to = 0, now = morning)
        assertEquals(listOf("h1", "h3", "h2"), Habits.ordered(moved).map { it.id })
        assertTrue(moved.all { it.orderedAt == morning })

        val fresh = habit(Habits.parse("read daily at 9pm", morning + 10)!!, id = "h4", createdAt = morning + 10)
        assertEquals(listOf("h4", "h1", "h3", "h2"), Habits.ordered(moved + fresh).map { it.id })
    }

    @Test
    fun mergeHabitKeepsOrderIndependentOfContentEdits() {
        val base = habit(Habits.parse("stretch daily at 8am", morning)!!, id = "h1", createdAt = morning)
        val reordered = base.copy(order = 999L, orderedAt = morning + 50, updatedAt = morning + 5)
        val edited = base.copy(name = "morning stretch", times = listOf(9 * 60), remind = false, updatedAt = morning + 40, order = 10L, orderedAt = morning + 10)

        val ab = Habits.mergeHabit(reordered, edited)
        val ba = Habits.mergeHabit(edited, reordered)
        assertEquals("morning stretch", ab.name)
        assertEquals(listOf(9 * 60), ab.times)
        assertFalse(ab.remind)
        assertEquals(999L, ab.order)
        assertEquals(morning + 50, ab.orderedAt)
        assertEquals(ab, ba)
    }

    @Test
    fun perHabitRemindOffSkipsRemindersAndLabelsSchedule() {
        val quiet = habit(Habits.parse("stretch daily at 8am", morning)!!, id = "q", createdAt = morning - 86_400_000L)
            .copy(remind = false)
        val eight = day.atTime(8, 0).atZone(zone).toInstant().toEpochMilli()
        assertNull(Habits.dueReminder(listOf(quiet), emptyList(), eight, emptySet(), zone))
        assertNull(Habits.nextReminderAt(listOf(quiet), emptyList(), eight, zone))
        assertEquals("daily · alarm off", Habits.scheduleLabel(quiet))

        val edited = Habits.applyEdit(
            quiet.copy(order = 42L, orderedAt = morning),
            HabitDraft(name = "stretch", kind = HabitKind.DAILY, times = listOf(10 * 60), remind = true),
            morning + 100,
        )
        assertTrue(edited.remind)
        assertEquals(42L, edited.order)
        assertEquals(morning, edited.orderedAt)
        assertEquals("daily at 10am", Habits.scheduleLabel(edited))
    }

    private fun habit(draft: HabitDraft, id: String = "h", createdAt: Long = morning) = Habit(
        id = id,
        name = draft.name,
        kind = draft.kind,
        everyMinutes = draft.everyMinutes,
        times = draft.times,
        createdAt = createdAt,
        updatedAt = createdAt,
    )
}
