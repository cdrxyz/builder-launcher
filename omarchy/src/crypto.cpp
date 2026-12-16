#include "crypto.h"

#include <QCoreApplication>

#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/rand.h>

namespace {

constexpr char kMagic[4] = {'B', 'L', 'B', '1'};
constexpr char kWrapMagic[4] = {'B', 'L', 'W', '1'};
constexpr char kVaultMagic[4] = {'B', 'L', 'V', '1'};
constexpr int kMagicLen = 4;
constexpr int kKeyLen = 32;
constexpr char kBase32[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

constexpr char kAuthDomain[] = "builder-launcher:auth:v1";
constexpr char kKekDomain[] = "builder-launcher:kek:v1";
constexpr char kRecoveryAuthDomain[] = "builder-launcher:recovery-auth:v1";
constexpr char kRecoveryKekDomain[] = "builder-launcher:recovery-kek:v1";

bool deriveKey(const QString &passphrase, const unsigned char *salt, int saltLen, int iterations, unsigned char *outKey) {
    const QByteArray passUtf8 = passphrase.toUtf8();
    return PKCS5_PBKDF2_HMAC(passUtf8.constData(), passUtf8.size(), salt, saltLen, iterations, EVP_sha256(),
                             kKeyLen, outKey) == 1;
}

QByteArray hmacSha256(const QByteArray &key, const char *domain) {
    unsigned char out[EVP_MAX_MD_SIZE];
    unsigned int outLen = 0;
    if (!HMAC(EVP_sha256(), key.constData(), key.size(),
              reinterpret_cast<const unsigned char *>(domain), std::strlen(domain), out, &outLen) ||
        outLen != 32) {
        OPENSSL_cleanse(out, sizeof(out));
        return {};
    }
    QByteArray res(reinterpret_cast<const char *>(out), int(outLen));
    OPENSSL_cleanse(out, sizeof(out));
    return res;
}

void setErr(QString *error, const QString &message) {
    if (error)
        *error = message;
}

QString aesGcmSealWithMagic(const char magic[4], const QByteArray &plain, const QByteArray &key,
                            const QByteArray &ivOverride, QString *error) {
    if (key.size() != kKeyLen) {
        setErr(error, QCoreApplication::translate("Backend", "Invalid encryption parameters."));
        return {};
    }
    QByteArray iv = ivOverride;
    if (iv.isEmpty()) {
        iv = randomCryptoBytes(kVaultIvLen, error);
        if (iv.size() != kVaultIvLen)
            return {};
    } else if (iv.size() != kVaultIvLen) {
        setErr(error, QCoreApplication::translate("Backend", "Invalid encryption parameters."));
        return {};
    }

    EVP_CIPHER_CTX *ctx = EVP_CIPHER_CTX_new();
    if (!ctx) {
        setErr(error, QCoreApplication::translate("Backend", "Encryption failed."));
        return {};
    }

    QByteArray ciphertext(plain.size() + 16, Qt::Uninitialized);
    QByteArray tag(kBackupTagLen, Qt::Uninitialized);
    int outLen = 0;
    int finalLen = 0;

    const bool ok =
        EVP_EncryptInit_ex(ctx, EVP_aes_256_gcm(), nullptr, nullptr, nullptr) == 1 &&
        EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_SET_IVLEN, iv.size(), nullptr) == 1 &&
        EVP_EncryptInit_ex(ctx, nullptr, nullptr,
                           reinterpret_cast<const unsigned char *>(key.constData()),
                           reinterpret_cast<const unsigned char *>(iv.constData())) == 1 &&
        (plain.isEmpty() ||
         EVP_EncryptUpdate(ctx, reinterpret_cast<unsigned char *>(ciphertext.data()), &outLen,
                           reinterpret_cast<const unsigned char *>(plain.constData()), plain.size()) == 1) &&
        EVP_EncryptFinal_ex(ctx, reinterpret_cast<unsigned char *>(ciphertext.data()) + outLen, &finalLen) == 1 &&
        EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_GET_TAG, kBackupTagLen, tag.data()) == 1;

    EVP_CIPHER_CTX_free(ctx);

    if (!ok) {
        setErr(error, QCoreApplication::translate("Backend", "Encryption failed."));
        return {};
    }

    ciphertext.resize(outLen + finalLen);
    QByteArray out;
    out.reserve(kMagicLen + iv.size() + ciphertext.size() + tag.size());
    out.append(magic, kMagicLen);
    out.append(iv);
    out.append(ciphertext);
    out.append(tag);
    setErr(error, {});
    return QString::fromLatin1(out.toBase64());
}

QByteArray aesGcmOpenWithMagic(const char magic[4], const QString &encodedB64, const QByteArray &key,
                               const QString &wrongKeyMessage, QString *error) {
    if (key.size() != kKeyLen) {
        setErr(error, QCoreApplication::translate("Backend", "Invalid encryption parameters."));
        return {};
    }
    const QByteArray blob = QByteArray::fromBase64(encodedB64.trimmed().toLatin1());
    constexpr int kMinLen = kMagicLen + kVaultIvLen + kBackupTagLen;
    if (blob.size() < kMinLen || !blob.startsWith(QByteArray(magic, kMagicLen))) {
        setErr(error, QCoreApplication::translate("Backend", "Invalid encrypted payload format."));
        return {};
    }
    const QByteArray iv = blob.mid(kMagicLen, kVaultIvLen);
    const int ctStart = kMagicLen + kVaultIvLen;
    const int ctLen = blob.size() - ctStart - kBackupTagLen;
    const QByteArray ct = blob.mid(ctStart, ctLen);
    QByteArray tag = blob.right(kBackupTagLen);

    EVP_CIPHER_CTX *ctx = EVP_CIPHER_CTX_new();
    if (!ctx) {
        setErr(error, wrongKeyMessage);
        return {};
    }

    QByteArray plain(ctLen + 16, Qt::Uninitialized);
    int outLen = 0;
    int finalLen = 0;

    const bool ok =
        EVP_DecryptInit_ex(ctx, EVP_aes_256_gcm(), nullptr, nullptr, nullptr) == 1 &&
        EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_SET_IVLEN, iv.size(), nullptr) == 1 &&
        EVP_DecryptInit_ex(ctx, nullptr, nullptr,
                           reinterpret_cast<const unsigned char *>(key.constData()),
                           reinterpret_cast<const unsigned char *>(iv.constData())) == 1 &&
        (ct.isEmpty() ||
         EVP_DecryptUpdate(ctx, reinterpret_cast<unsigned char *>(plain.data()), &outLen,
                           reinterpret_cast<const unsigned char *>(ct.constData()), ct.size()) == 1) &&
        EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_SET_TAG, kBackupTagLen, tag.data()) == 1 &&
        EVP_DecryptFinal_ex(ctx, reinterpret_cast<unsigned char *>(plain.data()) + outLen, &finalLen) > 0;

    EVP_CIPHER_CTX_free(ctx);

    if (!ok) {
        setErr(error, wrongKeyMessage);
        return {};
    }

    plain.resize(outLen + finalLen);
    setErr(error, {});
    return plain;
}

} // namespace

QByteArray encryptBackup(const QByteArray &plain, const QString &passphrase, QString *error) {
    if (passphrase.isEmpty()) {
        setErr(error, QCoreApplication::translate("Backend", "Encryption key is required."));
        return {};
    }
    QByteArray salt(kBackupSaltLen, Qt::Uninitialized);
    QByteArray iv(kBackupIvLen, Qt::Uninitialized);
    if (RAND_bytes(reinterpret_cast<unsigned char *>(salt.data()), kBackupSaltLen) != 1 ||
        RAND_bytes(reinterpret_cast<unsigned char *>(iv.data()), kBackupIvLen) != 1) {
        setErr(error, QCoreApplication::translate("Backend", "Could not generate random bytes."));
        return {};
    }
    return encryptBackupDeterministic(plain, passphrase, salt, iv, error);
}

QByteArray encryptBackupDeterministic(const QByteArray &plain, const QString &passphrase, const QByteArray &salt,
                                      const QByteArray &iv, QString *error) {
    if (passphrase.isEmpty()) {
        setErr(error, QCoreApplication::translate("Backend", "Encryption key is required."));
        return {};
    }
    if (salt.size() != kBackupSaltLen || iv.size() != kBackupIvLen) {
        setErr(error, QCoreApplication::translate("Backend", "Invalid encryption parameters."));
        return {};
    }
    unsigned char key[kKeyLen];
    if (!deriveKey(passphrase, reinterpret_cast<const unsigned char *>(salt.constData()), salt.size(),
                   kBackupPbkdf2Iterations, key)) {
        OPENSSL_cleanse(key, sizeof(key));
        setErr(error, QCoreApplication::translate("Backend", "Key derivation failed."));
        return {};
    }

    EVP_CIPHER_CTX *ctx = EVP_CIPHER_CTX_new();
    if (!ctx) {
        OPENSSL_cleanse(key, sizeof(key));
        setErr(error, QCoreApplication::translate("Backend", "Encryption failed."));
        return {};
    }

    QByteArray ciphertext(plain.size() + 16, Qt::Uninitialized);
    QByteArray tag(kBackupTagLen, Qt::Uninitialized);
    int outLen = 0;
    int finalLen = 0;

    const bool ok =
        EVP_EncryptInit_ex(ctx, EVP_aes_256_gcm(), nullptr, nullptr, nullptr) == 1 &&
        EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_SET_IVLEN, iv.size(), nullptr) == 1 &&
        EVP_EncryptInit_ex(ctx, nullptr, nullptr, key, reinterpret_cast<const unsigned char *>(iv.constData())) == 1 &&
        (plain.isEmpty() ||
         EVP_EncryptUpdate(ctx, reinterpret_cast<unsigned char *>(ciphertext.data()), &outLen,
                           reinterpret_cast<const unsigned char *>(plain.constData()), plain.size()) == 1) &&
        EVP_EncryptFinal_ex(ctx, reinterpret_cast<unsigned char *>(ciphertext.data()) + outLen, &finalLen) == 1 &&
        EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_GET_TAG, kBackupTagLen, tag.data()) == 1;

    EVP_CIPHER_CTX_free(ctx);
    OPENSSL_cleanse(key, sizeof(key));

    if (!ok) {
        setErr(error, QCoreApplication::translate("Backend", "Encryption failed."));
        return {};
    }

    ciphertext.resize(outLen + finalLen);
    QByteArray out;
    out.reserve(kMagicLen + salt.size() + iv.size() + ciphertext.size() + tag.size());
    out.append(kMagic, kMagicLen);
    out.append(salt);
    out.append(iv);
    out.append(ciphertext);
    out.append(tag);
    setErr(error, {});
    return out;
}

QByteArray decryptBackup(const QByteArray &blob, const QString &passphrase, QString *error) {
    if (passphrase.isEmpty()) {
        setErr(error, QCoreApplication::translate("Backend", "Encryption key is required."));
        return {};
    }
    constexpr int kMinLen = kMagicLen + kBackupSaltLen + kBackupIvLen + kBackupTagLen;
    if (blob.size() < kMinLen || !blob.startsWith(QByteArray(kMagic, kMagicLen))) {
        setErr(error, QCoreApplication::translate("Backend", "Not an encrypted Builder Launcher backup."));
        return {};
    }
    const QByteArray salt = blob.mid(kMagicLen, kBackupSaltLen);
    const QByteArray iv = blob.mid(kMagicLen + kBackupSaltLen, kBackupIvLen);
    const int ctStart = kMagicLen + kBackupSaltLen + kBackupIvLen;
    const int ctLen = blob.size() - ctStart - kBackupTagLen;
    const QByteArray ct = blob.mid(ctStart, ctLen);
    QByteArray tag = blob.right(kBackupTagLen);

    unsigned char key[kKeyLen];
    if (!deriveKey(passphrase, reinterpret_cast<const unsigned char *>(salt.constData()), salt.size(),
                   kBackupPbkdf2Iterations, key)) {
        OPENSSL_cleanse(key, sizeof(key));
        setErr(error, QCoreApplication::translate("Backend", "Key derivation failed."));
        return {};
    }

    EVP_CIPHER_CTX *ctx = EVP_CIPHER_CTX_new();
    if (!ctx) {
        OPENSSL_cleanse(key, sizeof(key));
        setErr(error, QCoreApplication::translate("Backend", "Wrong encryption key."));
        return {};
    }

    QByteArray plain(ctLen + 16, Qt::Uninitialized);
    int outLen = 0;
    int finalLen = 0;

    const bool ok =
        EVP_DecryptInit_ex(ctx, EVP_aes_256_gcm(), nullptr, nullptr, nullptr) == 1 &&
        EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_SET_IVLEN, iv.size(), nullptr) == 1 &&
        EVP_DecryptInit_ex(ctx, nullptr, nullptr, key, reinterpret_cast<const unsigned char *>(iv.constData())) == 1 &&
        (ct.isEmpty() ||
         EVP_DecryptUpdate(ctx, reinterpret_cast<unsigned char *>(plain.data()), &outLen,
                           reinterpret_cast<const unsigned char *>(ct.constData()), ct.size()) == 1) &&
        EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_SET_TAG, kBackupTagLen, tag.data()) == 1 &&
        EVP_DecryptFinal_ex(ctx, reinterpret_cast<unsigned char *>(plain.data()) + outLen, &finalLen) > 0;

    EVP_CIPHER_CTX_free(ctx);
    OPENSSL_cleanse(key, sizeof(key));

    if (!ok) {
        setErr(error, QCoreApplication::translate("Backend", "Wrong encryption key."));
        return {};
    }

    plain.resize(outLen + finalLen);
    setErr(error, {});
    return plain;
}

QByteArray randomCryptoBytes(int len, QString *error) {
    if (len <= 0) {
        setErr(error, QCoreApplication::translate("Backend", "Invalid encryption parameters."));
        return {};
    }
    QByteArray out(len, Qt::Uninitialized);
    if (RAND_bytes(reinterpret_cast<unsigned char *>(out.data()), len) != 1) {
        setErr(error, QCoreApplication::translate("Backend", "Could not generate random bytes."));
        return {};
    }
    setErr(error, {});
    return out;
}

QString randomVaultSaltHex(QString *error) {
    const QByteArray bytes = randomCryptoBytes(kVaultSaltLen, error);
    return bytes.size() == kVaultSaltLen ? QString::fromLatin1(bytes.toHex()) : QString();
}

QByteArray randomVaultKey(QString *error) {
    return randomCryptoBytes(kVaultKeyLen, error);
}

QString formatRecoveryKey(const QByteArray &bytes20, QString *error) {
    if (bytes20.size() != kVaultRecoveryBytesLen) {
        setErr(error, QCoreApplication::translate("Backend", "Invalid recovery key."));
        return {};
    }
    int bits = 0;
    unsigned int value = 0;
    QString raw;
    raw.reserve(32);
    for (int i = 0; i < bytes20.size(); ++i) {
        value = (value << 8) | static_cast<unsigned char>(bytes20[i]);
        bits += 8;
        while (bits >= 5) {
            bits -= 5;
            raw.append(QLatin1Char(kBase32[(value >> bits) & 31]));
        }
    }
    QString grouped;
    grouped.reserve(39);
    for (int i = 0; i < raw.size(); i += 4) {
        if (i > 0)
            grouped.append(QLatin1Char('-'));
        grouped.append(raw.mid(i, 4));
    }
    setErr(error, {});
    return grouped;
}

QByteArray parseRecoveryKey(const QString &input, QString *error) {
    QString clean;
    clean.reserve(32);
    for (const QChar ch : input.toUpper()) {
        if (ch.isSpace() || ch == QLatin1Char('-'))
            continue;
        clean.append(ch);
    }
    if (clean.size() != 32) {
        setErr(error, QCoreApplication::translate("Backend", "Invalid recovery key format."));
        return {};
    }
    int bits = 0;
    unsigned int value = 0;
    QByteArray out;
    out.reserve(kVaultRecoveryBytesLen);
    for (const QChar ch : clean) {
        const char c = ch.toLatin1();
        const char *pos = std::strchr(kBase32, c);
        if (!pos) {
            setErr(error, QCoreApplication::translate("Backend", "Invalid recovery key format."));
            return {};
        }
        value = (value << 5) | static_cast<unsigned int>(pos - kBase32);
        bits += 5;
        if (bits >= 8) {
            bits -= 8;
            out.append(static_cast<char>((value >> bits) & 0xff));
        }
    }
    if (out.size() != kVaultRecoveryBytesLen) {
        setErr(error, QCoreApplication::translate("Backend", "Invalid recovery key format."));
        return {};
    }
    setErr(error, {});
    return out;
}

DerivedPasswordKeys derivePasswordKeys(const QString &password, const QString &saltHex, int iterations, QString *error) {
    DerivedPasswordKeys res;
    if (password.isEmpty()) {
        setErr(error, QCoreApplication::translate("Backend", "Password is required."));
        return res;
    }
    const QByteArray salt = QByteArray::fromHex(saltHex.trimmed().toLatin1());
    if (salt.size() != kVaultSaltLen || iterations <= 0) {
        setErr(error, QCoreApplication::translate("Backend", "Invalid encryption parameters."));
        return res;
    }
    unsigned char master[kKeyLen];
    if (!deriveKey(password, reinterpret_cast<const unsigned char *>(salt.constData()), salt.size(), iterations, master)) {
        OPENSSL_cleanse(master, sizeof(master));
        setErr(error, QCoreApplication::translate("Backend", "Key derivation failed."));
        return res;
    }
    res.masterKey = QByteArray(reinterpret_cast<const char *>(master), kKeyLen);
    OPENSSL_cleanse(master, sizeof(master));
    const QByteArray authBytes = hmacSha256(res.masterKey, kAuthDomain);
    res.kek = hmacSha256(res.masterKey, kKekDomain);
    if (authBytes.size() != 32 || res.kek.size() != 32) {
        setErr(error, QCoreApplication::translate("Backend", "Key derivation failed."));
        return {};
    }
    res.authKeyHex = QString::fromLatin1(authBytes.toHex());
    res.ok = true;
    setErr(error, {});
    return res;
}

DerivedRecoveryKeys deriveRecoveryKeys(const QString &recoveryKey, QString *error) {
    DerivedRecoveryKeys res;
    res.recoveryBytes = parseRecoveryKey(recoveryKey, error);
    if (res.recoveryBytes.size() != kVaultRecoveryBytesLen)
        return res;
    const QByteArray authBytes = hmacSha256(res.recoveryBytes, kRecoveryAuthDomain);
    res.recoveryKek = hmacSha256(res.recoveryBytes, kRecoveryKekDomain);
    if (authBytes.size() != 32 || res.recoveryKek.size() != 32) {
        setErr(error, QCoreApplication::translate("Backend", "Key derivation failed."));
        return {};
    }
    res.recoveryAuthKeyHex = QString::fromLatin1(authBytes.toHex());
    res.ok = true;
    setErr(error, {});
    return res;
}

QString wrapVaultKey(const QByteArray &vaultKey, const QByteArray &wrappingKey,
                     const QByteArray &ivOverride, QString *error) {
    if (vaultKey.size() != kVaultKeyLen) {
        setErr(error, QCoreApplication::translate("Backend", "Invalid encryption parameters."));
        return {};
    }
    return aesGcmSealWithMagic(kWrapMagic, vaultKey, wrappingKey, ivOverride, error);
}

QByteArray unwrapVaultKey(const QString &wrappedB64, const QByteArray &wrappingKey, QString *error) {
    const QByteArray plain = aesGcmOpenWithMagic(
        kWrapMagic,
        wrappedB64,
        wrappingKey,
        QCoreApplication::translate("Backend", "Wrong password or recovery key."),
        error);
    if (plain.size() != kVaultKeyLen) {
        if (error && error->isEmpty())
            *error = QCoreApplication::translate("Backend", "Invalid encryption parameters.");
        return {};
    }
    return plain;
}

QString encryptVaultText(const QByteArray &plainUtf8, const QByteArray &vaultKey,
                         const QByteArray &ivOverride, QString *error) {
    return aesGcmSealWithMagic(kVaultMagic, plainUtf8, vaultKey, ivOverride, error);
}

QByteArray decryptVaultText(const QString &ciphertextB64, const QByteArray &vaultKey, QString *error) {
    return aesGcmOpenWithMagic(
        kVaultMagic,
        ciphertextB64,
        vaultKey,
        QCoreApplication::translate("Backend", "Could not decrypt vault. Unlock with your password."),
        error);
}

RecoveryBundle generateRecoveryBundle(const QByteArray &vaultKey, const QByteArray &recoveryBytesOverride,
                                      const QByteArray &ivOverride, QString *error) {
    RecoveryBundle out;
    QByteArray raw = recoveryBytesOverride.isEmpty() ? randomCryptoBytes(kVaultRecoveryBytesLen, error) : recoveryBytesOverride;
    if (raw.size() != kVaultRecoveryBytesLen)
        return out;
    out.recoveryKey = formatRecoveryKey(raw, error);
    if (out.recoveryKey.isEmpty())
        return out;
    const auto derived = deriveRecoveryKeys(out.recoveryKey, error);
    if (!derived.ok)
        return out;
    out.recoveryAuthKeyHex = derived.recoveryAuthKeyHex;
    out.recoveryWrappedKey = wrapVaultKey(vaultKey, derived.recoveryKek, ivOverride, error);
    out.ok = !out.recoveryWrappedKey.isEmpty();
    return out;
}
