package xyz.cdr.builderlauncher.backup

object AccountSignup {
    fun opens(code: String): Boolean = code.trim().isNotEmpty()
}
