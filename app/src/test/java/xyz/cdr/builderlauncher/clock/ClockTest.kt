package xyz.cdr.builderlauncher.clock

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

class ClockTest {
    @Test
    fun formatsTimer() {
        assertEquals("5:00", Clock.formatTimer(5 * 60_000L))
        assertEquals("0:01", Clock.formatTimer(1L))
        assertEquals("1:01:01", Clock.formatTimer((3600 + 61) * 1000L))
    }

    @Test
    fun parseTimerMinutesAndClock() {
        assertEquals(5 * 60_000L, Clock.parseTimer("5"))
        assertEquals(90_000L, Clock.parseTimer("1:30"))
        assertEquals(45_000L, Clock.parseTimer("45s"))
        assertEquals(8 * 60_000L, Clock.parseTimer("8 minutes"))
        assertEquals(8 * 60_000L, Clock.parseTimer("8 min"))
        assertNull(Clock.parseTimer("abc"))
        assertNull(Clock.parseTimer("1:99"))
    }

    @Test
    fun parseLabeledTimer() {
        val pasta = Clock.parseTimerInput("Pasta 8 minutes")!!
        assertEquals(8 * 60_000L, pasta.durationMs)
        assertEquals("Pasta", pasta.label)
        val reverse = Clock.parseTimerInput("8 minutes Pasta")!!
        assertEquals(8 * 60_000L, reverse.durationMs)
        assertEquals("Pasta", reverse.label)
        val bare = Clock.parseTimerInput("eggs 3")!!
        assertEquals(3 * 60_000L, bare.durationMs)
        assertEquals("eggs", bare.label)
        assertEquals("", Clock.parseTimerInput("5")!!.label)
    }

    @Test
    fun parseAlarmTwelveAndTwentyFour() {
        assertEquals(7 to 30, Clock.parseAlarm("7:30"))
        assertEquals(19 to 0, Clock.parseAlarm("7pm"))
        assertEquals(0 to 0, Clock.parseAlarm("12am"))
        assertEquals(12 to 0, Clock.parseAlarm("12:00pm"))
        assertEquals(7 to 30, Clock.parseAlarm("0730"))
        assertNull(Clock.parseAlarm("25:00"))
    }

    @Test
    fun parseLabeledRecurringAlarm() {
        val garbage = Clock.parseAlarmInput("Take out garbage Wednesdays 10:30pm")!!
        assertEquals(22, garbage.hour)
        assertEquals(30, garbage.minute)
        assertEquals("Take out garbage", garbage.label)
        assertEquals(setOf(3), garbage.days)
        val gym = Clock.parseAlarmInput("Gym weekdays 6:30")!!
        assertEquals(6, gym.hour)
        assertEquals(30, gym.minute)
        assertEquals("Gym", gym.label)
        assertEquals((1..5).toSet(), gym.days)
        val plain = Clock.parseAlarmInput("7:30am")!!
        assertEquals(7, plain.hour)
        assertEquals(30, plain.minute)
        assertEquals("", plain.label)
        assertTrue(plain.days.isEmpty())
    }

    @Test
    fun parseIntervalAlarmSeries() {
        val advil = Clock.parseAlarmInputs("Advil every 4 hours starting at 8pm")
        assertEquals(
            listOf(0 to 0, 4 to 0, 8 to 0, 12 to 0, 16 to 0, 20 to 0),
            advil.map { it.hour to it.minute },
        )
        assertTrue(advil.all { it.label == "Advil" && it.days.isEmpty() })

        val dose = Clock.parseAlarmInputs("every 6 hours starting at 9:30am ibuprofen")
        assertEquals(
            listOf(3 to 30, 9 to 30, 15 to 30, 21 to 30),
            dose.map { it.hour to it.minute },
        )
        assertTrue(dose.all { it.label == "ibuprofen" })

        val gym = Clock.parseAlarmInputs("Gym every 12 hours from 6am weekdays")
        assertEquals(listOf(6 to 0, 18 to 0), gym.map { it.hour to it.minute })
        assertTrue(gym.all { it.label == "Gym" && it.days == (1..5).toSet() })

        val compact = Clock.parseAlarmInputs("Advil every 4h starting at 20:00")
        assertEquals(
            listOf(0 to 0, 4 to 0, 8 to 0, 12 to 0, 16 to 0, 20 to 0),
            compact.map { it.hour to it.minute },
        )

        assertTrue(Clock.parseAlarmInputs("every 5 hours starting at 8pm").isEmpty())
        assertTrue(Clock.parseAlarmInputs("Advil every 4 hours").isEmpty())
        assertTrue(Clock.parseAlarmInputs("every 4.5 hours starting at 8pm").isEmpty())
        assertEquals(1, Clock.parseAlarmInputs("Take out garbage Wednesdays 10:30pm").size)

        val reordered = Clock.parseAlarmInputs("starting at 8pm every 4 hours Advil")
        assertEquals(
            listOf(0 to 0, 4 to 0, 8 to 0, 12 to 0, 16 to 0, 20 to 0),
            reordered.map { it.hour to it.minute },
        )
        assertTrue(reordered.all { it.label == "Advil" })

        val comma = Clock.parseAlarmInputs("Advil every 4 hours, starting at 8pm")
        assertEquals(6, comma.size)
        assertTrue(comma.all { it.label == "Advil" })

        val daily = Clock.parseAlarmInputs("every 24 hours starting at 8pm")
        assertEquals(listOf(20 to 0), daily.map { it.hour to it.minute })
        assertEquals("", daily.single().label)

        val minutes = Clock.parseAlarmInputs("every 90 minutes starting at 8pm")
        assertEquals(16, minutes.size)
        assertEquals(20 to 0, minutes.first { it.hour == 20 }.let { it.hour to it.minute })
        assertEquals(21 to 30, minutes.first { it.hour == 21 }.let { it.hour to it.minute })
        assertTrue(minutes.all { it.label == "" })

        val attack = Clock.parseAlarmInputs("every 4 hours attack at 9pm")
        assertEquals(6, attack.size)
        assertTrue(attack.all { it.label == "attack" })
        assertTrue(attack.any { it.hour == 21 && it.minute == 0 })

        val fromWork = Clock.parseAlarmInputs("Call mom from work every 4 hours starting at 8pm")
        assertEquals(6, fromWork.size)
        assertTrue(fromWork.all { it.label == "Call mom from work" })

        val starts = Clock.parseAlarmInputs("every 4 hours starts at 9pm")
        assertEquals(6, starts.size)
        assertTrue(starts.all { it.label == "" })
        assertTrue(starts.any { it.hour == 21 && it.minute == 0 })
    }

    @Test
    fun formatDaysAndAlarmStatus() {
        assertEquals("", Clock.formatDays(emptySet()))
        assertEquals("Wed", Clock.formatDays(setOf(3)))
        assertEquals("weekdays", Clock.formatDays((1..5).toSet()))
        assertEquals("weekends", Clock.formatDays(setOf(6, 7)))
        assertEquals("daily", Clock.formatDays((1..7).toSet()))
        val alarm = ClockAlarm(id = "1", hour = 22, minute = 30, label = "Take out garbage", days = setOf(3))
        assertEquals("on  Wed", Clock.alarmStatus(alarm))
        assertEquals("off", Clock.alarmStatus(alarm.copy(enabled = false, days = emptySet())))
        val now = 3_000_000L
        val snoozed = Clock.snooze(alarm, now)
        assertTrue(Clock.snoozed(snoozed, now))
        assertEquals("snoozed  8 min", Clock.alarmStatus(snoozed, now))
        assertEquals("snoozed  1 min", Clock.alarmStatus(snoozed, now + Clock.SNOOZE_MS - 1_000L))
        assertEquals("on  Wed", Clock.alarmStatus(Clock.acknowledge(snoozed, now), now))
        assertFalse(Clock.snoozed(Clock.acknowledge(snoozed, now), now))
    }

    @Test
    fun homeClockShowsCountdownWhileTimerRuns() {
        val now = 1_000_000L
        val idle = TimerState(durationMs = 60_000, remainingMs = 60_000)
        assertEquals("15:42", Clock.homeClockLabel(idle, now, "15:42"))
        val running = Clock.start(idle, now)
        assertEquals("0:30", Clock.homeClockLabel(running, now + 30_000, "15:42"))
        val paused = Clock.pause(running, now + 20_000)
        assertEquals("15:42", Clock.homeClockLabel(paused, now + 20_000, "15:42"))
        val snoozed = Clock.snooze(ClockAlarm(id = "a", hour = 6, minute = 30), now)
        assertEquals("7:30", Clock.homeClockLabel(idle, listOf(snoozed), now + 30_000, "15:42"))
        assertEquals("0:30", Clock.homeClockLabel(running, listOf(snoozed), now + 30_000, "15:42"))
        val later = Clock.snooze(ClockAlarm(id = "b", hour = 7, minute = 0), now + 60_000)
        assertEquals(snoozed.id, Clock.activeSnooze(listOf(later, snoozed), now)?.id)
    }

    @Test
    fun homeTickSlowsWhenIdle() {
        assertEquals(Clock.TIMER_TICK_MS, Clock.homeTickMs(timerRunning = true, analog = true))
        assertEquals(Clock.ANALOG_TICK_MS, Clock.homeTickMs(timerRunning = false, analog = true))
        assertEquals(Clock.DIGITAL_TICK_MS, Clock.homeTickMs(timerRunning = false, analog = false))
    }

    @Test
    fun startPauseReset() {
        val now = 1_000_000L
        val started = Clock.start(TimerState(durationMs = 60_000, remainingMs = 60_000), now)
        assertTrue(started.running)
        assertEquals(now + 60_000, started.endsAt)
        assertEquals(30_000L, Clock.remainingMs(started, now + 30_000))
        val paused = Clock.pause(started, now + 20_000)
        assertFalse(paused.running)
        assertEquals(40_000L, paused.remainingMs)
        val reset = Clock.reset(paused)
        assertEquals(60_000L, reset.remainingMs)
        assertFalse(reset.running)
    }

    @Test
    fun nextTriggerSkipsToRequestedWeekday() {
        val zone = ZoneId.of("UTC")
        val now = ZonedDateTime.of(2026, 9, 8, 12, 0, 0, 0, zone).toInstant().toEpochMilli()
        val wed = Clock.nextTrigger(22, 30, now, setOf(3), zone = zone)
        val z = java.time.Instant.ofEpochMilli(wed).atZone(zone)
        assertEquals(9, z.dayOfMonth)
        assertEquals(3, z.dayOfWeek.value)
        assertEquals(22, z.hour)
        assertEquals(30, z.minute)
    }

    @Test
    fun nextTriggerRollsToTomorrow() {
        val zone = ZoneId.of("UTC")
        val now = ZonedDateTime.of(2026, 9, 8, 12, 0, 0, 0, zone).toInstant().toEpochMilli()
        val later = Clock.nextTrigger(15, 0, now, zone = zone)
        val earlier = Clock.nextTrigger(8, 0, now, zone = zone)
        val laterZ = java.time.Instant.ofEpochMilli(later).atZone(zone)
        val earlierZ = java.time.Instant.ofEpochMilli(earlier).atZone(zone)
        assertEquals(15, laterZ.hour)
        assertEquals(8, earlierZ.hour)
        assertEquals(9, earlierZ.dayOfMonth)
    }

    @Test
    fun thursdayAlarmCatchesUpAfterMissedSevenAm() {
        val zone = ZoneId.of("America/Toronto")
        val slot = ZonedDateTime.of(2026, 9, 10, 7, 0, 0, 0, zone)
        val late = slot.plusMinutes(36).toInstant().toEpochMilli()
        val early = slot.minusMinutes(10).toInstant().toEpochMilli()
        val alarm = ClockAlarm(id = "thu", hour = 7, minute = 0, days = setOf(4))
        assertFalse(Clock.catchUpDue(alarm, early, zone))
        assertTrue(Clock.catchUpDue(alarm, late, zone))
        val next = Clock.nextTrigger(7, 0, late, setOf(4), zone)
        val nextZ = java.time.Instant.ofEpochMilli(next).atZone(zone)
        assertEquals(17, nextZ.dayOfMonth)
        val fired = Clock.fireAlarm(alarm, late)
        assertFalse(Clock.catchUpDue(fired.alarm, late, zone))
        assertFalse(Clock.catchUpDue(alarm.copy(enabled = false), late, zone))
        val evening = slot.plusHours(3).toInstant().toEpochMilli()
        assertFalse(Clock.catchUpDue(alarm, evening, zone))
    }

    @Test
    fun overdueTimerWhenEndIsPast() {
        val now = 5_000_000L
        val running = TimerState(durationMs = 60_000, remainingMs = 60_000, running = true, endsAt = now - 1)
        assertTrue(Clock.overdueTimer(running, now))
        assertFalse(Clock.overdueTimer(running.copy(endsAt = now + 1), now))
        assertFalse(Clock.overdueTimer(running.copy(running = false), now))
    }

    @Test
    fun parseThursdaySevenAm() {
        val parsed = Clock.parseAlarmInput("7am on Thursdays")!!
        assertEquals(7, parsed.hour)
        assertEquals(0, parsed.minute)
        assertEquals(setOf(4), parsed.days)
    }

    @Test
    fun zoneTimeUsesZoneId() {
        val now = ZonedDateTime.of(2026, 9, 8, 16, 42, 0, 0, ZoneId.of("UTC")).toInstant().toEpochMilli()
        assertEquals("16:42", Clock.formatZoneTime("UTC", now))
        assertEquals("12:42", Clock.formatZoneTime("America/New_York", now))
    }

    @Test
    fun fadeGainRisesFromSilenceToTheChosenLevel() {
        assertEquals(10_000L, Clock.RAMP_MS)
        assertEquals(0f, Clock.FLOOR_GAIN, 0.0001f)
        assertEquals(0f, Clock.fadeGain(0), 0.0001f)
        assertEquals(0f, Clock.fadeGain(-1), 0.0001f)
        assertEquals(0.5f, Clock.fadeGain(5_000), 0.0001f)
        assertEquals(1f, Clock.fadeGain(10_000), 0.0001f)
        assertEquals(1f, Clock.fadeGain(30_000), 0.0001f)
        assertEquals(0.125f, Clock.fadeGain(5_000, peak = 0.25f), 0.0001f)
        assertEquals(0.25f, Clock.fadeGain(10_000, peak = 0.25f), 0.0001f)
        assertEquals(listOf(25, 50, 75, 100), Clock.VOLUME_STEPS)
        assertEquals(50, Clock.DEFAULT_VOLUME)
        assertEquals(50, Clock.volumePercent(null))
        assertEquals(50, Clock.volumePercent(40))
        assertEquals(25, Clock.volumePercent(10))
        assertEquals(100, Clock.volumePercent(90))
        assertEquals(0.5f, Clock.volumeGain(50), 0.0001f)
        assertEquals(0.25f, Clock.volumeGain(25), 0.0001f)
    }

    @Test
    fun mediaStreamOnlyForPreview() {
        assertFalse(Clock.useMediaStream(false))
        assertTrue(Clock.useMediaStream(true))
    }

    @Test
    fun timerFireStopsAndKeepsDurationForRunAgain() {
        val now = 2_000_000L
        val running = Clock.start(TimerState(durationMs = 90_000, remainingMs = 90_000, label = "Pasta"), now)
        val fired = Clock.fireTimer(running)
        assertFalse(fired.timer.running)
        assertEquals(90_000L, fired.timer.remainingMs)
        assertEquals(ClockAlertKind.TIMER, fired.alert.kind)
        assertEquals(90_000L, fired.alert.durationMs)
        assertEquals("Pasta", fired.alert.label)
        val again = Clock.runAgain(fired.alert, now + 5_000)
        assertTrue(again.running)
        assertEquals("Pasta", again.label)
        assertEquals(now + 5_000 + 90_000, again.endsAt)
    }

    @Test
    fun alarmSnoozeIsEightMinutes() {
        val now = 3_000_000L
        val alarm = ClockAlarm(id = "a1", hour = 6, minute = 30, label = "up")
        val fired = Clock.fireAlarm(alarm, now)
        assertEquals(ClockAlertKind.ALARM, fired.alert.kind)
        assertEquals("a1", fired.alert.alarmId)
        assertNull(fired.alarm.snoozeUntil)
        assertEquals(now, fired.alarm.lastFiredAt)
        assertEquals(now, fired.alarm.updatedAt)
        val snoozed = Clock.snooze(fired.alarm, now)
        assertEquals(now + Clock.SNOOZE_MS, snoozed.snoozeUntil)
        assertTrue(snoozed.enabled)
        assertEquals(now, snoozed.updatedAt)
        assertEquals(now + Clock.SNOOZE_MS, Clock.nextFireAt(snoozed, now))
        assertTrue(Clock.nextFireAt(fired.alarm, now) > now)
        assertEquals(now, Clock.nextFireAt(snoozed.copy(snoozeUntil = now), now))
        assertEquals(now, Clock.nextFireAt(snoozed.copy(snoozeUntil = now - 1), now))
    }

    @Test
    fun dismissMarksThisOccurrenceSoCatchUpDoesNotReplayIt() {
        val zone = ZoneId.of("America/Toronto")
        val slot = ZonedDateTime.of(2026, 9, 10, 7, 0, 0, 0, zone)
        val late = slot.plusMinutes(20).toInstant().toEpochMilli()
        val alarm = ClockAlarm(id = "thu", hour = 7, minute = 0, days = setOf(4))
        assertTrue(Clock.catchUpDue(alarm, late, zone))
        val dismissed = Clock.acknowledge(alarm, late)
        assertEquals(late, dismissed.lastFiredAt)
        assertEquals(late, dismissed.updatedAt)
        assertNull(dismissed.snoozeUntil)
        assertFalse(Clock.catchUpDue(dismissed, late, zone))
        assertTrue(Clock.occurrenceHandled(dismissed, late, zone))
        assertFalse(Clock.occurrenceHandled(alarm, late, zone))
        val snoozed = Clock.snooze(dismissed, late)
        assertFalse(Clock.occurrenceHandled(snoozed, late + Clock.SNOOZE_MS, zone))
        assertTrue(Clock.occurrenceHandled(Clock.acknowledge(snoozed, late + Clock.SNOOZE_MS), late + Clock.SNOOZE_MS, zone))
    }

    @Test
    fun clockSoundLabelsAndDefault() {
        assertEquals(listOf("pulse", "chime", "bell", "orthodox", "hum", "off"), ClockSound.entries.map { it.label })
        assertEquals(ClockSound.PULSE, ClockSound.parse(null))
        assertEquals(ClockSound.CHIME, ClockSound.parse("chime"))
        assertEquals(ClockSound.PULSE, ClockSound.parse("nope"))
        assertFalse(ClockSound.PULSE.silent)
        assertTrue(ClockSound.OFF.silent)
        ClockSound.entries.filterNot { it.silent }.forEach { sound ->
            assertTrue(ClockTone.loopMs(sound) in ClockTone.MIN_LOOP_MS..ClockTone.MAX_LOOP_MS)
        }
        assertEquals(0L, ClockTone.loopMs(ClockSound.OFF))
    }

    @Test
    fun startDoesNotJumpWhenDisplayClockIsStale() {
        val now = 1_000_000L
        val idle = TimerState(durationMs = 60_000, remainingMs = 60_000)
        val started = Clock.start(idle, now)
        assertEquals(60_000L, Clock.remainingMs(started, now - 15_000))
        assertEquals("1:00", Clock.formatTimer(Clock.remainingMs(started, now - 15_000)))
        assertEquals("1:00", Clock.formatTimer(Clock.remainingMs(started, now)))
        assertEquals("1:00", Clock.homeClockLabel(started, now - 15_000, "15:42"))
    }

    @Test
    fun namedTimersKeepRunningIndependently() {
        val now = 1_000_000L
        val pasta = Clock.start(
            Clock.setDuration(TimerState(id = "pasta"), 8 * 60_000L, "Pasta"),
            now,
        )
        val eggs = Clock.start(
            Clock.setDuration(TimerState(id = "eggs"), 3 * 60_000L, "eggs"),
            now + 1_000,
        )
        val timers = listOf(pasta, eggs)
        assertEquals(2, timers.size)
        assertEquals(listOf("Pasta", "eggs"), timers.map { it.label })
        assertTrue(timers.all { it.running })
        assertEquals("eggs", Clock.soonestRunning(timers, now + 1_000)?.id)
        assertEquals("2:30", Clock.homeClockLabel(timers, emptyList(), now + 31_000, "15:42"))
        val fired = Clock.fireTimer(eggs)
        assertEquals("eggs", fired.alert.timerId)
        assertEquals("eggs", fired.alert.label)
        assertFalse(fired.timer.running)
        val after = Clock.replaceTimer(timers, fired.timer)
        assertTrue(after.find { it.id == "pasta" }!!.running)
        assertEquals("Pasta", after.find { it.id == "pasta" }!!.label)
        assertEquals(now + 8 * 60_000L, after.find { it.id == "pasta" }!!.endsAt)
        val again = Clock.runAgain(fired.alert, now + 3 * 60_000L)
        assertEquals("eggs", again.id)
        assertEquals("eggs", again.label)
        assertTrue(again.running)
    }

    @Test
    fun addingATimerDoesNotReplaceARunningOne() {
        val now = 2_000_000L
        val running = Clock.start(Clock.setDuration(TimerState(id = "a"), 10 * 60_000L, "Rice"), now)
        val added = Clock.addTimer(listOf(running), Clock.parseTimerInput("Pasta 8 minutes")!!)
        assertEquals(2, added.size)
        assertTrue(added.find { it.id == "a" }!!.running)
        assertEquals("Rice", added.find { it.id == "a" }!!.label)
        assertEquals("Pasta", added.last().label)
        assertEquals(8 * 60_000L, added.last().durationMs)
        assertFalse(added.last().running)
    }

    @Test
    fun overdueTimersAreEachDue() {
        val now = 5_000_000L
        val due = TimerState(id = "due", durationMs = 60_000, remainingMs = 60_000, running = true, endsAt = now - 1)
        val later = TimerState(id = "later", durationMs = 60_000, remainingMs = 60_000, running = true, endsAt = now + 10_000)
        assertEquals(listOf("due"), Clock.overdueTimers(listOf(due, later), now).map { it.id })
        assertTrue(Clock.anyTimerRunning(listOf(due, later)))
        assertFalse(Clock.anyTimerRunning(listOf(Clock.reset(due))))
    }

    @Test
    fun snapshotPrefersTimersListAndMigratesLegacy() {
        val running = TimerState(id = "t1", durationMs = 90_000, remainingMs = 45_000, running = true, endsAt = 9_000_000L, label = "Rice")
        val idle = TimerState(id = "t2", durationMs = 60_000, remainingMs = 60_000, label = "Tea")
        val snap = Clock.normalize(ClockSnapshot(timers = listOf(running, idle)))
        assertEquals(running, snap.timer)
        assertEquals(listOf("t1", "t2"), snap.timers.map { it.id })
        val legacy = Clock.normalize(ClockSnapshot(timer = running.copy(id = "")))
        assertEquals(1, legacy.timers.size)
        assertTrue(legacy.timers.single().id.isNotBlank())
        assertEquals("Rice", legacy.timers.single().label)
        assertTrue(legacy.timers.single().running)
    }

    @Test
    fun addTimerDoesNotReplaceAPausedOne() {
        val now = 2_000_000L
        val paused = Clock.pause(
            Clock.start(Clock.setDuration(TimerState(id = "tea"), 10 * 60_000L, "Tea"), now),
            now + 30_000L,
        )
        val added = Clock.addTimer(listOf(paused), ParsedTimer(15 * 60_000L))
        assertEquals(2, added.size)
        assertEquals("tea", added.first().id)
        assertEquals("Tea", added.first().label)
        assertFalse(added.first().running)
        assertEquals(15 * 60_000L, added.last().durationMs)
        assertFalse(added.last().running)
    }

    @Test
    fun unlabeledFiveMinuteTimerStaysWhenAnotherExists() {
        val now = 2_000_000L
        val running = Clock.start(Clock.setDuration(TimerState(id = "rice"), 10 * 60_000L, "Rice"), now)
        val added = Clock.addTimer(listOf(running), Clock.parseTimerInput("5")!!)
        val snap = Clock.normalize(ClockSnapshot(timers = added), now)
        assertEquals(2, snap.timers.size)
        assertTrue(snap.timers.any { it.label == "Rice" && it.running })
        assertTrue(snap.timers.any { it.label.isBlank() && it.durationMs == 5 * 60_000L && !it.running })
    }

    @Test
    fun clearingATimerAlertLeavesTheNextOverdueReadyToFire() {
        val now = 9_000_000L
        val first = TimerState(id = "eggs", durationMs = 60_000, remainingMs = 60_000, running = true, endsAt = now - 2, label = "eggs")
        val second = TimerState(id = "pasta", durationMs = 90_000, remainingMs = 90_000, running = true, endsAt = now - 1, label = "Pasta")
        var snap = Clock.normalize(ClockSnapshot(timers = listOf(first, second)), now)
        val due = Clock.overdueTimers(snap.timers, now)
        assertEquals(listOf("eggs", "pasta"), due.map { it.id })
        val fired = Clock.fireTimer(due.first())
        snap = Clock.normalize(
            snap.copy(timers = Clock.replaceTimer(snap.timers, fired.timer), alert = fired.alert),
            now,
        )
        assertEquals("eggs", snap.alert?.timerId)
        snap = snap.copy(alert = null)
        val next = Clock.overdueTimers(snap.timers, now).first()
        assertEquals("pasta", next.id)
        val firedNext = Clock.fireTimer(next)
        assertEquals("pasta", firedNext.alert.timerId)
        assertEquals("Pasta", firedNext.alert.label)
        val after = Clock.replaceTimer(snap.timers, firedNext.timer)
        assertFalse(after.find { it.id == "eggs" }!!.running)
        assertFalse(after.find { it.id == "pasta" }!!.running)
    }

    @Test
    fun oneShotAlarmDisablesOnAcknowledgeButStaysEnabledOnSnooze() {
        val now = 4_000_000L
        val oneShot = ClockAlarm(id = "once", hour = 7, minute = 30, enabled = true, days = emptySet())
        val fired = Clock.fireAlarm(oneShot, now)
        assertTrue(fired.alarm.enabled)
        val snoozed = Clock.snooze(fired.alarm, now + 1_000L)
        assertTrue(snoozed.enabled)
        assertEquals(now + 1_000L + Clock.SNOOZE_MS, snoozed.snoozeUntil)
        assertTrue(Clock.catchUpDue(snoozed, now + 1_000L + Clock.SNOOZE_MS))
        val dismissed = Clock.acknowledge(snoozed, now + 2_000L)
        assertFalse(dismissed.enabled)
        assertNull(dismissed.snoozeUntil)
        assertEquals(now + 2_000L, dismissed.updatedAt)

        val repeating = ClockAlarm(id = "rep", hour = 7, minute = 30, enabled = true, days = setOf(1, 3, 5))
        val ackedRepeating = Clock.acknowledge(repeating, now + 2_000L)
        assertTrue(ackedRepeating.enabled)
        assertEquals(now + 2_000L, ackedRepeating.updatedAt)
    }

    @Test
    fun fractionalTimezoneOffsetsFormatCleanly() {
        assertEquals("+0h", Clock.formatOffset(0L))
        assertEquals("+2h", Clock.formatOffset(120L))
        assertEquals("-4h", Clock.formatOffset(-240L))
        assertEquals("+5:30", Clock.formatOffset(330L))
        assertEquals("-3:30", Clock.formatOffset(-210L))
        assertEquals("-0:30", Clock.formatOffset(-30L))
        assertEquals("+5:45", Clock.formatOffset(345L))

        val utc = ZoneId.of("UTC")
        val summer = ZonedDateTime.of(2026, 9, 8, 12, 0, 0, 0, utc).toInstant().toEpochMilli()
        val winter = ZonedDateTime.of(2026, 1, 15, 12, 0, 0, 0, utc).toInstant().toEpochMilli()
        assertTrue(Clock.formatZoneDate("Asia/Kolkata", summer, utc).endsWith("  +5:30"))
        assertTrue(Clock.formatZoneDate("America/St_Johns", winter, utc).endsWith("  -3:30"))
        assertTrue(Clock.formatZoneDate("America/New_York", summer, utc).endsWith("  -4h"))
        assertEquals(330L, Clock.offsetMinutes("Asia/Kolkata", summer, utc))
        assertEquals(-210L, Clock.offsetMinutes("America/St_Johns", winter, utc))
    }
}
