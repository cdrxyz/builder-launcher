package xyz.cdr.builderlauncher.backup

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class VaultCryptoTest {
    private fun loadVector(): Map<String, String> {
        val candidates = listOf(
            File("omarchy/tests/fixtures/vault-crypto.json"),
            File("../omarchy/tests/fixtures/vault-crypto.json"),
        )
        val file = candidates.first { it.exists() }
        val obj = Json.parseToJsonElement(file.readText()).jsonObject
        return obj.mapValues { (_, v) -> v.jsonPrimitive.content }
    }

    @Test
    fun matchesCrossPlatformCanonicalVector() {
        val v = loadVector()
        val derived = VaultCrypto.derivePasswordKeys(
            password = v.getValue("password"),
            saltHex = v.getValue("kdfSalt"),
            iterations = v.getValue("kdfIterations").toInt(),
        )
        assertEquals(v.getValue("masterKeyHex"), VaultCrypto.bytesToHex(derived.masterKey))
        assertEquals(v.getValue("authKeyHex"), derived.authKey)
        assertEquals(v.getValue("kekHex"), VaultCrypto.bytesToHex(derived.kek))

        val vaultKey = VaultCrypto.hexToBytes(v.getValue("vaultKeyHex"))
        val wrapped = VaultCrypto.wrapVaultKey(
            vaultKey = vaultKey,
            wrappingKey = derived.kek,
            iv = VaultCrypto.hexToBytes(v.getValue("wrapIvHex")),
        )
        assertEquals(v.getValue("wrappedVaultKey"), wrapped)
        assertEquals(
            v.getValue("vaultKeyHex"),
            VaultCrypto.bytesToHex(VaultCrypto.unwrapVaultKey(wrapped, derived.kek)),
        )

        val ct = VaultCrypto.encryptVaultText(
            plainText = v.getValue("plaintext"),
            vaultKey = vaultKey,
            iv = VaultCrypto.hexToBytes(v.getValue("vaultIvHex")),
        )
        assertEquals(v.getValue("ciphertext"), ct)
        assertEquals(v.getValue("plaintext"), VaultCrypto.decryptVaultText(ct, vaultKey))

        val rec = VaultCrypto.generateRecoveryBundle(
            vaultKey = vaultKey,
            recoveryBytes = VaultCrypto.hexToBytes(v.getValue("recoveryBytesHex")),
            iv = VaultCrypto.hexToBytes(v.getValue("recoveryIvHex")),
        )
        assertEquals(v.getValue("recoveryKey"), rec.recoveryKey)
        assertEquals(v.getValue("recoveryAuthKeyHex"), rec.recoveryAuthKey)
        assertEquals(v.getValue("recoveryWrappedKey"), rec.recoveryWrappedKey)

        val parsed = VaultCrypto.deriveRecoveryKeys(v.getValue("recoveryKey").lowercase().replace("-", " "))
        assertEquals(v.getValue("recoveryAuthKeyHex"), parsed.recoveryAuthKey)
        assertEquals(
            v.getValue("vaultKeyHex"),
            VaultCrypto.bytesToHex(VaultCrypto.unwrapVaultKey(v.getValue("recoveryWrappedKey"), parsed.recoveryKek)),
        )
    }

    @Test
    fun rejectsWrongKeysAndTamperedCiphertext() {
        val k1 = VaultCrypto.randomVaultKey()
        val k2 = VaultCrypto.randomVaultKey()
        val ct = VaultCrypto.encryptVaultText("""{"ok":true}""", k1)
        assertEquals("""{"ok":true}""", VaultCrypto.decryptVaultText(ct, k1))
        assertThrows(IllegalArgumentException::class.java) {
            VaultCrypto.decryptVaultText(ct, k2)
        }
        val wrapped = VaultCrypto.wrapVaultKey(k1, k2)
        assertThrows(IllegalArgumentException::class.java) {
            VaultCrypto.unwrapVaultKey(wrapped, k1)
        }
        assertTrue(VaultCrypto.formatRecoveryKey(VaultCrypto.randomRecoveryBytes()).matches(Regex("^[A-Z2-7]{4}(-[A-Z2-7]{4}){7}$")))
    }
}
