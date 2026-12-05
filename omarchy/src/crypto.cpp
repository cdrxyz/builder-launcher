#include "crypto.h"

#include <QCoreApplication>

#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/rand.h>

namespace {

constexpr char kMagic[4] = {'B', 'L', 'B', '1'};
constexpr int kMagicLen = 4;
constexpr int kKeyLen = 32;

bool deriveKey(const QString &passphrase, const unsigned char *salt, int saltLen, unsigned char *outKey) {
    const QByteArray passUtf8 = passphrase.toUtf8();
    return PKCS5_PBKDF2_HMAC(passUtf8.constData(), passUtf8.size(), salt, saltLen, kBackupPbkdf2Iterations, EVP_sha256(),
                             kKeyLen, outKey) == 1;
}

void setErr(QString *error, const QString &message) {
    if (error)
        *error = message;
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
    if (!deriveKey(passphrase, reinterpret_cast<const unsigned char *>(salt.constData()), salt.size(), key)) {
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
    if (!deriveKey(passphrase, reinterpret_cast<const unsigned char *>(salt.constData()), salt.size(), key)) {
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
