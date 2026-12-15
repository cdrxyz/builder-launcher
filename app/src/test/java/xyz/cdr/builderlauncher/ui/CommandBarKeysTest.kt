package xyz.cdr.builderlauncher.ui

import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import xyz.cdr.builderlauncher.commands.PrefixCommands

class CommandBarKeysTest {
    private fun resolve(
        keyCode: Int,
        unicodeChar: Char = '\u0000',
        repeatCount: Int = 0,
        isShiftPressed: Boolean = false,
        isCtrlPressed: Boolean = false,
        value: String = "",
        prompt: Char = PrefixCommands.DEFAULT_PROMPT,
        slashMode: Boolean = false,
        menuOpen: Boolean = false,
        wrapAllowed: Boolean = false,
        hasLeft: Boolean = true,
        hasResults: Boolean = false,
    ): CommandBarKeyAction = CommandBarKeys.resolve(
        keyCode = keyCode,
        unicodeChar = unicodeChar,
        repeatCount = repeatCount,
        isShiftPressed = isShiftPressed,
        isCtrlPressed = isCtrlPressed,
        value = value,
        prompt = prompt,
        slashMode = slashMode,
        menuOpen = menuOpen,
        wrapAllowed = wrapAllowed,
        hasLeft = hasLeft,
        hasResults = hasResults,
    )

    @Test
    fun horizontalArrowsNavigateOnlyWhenBarIsEmptyInDefaultMode() {
        assertEquals(CommandBarKeyAction.OPEN_HUB, resolve(KeyEvent.KEYCODE_DPAD_RIGHT))
        assertEquals(CommandBarKeyAction.OPEN_LEFT, resolve(KeyEvent.KEYCODE_DPAD_LEFT))

        // Cursor Assistant / arrow editing while typing must NOT hijack navigation
        assertEquals(CommandBarKeyAction.NONE, resolve(KeyEvent.KEYCODE_DPAD_RIGHT, value = "hello"))
        assertEquals(CommandBarKeyAction.NONE, resolve(KeyEvent.KEYCODE_DPAD_LEFT, value = "hello"))
        assertEquals(CommandBarKeyAction.NONE, resolve(KeyEvent.KEYCODE_DPAD_RIGHT, prompt = '?'))
        assertEquals(CommandBarKeyAction.NONE, resolve(KeyEvent.KEYCODE_DPAD_LEFT, prompt = '-'))
    }

    @Test
    fun shiftEnterInsertsNewlineOnlyWhenWrappingAllowed() {
        assertEquals(
            CommandBarKeyAction.NONE,
            resolve(KeyEvent.KEYCODE_ENTER, isShiftPressed = true, wrapAllowed = true),
        )
        assertEquals(
            CommandBarKeyAction.SUBMIT,
            resolve(KeyEvent.KEYCODE_ENTER, isShiftPressed = false, wrapAllowed = true),
        )
        assertEquals(
            CommandBarKeyAction.SUBMIT,
            resolve(KeyEvent.KEYCODE_ENTER, isShiftPressed = true, wrapAllowed = false),
        )
    }

    @Test
    fun repeatedSubmitAndNavKeysAreIgnored() {
        assertTrue(CommandBarKeys.shouldIgnoreRepeat(KeyEvent.KEYCODE_ENTER, 1))
        assertTrue(CommandBarKeys.shouldIgnoreRepeat(KeyEvent.KEYCODE_DPAD_RIGHT, 2))
        assertFalse(CommandBarKeys.shouldIgnoreRepeat(KeyEvent.KEYCODE_DPAD_DOWN, 2))
        assertEquals(CommandBarKeyAction.NONE, resolve(KeyEvent.KEYCODE_ENTER, repeatCount = 1))
    }

    @Test
    fun tabCtrlKAndGreaterThanOpenActionMenu() {
        assertEquals(CommandBarKeyAction.OPEN_ACTION_MENU, resolve(KeyEvent.KEYCODE_TAB))
        assertEquals(CommandBarKeyAction.OPEN_ACTION_MENU, resolve(KeyEvent.KEYCODE_K, isCtrlPressed = true))
        assertEquals(CommandBarKeyAction.OPEN_ACTION_MENU, resolve(KeyEvent.KEYCODE_PERIOD, unicodeChar = '>'))
        assertEquals(CommandBarKeyAction.NONE, resolve(KeyEvent.KEYCODE_TAB, value = "abc"))
    }

    @Test
    fun escapeClearsSlashMenuClosesActionMenuAndPropagatesInNormalMode() {
        assertEquals(CommandBarKeyAction.SLASH_CLEAR, resolve(KeyEvent.KEYCODE_ESCAPE, slashMode = true))
        assertEquals(CommandBarKeyAction.MENU_CLOSE, resolve(KeyEvent.KEYCODE_ESCAPE, menuOpen = true))
        assertEquals(CommandBarKeyAction.ESCAPE, resolve(KeyEvent.KEYCODE_ESCAPE))
    }

    @Test
    fun upDownNavigateResultsWhenPresent() {
        assertEquals(CommandBarKeyAction.RESULT_UP, resolve(KeyEvent.KEYCODE_DPAD_UP, hasResults = true))
        assertEquals(CommandBarKeyAction.RESULT_DOWN, resolve(KeyEvent.KEYCODE_DPAD_DOWN, hasResults = true))
        assertEquals(CommandBarKeyAction.NONE, resolve(KeyEvent.KEYCODE_DPAD_UP, hasResults = false))
    }
}
