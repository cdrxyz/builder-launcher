package xyz.cdr.builderlauncher.ui

import android.view.KeyEvent
import xyz.cdr.builderlauncher.commands.PrefixCommands

internal enum class CommandBarKeyAction {
    NONE,
    MENU_UP,
    MENU_DOWN,
    MENU_PICK,
    MENU_CLOSE,
    SLASH_UP,
    SLASH_DOWN,
    SLASH_PICK,
    SLASH_CLEAR,
    RESULT_UP,
    RESULT_DOWN,
    SUBMIT,
    OPEN_HUB,
    OPEN_LEFT,
    OPEN_ACTION_MENU,
    CLEAR_MODE,
    ESCAPE,
}

internal object CommandBarKeys {
    fun isEnter(keyCode: Int): Boolean =
        keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER

    fun canNavigateHorizontally(value: String, prompt: Char): Boolean =
        value.isEmpty() && !PrefixCommands.isModePrompt(prompt)

    fun shouldIgnoreRepeat(keyCode: Int, repeatCount: Int): Boolean {
        if (repeatCount <= 0) return false
        return when (keyCode) {
            KeyEvent.KEYCODE_ENTER,
            KeyEvent.KEYCODE_NUMPAD_ENTER,
            KeyEvent.KEYCODE_DPAD_LEFT,
            KeyEvent.KEYCODE_DPAD_RIGHT,
            KeyEvent.KEYCODE_ESCAPE,
            KeyEvent.KEYCODE_TAB,
            -> true
            else -> false
        }
    }

    fun resolve(
        keyCode: Int,
        unicodeChar: Char,
        repeatCount: Int,
        isShiftPressed: Boolean,
        isCtrlPressed: Boolean,
        value: String,
        prompt: Char,
        slashMode: Boolean,
        menuOpen: Boolean,
        wrapAllowed: Boolean,
        hasLeft: Boolean,
        hasResults: Boolean,
    ): CommandBarKeyAction {
        if (shouldIgnoreRepeat(keyCode, repeatCount)) return CommandBarKeyAction.NONE

        if (slashMode) {
            return when (keyCode) {
                KeyEvent.KEYCODE_DPAD_UP -> CommandBarKeyAction.SLASH_UP
                KeyEvent.KEYCODE_DPAD_DOWN -> CommandBarKeyAction.SLASH_DOWN
                KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> CommandBarKeyAction.SLASH_PICK
                KeyEvent.KEYCODE_ESCAPE -> CommandBarKeyAction.SLASH_CLEAR
                KeyEvent.KEYCODE_DEL, KeyEvent.KEYCODE_FORWARD_DEL ->
                    if (value.isEmpty()) CommandBarKeyAction.SLASH_CLEAR else CommandBarKeyAction.NONE
                else -> CommandBarKeyAction.NONE
            }
        }

        if (menuOpen) {
            return when (keyCode) {
                KeyEvent.KEYCODE_DPAD_UP -> CommandBarKeyAction.MENU_UP
                KeyEvent.KEYCODE_DPAD_DOWN -> CommandBarKeyAction.MENU_DOWN
                KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> CommandBarKeyAction.MENU_PICK
                KeyEvent.KEYCODE_ESCAPE, KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_TAB -> CommandBarKeyAction.MENU_CLOSE
                else -> CommandBarKeyAction.MENU_CLOSE
            }
        }

        if (isCtrlPressed && keyCode == KeyEvent.KEYCODE_K) {
            return CommandBarKeyAction.OPEN_ACTION_MENU
        }

        return when (keyCode) {
            KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> {
                if (wrapAllowed && isShiftPressed) {
                    CommandBarKeyAction.NONE
                } else {
                    CommandBarKeyAction.SUBMIT
                }
            }
            KeyEvent.KEYCODE_DPAD_UP -> {
                if (hasResults) CommandBarKeyAction.RESULT_UP else CommandBarKeyAction.NONE
            }
            KeyEvent.KEYCODE_DPAD_DOWN -> {
                if (hasResults) CommandBarKeyAction.RESULT_DOWN else CommandBarKeyAction.NONE
            }
            KeyEvent.KEYCODE_DPAD_RIGHT -> {
                if (canNavigateHorizontally(value, prompt)) {
                    CommandBarKeyAction.OPEN_HUB
                } else {
                    CommandBarKeyAction.NONE
                }
            }
            KeyEvent.KEYCODE_DPAD_LEFT -> {
                if (hasLeft && canNavigateHorizontally(value, prompt)) {
                    CommandBarKeyAction.OPEN_LEFT
                } else {
                    CommandBarKeyAction.NONE
                }
            }
            KeyEvent.KEYCODE_TAB -> {
                if (value.isEmpty()) CommandBarKeyAction.OPEN_ACTION_MENU else CommandBarKeyAction.NONE
            }
            KeyEvent.KEYCODE_ESCAPE -> CommandBarKeyAction.ESCAPE
            KeyEvent.KEYCODE_DEL, KeyEvent.KEYCODE_FORWARD_DEL -> {
                if (value.isEmpty() && PrefixCommands.isModePrompt(prompt)) {
                    CommandBarKeyAction.CLEAR_MODE
                } else {
                    CommandBarKeyAction.NONE
                }
            }
            else -> {
                if (value.isEmpty() && unicodeChar == '>') {
                    CommandBarKeyAction.OPEN_ACTION_MENU
                } else {
                    CommandBarKeyAction.NONE
                }
            }
        }
    }
}
