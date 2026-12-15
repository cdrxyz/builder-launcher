package xyz.cdr.builderlauncher.ui

import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Test
import xyz.cdr.builderlauncher.clock.ClockAlertKind

class ClockAlertKeysTest {
    @Test
    fun timerMapsStopAndRunAgain() {
        assertEquals(ClockAlertKeyAction.STOP, ClockAlertKeys.resolve(ClockAlertKind.TIMER, KeyEvent.KEYCODE_ENTER, 0))
        assertEquals(ClockAlertKeyAction.STOP, ClockAlertKeys.resolve(ClockAlertKind.TIMER, KeyEvent.KEYCODE_SPACE, 0))
        assertEquals(ClockAlertKeyAction.STOP, ClockAlertKeys.resolve(ClockAlertKind.TIMER, KeyEvent.KEYCODE_ESCAPE, 0))
        assertEquals(ClockAlertKeyAction.RUN_AGAIN, ClockAlertKeys.resolve(ClockAlertKind.TIMER, KeyEvent.KEYCODE_R, 0))
        assertEquals(ClockAlertKeyAction.NONE, ClockAlertKeys.resolve(ClockAlertKind.TIMER, KeyEvent.KEYCODE_ENTER, 1))
    }

    @Test
    fun alarmMapsSnoozeAndDismiss() {
        assertEquals(ClockAlertKeyAction.SNOOZE, ClockAlertKeys.resolve(ClockAlertKind.ALARM, KeyEvent.KEYCODE_SPACE, 0))
        assertEquals(ClockAlertKeyAction.SNOOZE, ClockAlertKeys.resolve(ClockAlertKind.ALARM, KeyEvent.KEYCODE_S, 0))
        assertEquals(ClockAlertKeyAction.DISMISS, ClockAlertKeys.resolve(ClockAlertKind.ALARM, KeyEvent.KEYCODE_ENTER, 0))
        assertEquals(ClockAlertKeyAction.DISMISS, ClockAlertKeys.resolve(ClockAlertKind.ALARM, KeyEvent.KEYCODE_ESCAPE, 0))
        assertEquals(ClockAlertKeyAction.DISMISS, ClockAlertKeys.resolve(ClockAlertKind.ALARM, KeyEvent.KEYCODE_D, 0))
    }
}
