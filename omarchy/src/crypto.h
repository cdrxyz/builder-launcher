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
