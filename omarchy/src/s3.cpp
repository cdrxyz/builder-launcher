#include "s3.h"

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QSaveFile>
#include <QStringList>

#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>

namespace {

bool isUnreservedByte(unsigned char b) {
    return (b >= 'A' && b <= 'Z') || (b >= 'a' && b <= 'z') || (b >= '0' && b <= '9') ||
           b == '-' || b == '.' || b == '_' || b == '~';
}

QString uriEncode(const QString &input, bool encodeSlash) {
    const QByteArray bytes = input.toUtf8();
    static constexpr char kHex[] = "0123456789ABCDEF";
    QString out;
    out.reserve(bytes.size());
    for (unsigned char b : bytes) {
        if (isUnreservedByte(b) || (b == '/' && !encodeSlash)) {
            out.append(QLatin1Char(static_cast<char>(b)));
        } else {
            out.append(QLatin1Char('%'));
            out.append(QLatin1Char(kHex[(b >> 4) & 0x0f]));
            out.append(QLatin1Char(kHex[b & 0x0f]));
        }
    }
    return out;
}

QString hostOf(const QString &url) {
    const int schemeIdx = url.indexOf(QStringLiteral("://"));
    const QString noScheme = schemeIdx >= 0 ? url.mid(schemeIdx + 3) : url;
    const int slash = noScheme.indexOf(QLatin1Char('/'));
    const QString authority = slash >= 0 ? noScheme.left(slash) : noScheme;
    const int q = authority.indexOf(QLatin1Char('?'));
    return (q >= 0 ? authority.left(q) : authority).toLower();
}

QString pathOf(const QString &url) {
    const int schemeIdx = url.indexOf(QStringLiteral("://"));
    const QString noScheme = schemeIdx >= 0 ? url.mid(schemeIdx + 3) : url;
    const int slash = noScheme.indexOf(QLatin1Char('/'));
    if (slash < 0)
        return QStringLiteral("/");
    QString path = noScheme.mid(slash + 1);
    const int q = path.indexOf(QLatin1Char('?'));
    if (q >= 0)
        path = path.left(q);
    if (path.isEmpty())
        return QStringLiteral("/");
    const QStringList parts = path.split(QLatin1Char('/'));
    QStringList encoded;
    encoded.reserve(parts.size());
    for (const QString &part : parts)
        encoded.append(uriEncode(part, true));
    return QLatin1Char('/') + encoded.join(QLatin1Char('/'));
}

QByteArray hmacSha256(const QByteArray &key, const QByteArray &data) {
    unsigned char out[EVP_MAX_MD_SIZE];
    unsigned int outLen = 0;
    if (!HMAC(EVP_sha256(), key.constData(), key.size(),
              reinterpret_cast<const unsigned char *>(data.constData()), static_cast<size_t>(data.size()),
              out, &outLen)) {
        return {};
    }
    return QByteArray(reinterpret_cast<const char *>(out), static_cast<int>(outLen));
}

QByteArray deriveSigningKey(const QString &secretKey, const QString &dateStamp, const QString &region) {
    QByteArray kSecret = QByteArrayLiteral("AWS4") + secretKey.toUtf8();
    QByteArray kDate = hmacSha256(kSecret, dateStamp.toUtf8());
    QByteArray kRegion = hmacSha256(kDate, region.toUtf8());
    QByteArray kService = hmacSha256(kRegion, QByteArrayLiteral("s3"));
    QByteArray kSigning = hmacSha256(kService, QByteArrayLiteral("aws4_request"));
    if (!kSecret.isEmpty())
        OPENSSL_cleanse(kSecret.data(), static_cast<size_t>(kSecret.size()));
    if (!kDate.isEmpty())
        OPENSSL_cleanse(kDate.data(), static_cast<size_t>(kDate.size()));
    if (!kRegion.isEmpty())
        OPENSSL_cleanse(kRegion.data(), static_cast<size_t>(kRegion.size()));
    if (!kService.isEmpty())
        OPENSSL_cleanse(kService.data(), static_cast<size_t>(kService.size()));
    return kSigning;
}

} // namespace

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

bool deleteS3Config(const QString &path) {
    if (!QFile::exists(path))
        return true;
    return QFile::remove(path);
}

QString s3RegionFor(const QString &endpoint) {
    const QString hostWithPort = hostOf(endpoint);
    const int colon = hostWithPort.indexOf(QLatin1Char(':'));
    const QString host = colon >= 0 ? hostWithPort.left(colon) : hostWithPort;
    if (host.endsWith(QLatin1String("r2.cloudflarestorage.com")))
        return QStringLiteral("auto");
    if (host == QLatin1String("s3.amazonaws.com") || host == QLatin1String("s3.dualstack.amazonaws.com"))
        return QStringLiteral("us-east-1");
    if (host.startsWith(QLatin1String("s3."))) {
        const QStringList parts = host.split(QLatin1Char('.'));
        if (parts.size() >= 2 && !parts.at(1).isEmpty())
            return parts.at(1);
    }
    return QStringLiteral("us-east-1");
}

QString s3ObjectUrl(const QString &endpoint, const QString &bucket, const QString &key) {
    QString base = endpoint.trimmed();
    while (base.endsWith(QLatin1Char('/')))
        base.chop(1);
    QString b = bucket.trimmed();
    while (b.startsWith(QLatin1Char('/')))
        b.remove(0, 1);
    while (b.endsWith(QLatin1Char('/')))
        b.chop(1);
    QString k = key.trimmed();
    while (k.startsWith(QLatin1Char('/')))
        k.remove(0, 1);
    return base + QLatin1Char('/') + b + QLatin1Char('/') + k;
}

QString s3AmzDateUtc(const QDateTime &utcNow) {
    return utcNow.toUTC().toString(QStringLiteral("yyyyMMdd'T'HHmmss'Z'"));
}

QString s3Sha256Hex(const QByteArray &data) {
    unsigned char digest[EVP_MAX_MD_SIZE];
    unsigned int len = 0;
    if (EVP_Digest(data.constData(), static_cast<size_t>(data.size()), digest, &len, EVP_sha256(), nullptr) != 1)
        return {};
    return QString::fromLatin1(QByteArray(reinterpret_cast<const char *>(digest), static_cast<int>(len)).toHex());
}

QMap<QString, QString> s3SignRequest(const QString &method, const QString &url, const QString &accessKey,
                                     const QString &secretKey, const QString &region, const QByteArray &payload,
                                     const QString &amzDate, const QMap<QString, QString> &extraHeaders) {
    const QString host = hostOf(url);
    const QString uri = pathOf(url);
    const QString payloadHash = s3Sha256Hex(payload);

    QMap<QString, QString> headers;
    headers.insert(QStringLiteral("host"), host);
    headers.insert(QStringLiteral("x-amz-content-sha256"), payloadHash);
    headers.insert(QStringLiteral("x-amz-date"), amzDate);
    for (auto it = extraHeaders.constBegin(); it != extraHeaders.constEnd(); ++it)
        headers.insert(it.key().toLower(), it.value());

    QString canonicalHeaders;
    QStringList signedNames;
    for (auto it = headers.constBegin(); it != headers.constEnd(); ++it) {
        signedNames.append(it.key());
        canonicalHeaders += it.key() + QLatin1Char(':') + it.value().trimmed() + QLatin1Char('\n');
    }
    const QString signedHeaderList = signedNames.join(QLatin1Char(';'));
    const QString canonical = method.toUpper() + QLatin1Char('\n') +
                              uri + QLatin1Char('\n') +
                              QLatin1Char('\n') +
                              canonicalHeaders + QLatin1Char('\n') +
                              signedHeaderList + QLatin1Char('\n') +
                              payloadHash;
    const QString dateStamp = amzDate.left(8);
    const QString scope = dateStamp + QLatin1Char('/') + region + QStringLiteral("/s3/aws4_request");
    const QString stringToSign = QStringLiteral("AWS4-HMAC-SHA256\n") +
                                 amzDate + QLatin1Char('\n') +
                                 scope + QLatin1Char('\n') +
                                 s3Sha256Hex(canonical.toUtf8());

    QByteArray signingKey = deriveSigningKey(secretKey, dateStamp, region);
    const QString signature = QString::fromLatin1(hmacSha256(signingKey, stringToSign.toUtf8()).toHex());
    if (!signingKey.isEmpty())
        OPENSSL_cleanse(signingKey.data(), static_cast<size_t>(signingKey.size()));

    const QString authorization = QStringLiteral("AWS4-HMAC-SHA256 Credential=%1/%2, SignedHeaders=%3, Signature=%4")
                                      .arg(accessKey, scope, signedHeaderList, signature);
    headers.insert(QStringLiteral("authorization"), authorization);
    return headers;
}

QString s3HttpError(int status, const QByteArray &body, bool upload) {
    if (status == 403)
        return QCoreApplication::translate("Backend", "S3 access denied.");
    if (status == 404) {
        return upload ? QCoreApplication::translate("Backend", "S3 bucket not found.")
                      : QCoreApplication::translate("Backend", "No backup in that bucket.");
    }
    QString snippet = QString::fromUtf8(body).simplified().left(180);
    if (!snippet.isEmpty())
        return QStringLiteral("S3 HTTP %1: %2").arg(status).arg(snippet);
    return QStringLiteral("S3 HTTP %1").arg(status);
}
