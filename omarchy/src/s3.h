#pragma once

#include <QByteArray>
#include <QJsonObject>
#include <QString>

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
QJsonObject s3GetPayload(const S3Config &config);
QJsonObject s3PutPayload(const S3Config &config, const QByteArray &encryptedBlob);
