#pragma once

#include <QByteArray>
#include <QDateTime>
#include <QMap>
#include <QString>

constexpr const char *kS3ObjectKey = "builder-launcher/backup.enc";

struct S3Config {
    QString endpoint;
    QString bucket;
    QString accessKey;
    QString secretKey;
    QString encryptionKey;

    bool credentialsReady() const;
    bool ready() const;
};

S3Config loadS3Config(const QString &path);
bool saveS3Config(const QString &path, const S3Config &config);
bool deleteS3Config(const QString &path);

QString s3RegionFor(const QString &endpoint);
QString s3ObjectUrl(const QString &endpoint, const QString &bucket,
                    const QString &key = QString::fromLatin1(kS3ObjectKey));
QString s3AmzDateUtc(const QDateTime &utcNow);
QString s3Sha256Hex(const QByteArray &data);
QMap<QString, QString> s3SignRequest(const QString &method, const QString &url, const QString &accessKey,
                                     const QString &secretKey, const QString &region, const QByteArray &payload,
                                     const QString &amzDate, const QMap<QString, QString> &extraHeaders = {});
QString s3HttpError(int status, const QByteArray &body, bool upload);
