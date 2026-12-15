package xyz.cdr.builderlauncher.ui

import android.view.KeyEvent
import xyz.cdr.builderlauncher.clock.ClockAlertKind

internal enum class ClockAlertKeyAction {
    NONE,
    STOP,
    RUN_AGAIN,
    DISMISS,
    SNOOZE,
}

internal object ClockAlertKeys {
    fun resolve(kind: ClockAlertKind, keyCode: Int, repeatCount: Int): ClockAlertKeyAction {
        if (repeatCount > 0) return ClockAlertKeyAction.NONE
        return when (kind) {
            ClockAlertKind.TIMER -> when (keyCode) {
                KeyEvent.KEYCODE_ENTER,
                KeyEvent.KEYCODE_NUMPAD_ENTER,
                KeyEvent.KEYCODE_SPACE,
                KeyEvent.KEYCODE_ESCAPE,
                -> ClockAlertKeyAction.STOP
                KeyEvent.KEYCODE_R -> ClockAlertKeyAction.RUN_AGAIN
                else -> ClockAlertKeyAction.NONE
            }
            ClockAlertKind.ALARM -> when (keyCode) {
                KeyEvent.KEYCODE_SPACE,
                KeyEvent.KEYCODE_S,
                -> ClockAlertKeyAction.SNOOZE
                KeyEvent.KEYCODE_ENTER,
                KeyEvent.KEYCODE_NUMPAD_ENTER,
                KeyEvent.KEYCODE_ESCAPE,
                KeyEvent.KEYCODE_D,
                -> ClockAlertKeyAction.DISMISS
                else -> ClockAlertKeyAction.NONE
            }
        }
    }
}
