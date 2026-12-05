#include "s3.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QSaveFile>

bool S3Config::credentialsReady() const {
    const QString ep = endpoint.trimmed();
    return !ep.isEmpty() && !bucket.trimmed().isEmpty() && !accessKey.trimmed().isEmpty() && !secretKey.trimmed().isEmpty() &&
           (ep.startsWith(QLatin1String("https://"), Qt::CaseInsensitive) ||
            ep.startsWith(QLatin1String("http://"), Qt::CaseInsensitive));
}

bool S3Config::ready() const {
    return credentialsReady() && !encryptionKey.isEmpty();
}

S3Config loadS3Config(const QString &path) {
    S3Config cfg;
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        return cfg;
    const auto obj = QJsonDocument::fromJson(file.readAll()).object();
    cfg.endpoint = obj.value(QStringLiteral("endpoint")).toString().trimmed();
    cfg.bucket = obj.value(QStringLiteral("bucket")).toString().trimmed();
    cfg.accessKey = obj.value(QStringLiteral("accessKey")).toString().trimmed();
    cfg.secretKey = obj.value(QStringLiteral("secretKey")).toString().trimmed();
    cfg.encryptionKey = obj.value(QStringLiteral("encryptionKey")).toString();
    return cfg;
}

bool saveS3Config(const QString &path, const S3Config &config) {
    QDir().mkpath(QFileInfo(path).absolutePath());
    QJsonObject obj;
    obj.insert(QStringLiteral("endpoint"), config.endpoint.trimmed());
    obj.insert(QStringLiteral("bucket"), config.bucket.trimmed());
    obj.insert(QStringLiteral("accessKey"), config.accessKey.trimmed());
    obj.insert(QStringLiteral("secretKey"), config.secretKey.trimmed());
    obj.insert(QStringLiteral("encryptionKey"), config.encryptionKey);
    const QByteArray bytes = QJsonDocument(obj).toJson(QJsonDocument::Compact);
    QSaveFile file(path);
    if (!file.open(QIODevice::WriteOnly))
        return false;
    file.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    if (file.write(bytes) != bytes.size())
        return false;
    return file.commit();
}

QJsonObject s3GetPayload(const S3Config &config) {
    QJsonObject obj;
    obj.insert(QStringLiteral("endpoint"), config.endpoint.trimmed());
    obj.insert(QStringLiteral("bucket"), config.bucket.trimmed());
    obj.insert(QStringLiteral("accessKey"), config.accessKey.trimmed());
    obj.insert(QStringLiteral("secretKey"), config.secretKey.trimmed());
    return obj;
}

QJsonObject s3PutPayload(const S3Config &config, const QByteArray &encryptedBlob) {
    QJsonObject obj = s3GetPayload(config);
    obj.insert(QStringLiteral("bodyB64"), QString::fromLatin1(encryptedBlob.toBase64()));
    return obj;
}
