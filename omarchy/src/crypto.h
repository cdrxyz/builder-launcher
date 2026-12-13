#pragma once

#include <QByteArray>
#include <QString>

// BLB1 AES-256-GCM backup encryption using PBKDF2-HMAC-SHA256 (120,000 iterations),
// byte-for-byte compatible with Android BackupCrypto.kt and PWA website/public/web/crypto.js.
// Format: "BLB1" (4) || salt (16) || iv (12) || ciphertext (N) || gcm_tag (16).

constexpr int kBackupPbkdf2Iterations = 120000;
constexpr int kBackupSaltLen = 16;
constexpr int kBackupIvLen = 12;
constexpr int kBackupTagLen = 16;

QByteArray encryptBackup(const QByteArray &plain, const QString &passphrase, QString *error = nullptr);
QByteArray encryptBackupDeterministic(const QByteArray &plain, const QString &passphrase, const QByteArray &salt,
                                      const QByteArray &iv, QString *error = nullptr);
QByteArray decryptBackup(const QByteArray &blob, const QString &passphrase, QString *error = nullptr);

// BLV1 / BLW1 zero-knowledge private vault encryption,
// byte-for-byte compatible with website/public/web/vault-crypto.js,
// Android VaultCrypto.kt, and iOS VaultCrypto.swift.

constexpr int kVaultKdfIterations = 210000;
constexpr int kVaultSaltLen = 16;
constexpr int kVaultKeyLen = 32;
constexpr int kVaultIvLen = 12;
constexpr int kVaultRecoveryBytesLen = 20;

struct DerivedPasswordKeys {
    QByteArray masterKey;
    QString authKeyHex;
    QByteArray kek;
    bool ok = false;
};

struct DerivedRecoveryKeys {
    QByteArray recoveryBytes;
    QString recoveryAuthKeyHex;
    QByteArray recoveryKek;
    bool ok = false;
};

struct RecoveryBundle {
    QString recoveryKey;
    QString recoveryAuthKeyHex;
    QString recoveryWrappedKey;
    bool ok = false;
};

QByteArray randomCryptoBytes(int len, QString *error = nullptr);
QString randomVaultSaltHex(QString *error = nullptr);
QByteArray randomVaultKey(QString *error = nullptr);

QString formatRecoveryKey(const QByteArray &bytes20, QString *error = nullptr);
QByteArray parseRecoveryKey(const QString &input, QString *error = nullptr);

DerivedPasswordKeys derivePasswordKeys(const QString &password, const QString &saltHex,
                                       int iterations = kVaultKdfIterations, QString *error = nullptr);
DerivedRecoveryKeys deriveRecoveryKeys(const QString &recoveryKey, QString *error = nullptr);

QString wrapVaultKey(const QByteArray &vaultKey, const QByteArray &wrappingKey,
                     const QByteArray &ivOverride = {}, QString *error = nullptr);
QByteArray unwrapVaultKey(const QString &wrappedB64, const QByteArray &wrappingKey, QString *error = nullptr);

QString encryptVaultText(const QByteArray &plainUtf8, const QByteArray &vaultKey,
                         const QByteArray &ivOverride = {}, QString *error = nullptr);
QByteArray decryptVaultText(const QString &ciphertextB64, const QByteArray &vaultKey, QString *error = nullptr);

RecoveryBundle generateRecoveryBundle(const QByteArray &vaultKey, const QByteArray &recoveryBytesOverride = {},
                                      const QByteArray &ivOverride = {}, QString *error = nullptr);
