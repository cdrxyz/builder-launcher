package xyz.cdr.builderlauncher.backup

import java.security.SecureRandom
import java.util.Base64
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/**
 * Zero-knowledge private vault encryption (BLV1 / BLW1).
 * Byte-compatible with website/public/web/vault-crypto.js, omarchy/src/vault_crypto.cpp,
 * and ios/Core/Sources/BuilderCore/VaultCrypto.swift.
 */
object VaultCrypto {
    const val KDF_ITERATIONS = 210_000
    const val WRAP_MAGIC = "BLW1"
    const val VAULT_MAGIC = "BLV1"
    const val AUTH_DOMAIN = "builder-launcher:auth:v1"
    const val KEK_DOMAIN = "builder-launcher:kek:v1"
    const val RECOVERY_AUTH_DOMAIN = "builder-launcher:recovery-auth:v1"
    const val RECOVERY_KEK_DOMAIN = "builder-launcher:recovery-kek:v1"

    private const val SALT_LEN = 16
    private const val IV_LEN = 12
    private const val KEY_LEN = 32
    private const val RECOVERY_BYTES_LEN = 20
    private const val TAG_BITS = 128
    private const val BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

    data class DerivedPasswordKeys(
        val masterKey: ByteArray,
        val authKey: String,
        val kek: ByteArray,
    )

    data class DerivedRecoveryKeys(
        val recoveryBytes: ByteArray,
        val recoveryAuthKey: String,
        val recoveryKek: ByteArray,
    )

    data class RecoveryBundle(
        val recoveryKey: String,
        val recoveryAuthKey: String,
        val recoveryWrappedKey: String,
    )

    fun bytesToHex(bytes: ByteArray): String = buildString(bytes.size * 2) {
        for (b in bytes) {
            val v = b.toInt() and 0xff
            append("0123456789abcdef"[v ushr 4])
            append("0123456789abcdef"[v and 0x0f])
        }
    }

    fun hexToBytes(hex: String): ByteArray {
        val clean = hex.trim().lowercase()
        require(clean.isNotEmpty() && clean.length % 2 == 0) { "Invalid hex string" }
        val out = ByteArray(clean.length / 2)
        for (i in out.indices) {
            val hi = Character.digit(clean[i * 2], 16)
            val lo = Character.digit(clean[i * 2 + 1], 16)
            require(hi >= 0 && lo >= 0) { "Invalid hex character" }
            out[i] = ((hi shl 4) or lo).toByte()
        }
        return out
    }

    fun bytesToBase64(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)

    fun base64ToBytes(b64: String): ByteArray = Base64.getDecoder().decode(b64.trim())

    fun randomSaltHex(random: SecureRandom = SecureRandom()): String =
        bytesToHex(ByteArray(SALT_LEN).also { random.nextBytes(it) })

    fun randomVaultKey(random: SecureRandom = SecureRandom()): ByteArray =
        ByteArray(KEY_LEN).also { random.nextBytes(it) }

    fun randomRecoveryBytes(random: SecureRandom = SecureRandom()): ByteArray =
        ByteArray(RECOVERY_BYTES_LEN).also { random.nextBytes(it) }

    fun formatRecoveryKey(bytes: ByteArray): String {
        require(bytes.size == RECOVERY_BYTES_LEN) { "Recovery key must be 20 bytes" }
        var bits = 0
        var value = 0
        val raw = StringBuilder(32)
        for (b in bytes) {
            value = (value shl 8) or (b.toInt() and 0xff)
            bits += 8
            while (bits >= 5) {
                bits -= 5
                raw.append(BASE32[(value ushr bits) and 31])
            }
        }
        return raw.chunked(4).joinToString("-")
    }

    fun parseRecoveryKey(input: String): ByteArray {
        val clean = input.uppercase().replace(Regex("[\\s-]+"), "")
        require(clean.length == 32) { "Invalid recovery key format" }
        var bits = 0
        var value = 0
        val out = ByteArray(RECOVERY_BYTES_LEN)
        var pos = 0
        for (ch in clean) {
            val idx = BASE32.indexOf(ch)
            require(idx >= 0) { "Invalid recovery key character" }
            value = (value shl 5) or idx
            bits += 5
            if (bits >= 8) {
                bits -= 8
                out[pos++] = ((value ushr bits) and 0xff).toByte()
            }
        }
        require(pos == RECOVERY_BYTES_LEN) { "Invalid recovery key length" }
        return out
    }

    fun derivePasswordKeys(
        password: String,
        saltHex: String,
        iterations: Int = KDF_ITERATIONS,
    ): DerivedPasswordKeys {
        require(password.isNotEmpty()) { "Password is required" }
        val salt = hexToBytes(saltHex)
        require(salt.size == SALT_LEN) { "Invalid salt length" }
        val spec = PBEKeySpec(password.toCharArray(), salt, iterations, KEY_LEN * 8)
        val masterKey = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        spec.clearPassword()
        val authKey = bytesToHex(hmacSha256(masterKey, AUTH_DOMAIN))
        val kek = hmacSha256(masterKey, KEK_DOMAIN)
        return DerivedPasswordKeys(masterKey = masterKey, authKey = authKey, kek = kek)
    }

    fun deriveRecoveryKeys(recoveryKey: String): DerivedRecoveryKeys {
        val raw = parseRecoveryKey(recoveryKey)
        val authKey = bytesToHex(hmacSha256(raw, RECOVERY_AUTH_DOMAIN))
        val kek = hmacSha256(raw, RECOVERY_KEK_DOMAIN)
        return DerivedRecoveryKeys(recoveryBytes = raw, recoveryAuthKey = authKey, recoveryKek = kek)
    }

    fun wrapVaultKey(
        vaultKey: ByteArray,
        wrappingKey: ByteArray,
        iv: ByteArray? = null,
        random: SecureRandom = SecureRandom(),
    ): String {
        require(vaultKey.size == KEY_LEN) { "Vault key must be 32 bytes" }
        return aesGcmSeal(WRAP_MAGIC, vaultKey, wrappingKey, iv, random)
    }

    fun unwrapVaultKey(wrappedB64: String, wrappingKey: ByteArray): ByteArray {
        val plain = aesGcmOpen(WRAP_MAGIC, wrappedB64, wrappingKey, "Wrong password or recovery key")
        require(plain.size == KEY_LEN) { "Invalid unwrapped vault key" }
        return plain
    }

    fun encryptVaultText(
        plainText: String,
        vaultKey: ByteArray,
        iv: ByteArray? = null,
        random: SecureRandom = SecureRandom(),
    ): String = aesGcmSeal(VAULT_MAGIC, plainText.toByteArray(Charsets.UTF_8), vaultKey, iv, random)

    fun decryptVaultText(ciphertextB64: String, vaultKey: ByteArray): String {
        val plain = aesGcmOpen(
            VAULT_MAGIC,
            ciphertextB64,
            vaultKey,
            "Could not decrypt vault. Unlock with your password.",
        )
        return plain.toString(Charsets.UTF_8)
    }

    fun generateRecoveryBundle(
        vaultKey: ByteArray,
        recoveryBytes: ByteArray = randomRecoveryBytes(),
        iv: ByteArray? = null,
        random: SecureRandom = SecureRandom(),
    ): RecoveryBundle {
        val recoveryKey = formatRecoveryKey(recoveryBytes)
        val derived = deriveRecoveryKeys(recoveryKey)
        val wrapped = wrapVaultKey(vaultKey, derived.recoveryKek, iv, random)
        return RecoveryBundle(
            recoveryKey = recoveryKey,
            recoveryAuthKey = derived.recoveryAuthKey,
            recoveryWrappedKey = wrapped,
        )
    }

    private fun hmacSha256(key: ByteArray, domain: String): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        return mac.doFinal(domain.toByteArray(Charsets.UTF_8))
    }

    private fun aesGcmSeal(
        magic: String,
        plain: ByteArray,
        key: ByteArray,
        iv: ByteArray?,
        random: SecureRandom,
    ): String {
        require(key.size == KEY_LEN) { "AES-256 key must be 32 bytes" }
        val ivBytes = iv ?: ByteArray(IV_LEN).also { random.nextBytes(it) }
        require(ivBytes.size == IV_LEN) { "AES-GCM IV must be 12 bytes" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, ivBytes))
        val ct = cipher.doFinal(plain)
        return bytesToBase64(magic.toByteArray(Charsets.US_ASCII) + ivBytes + ct)
    }

    private fun aesGcmOpen(
        magic: String,
        encodedB64: String,
        key: ByteArray,
        wrongKeyMessage: String,
    ): ByteArray {
        require(key.size == KEY_LEN) { "AES-256 key must be 32 bytes" }
        val bytes = base64ToBytes(encodedB64)
        val prefix = magic.toByteArray(Charsets.US_ASCII)
        if (bytes.size < prefix.size + IV_LEN + 16 || !bytes.copyOfRange(0, prefix.size).contentEquals(prefix)) {
            throw IllegalArgumentException("Invalid encrypted payload format")
        }
        val iv = bytes.copyOfRange(prefix.size, prefix.size + IV_LEN)
        val ct = bytes.copyOfRange(prefix.size + IV_LEN, bytes.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, iv))
        return try {
            cipher.doFinal(ct)
        } catch (_: AEADBadTagException) {
            throw IllegalArgumentException(wrongKeyMessage)
        }
    }
}
