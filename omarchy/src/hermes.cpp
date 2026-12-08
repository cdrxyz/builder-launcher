#include "hermes.h"

#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QStringList>
#include <QUrl>
#include <QUrlQuery>

namespace {

constexpr int kHermesApiPort = 8642;
constexpr int kHermesWebUiPort = 9119;

bool isWebUiPort(int port) {
    return port == kHermesWebUiPort || port == 8787 || port == 5173;
}

int effectivePort(const QUrl &url) {
    if (url.port() > 0)
        return url.port();
    const QString scheme = url.scheme().toLower();
    if (scheme == QLatin1String("https"))
        return 443;
    if (scheme == QLatin1String("http"))
        return 80;
    return -1;
}

QString formatCleanUrl(QUrl url) {
    url.setFragment(QString());
    QString path = url.path();
    while (path.endsWith(QLatin1Char('/')))
        path.chop(1);
    url.setPath(path);
    QString out = url.toString();
    while (out.endsWith(QLatin1Char('/')) && !url.hasQuery())
        out.chop(1);
    return out;
}

QString withPort(const QString &norm, int port) {
    QUrl url(norm);
    if (!url.isValid() || url.host().isEmpty())
        return {};
    url.setPort(port);
    return formatCleanUrl(url);
}

bool parseIpv4(const QString &host, int out[4]) {
    const QStringList parts = host.split(QLatin1Char('.'));
    if (parts.size() != 4)
        return false;
    for (int i = 0; i < 4; ++i) {
        bool ok = false;
        const int v = parts.at(i).toInt(&ok);
        if (!ok || v < 0 || v > 255)
            return false;
        out[i] = v;
    }
    return true;
}

} // namespace

QString normalizeHermesUrl(const QString &raw) {
    QString text = raw.trimmed();
    while (text.endsWith(QLatin1Char('/')))
        text.chop(1);
    if (text.isEmpty())
        return {};
    QUrl url(text);
    const QString scheme = url.scheme().toLower();
    if (!url.isValid() || (scheme != QLatin1String("http") && scheme != QLatin1String("https")) ||
        url.host().trimmed().isEmpty()) {
        return {};
    }
    return formatCleanUrl(url);
}

QString hermesApiBaseFromWeb(const QString &raw) {
    const QString norm = normalizeHermesUrl(raw);
    if (norm.isEmpty())
        return {};
    const QUrl url(norm);
    if (isWebUiPort(effectivePort(url))) {
        const QString mapped = withPort(norm, kHermesApiPort);
        return mapped.isEmpty() ? norm : mapped;
    }
    return norm;
}

QString hermesWebUrlWithPrompt(const QString &webUrl, const QString &prompt) {
    const QString text = webUrl.trimmed();
    if (text.isEmpty())
        return {};
    QUrl url(text);
    const QString scheme = url.scheme().toLower();
    if (!url.isValid() || (scheme != QLatin1String("http") && scheme != QLatin1String("https")) ||
        url.host().trimmed().isEmpty()) {
        return {};
    }
    const QString q = prompt.trimmed().left(2000);
    if (!q.isEmpty()) {
        QUrlQuery query(url);
        query.removeAllQueryItems(QStringLiteral("q"));
        query.addQueryItem(QStringLiteral("q"), q);
        url.setQuery(query);
    }
    return url.toString(QUrl::FullyEncoded);
}

HermesResolvedUrls hermesResolvedUrls(const QString &hermesWebUrl, const QString &hermesBaseUrl) {
    const QString explicitWeb = normalizeHermesUrl(hermesWebUrl);
    const QString explicitBase = normalizeHermesUrl(hermesBaseUrl);

    QString webUrl = explicitWeb;
    if (webUrl.isEmpty() && !explicitBase.isEmpty()) {
        const QUrl parsed(explicitBase);
        const int port = effectivePort(parsed);
        if (isWebUiPort(port)) {
            webUrl = explicitBase;
        } else if (port == kHermesApiPort) {
            const QString mapped = withPort(explicitBase, kHermesWebUiPort);
            webUrl = mapped.isEmpty() ? explicitBase : mapped;
        } else {
            webUrl = explicitBase;
        }
    }

    QString apiBase;
    const bool baseIsWebUi = !explicitBase.isEmpty() && isWebUiPort(effectivePort(QUrl(explicitBase)));
    if (!explicitBase.isEmpty() && !baseIsWebUi) {
        apiBase = explicitBase;
    } else if (!webUrl.isEmpty()) {
        apiBase = hermesApiBaseFromWeb(webUrl);
    } else if (!explicitBase.isEmpty()) {
        apiBase = hermesApiBaseFromWeb(explicitBase);
    }

    return HermesResolvedUrls{webUrl, apiBase};
}

bool isLocalOrLanUrl(const QString &raw) {
    const QUrl url(raw.trimmed());
    if (!url.isValid())
        return false;
    const QString scheme = url.scheme().toLower();
    if (scheme != QLatin1String("http") && scheme != QLatin1String("https"))
        return false;
    const QString host = url.host().toLower();
    if (host.isEmpty())
        return false;
    if (host == QLatin1String("localhost") || host.endsWith(QLatin1String(".localhost")) ||
        host.endsWith(QLatin1String(".local")) || host.endsWith(QLatin1String(".ts.net")) ||
        host == QLatin1String("::1") || host == QLatin1String("[::1]")) {
        return true;
    }
    int ip[4] = {};
    if (parseIpv4(host, ip)) {
        const int a = ip[0];
        const int b = ip[1];
        if (a == 127 || a == 10 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31) ||
            (a == 169 && b == 254) || (a == 100 && b >= 64 && b <= 127)) {
            return true;
        }
    }
    return false;
}

bool isPublicHttpsUrl(const QString &raw) {
    const QUrl url(raw.trimmed());
    if (!url.isValid() || url.scheme().compare(QLatin1String("https"), Qt::CaseInsensitive) != 0)
        return false;
    if (!url.userName().isEmpty() || !url.password().isEmpty())
        return false;
    const QString host = url.host().toLower();
    if (host.isEmpty() || host == QLatin1String("localhost") || host.endsWith(QLatin1String(".localhost")) ||
        host.endsWith(QLatin1String(".local")) || host.endsWith(QLatin1String(".ts.net")) ||
        host == QLatin1String("metadata.google.internal") || host.contains(QLatin1Char(':'))) {
        return false;
    }
    int ip[4] = {};
    if (parseIpv4(host, ip)) {
        const int a = ip[0];
        const int b = ip[1];
        if (a == 10 || a == 127 || a == 0 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31) ||
            (a == 169 && b == 254) || (a == 100 && b >= 64 && b <= 127)) {
            return false;
        }
    }
    return true;
}

QString hermesChatRoot(const QString &base) {
    QString trimmed = base.trimmed();
    while (trimmed.endsWith(QLatin1Char('/')))
        trimmed.chop(1);
    if (trimmed.isEmpty())
        return {};
    if (trimmed.endsWith(QLatin1String("/v1"), Qt::CaseInsensitive))
        return trimmed;
    return trimmed + QStringLiteral("/v1");
}

QString parseHermesSseReply(const QByteArray &raw, QString *errorOut) {
    if (errorOut)
        errorOut->clear();
    QString src = QString::fromUtf8(raw);
    src.replace(QStringLiteral("\r\n"), QStringLiteral("\n"));
    const QStringList frames = src.split(QStringLiteral("\n\n"), Qt::SkipEmptyParts);
    QString text;
    QString error;
    for (const QString &frame : frames) {
        if (frame.trimmed().isEmpty())
            continue;
        QString event = QStringLiteral("message");
        QStringList dataLines;
        for (const QString &line : frame.split(QLatin1Char('\n'))) {
            if (line.startsWith(QLatin1String("event:"))) {
                event = line.mid(6).trimmed();
            } else if (line.startsWith(QLatin1String("data:"))) {
                QString payload = line.mid(5);
                if (payload.startsWith(QLatin1Char(' ')))
                    payload.remove(0, 1);
                dataLines.append(payload);
            }
        }
        const QString data = dataLines.join(QLatin1Char('\n'));
        if (event == QLatin1String("error")) {
            const auto obj = QJsonDocument::fromJson(data.toUtf8()).object();
            error = obj.value(QStringLiteral("error")).toString(
                obj.value(QStringLiteral("message")).toString(data));
            continue;
        }
        if (event == QLatin1String("token") || event == QLatin1String("message") || event == QLatin1String("done")) {
            const auto obj = QJsonDocument::fromJson(data.toUtf8()).object();
            const QString piece = obj.value(QStringLiteral("text")).toString();
            if (!piece.isEmpty())
                text += piece;
        }
    }
    if (!error.isEmpty()) {
        if (errorOut)
            *errorOut = error;
        return {};
    }
    return text;
}

QString parseOpenAiChatReply(const QByteArray &raw, QString *errorOut) {
    if (errorOut)
        errorOut->clear();
    const auto doc = QJsonDocument::fromJson(raw);
    if (!doc.isObject())
        return {};
    const auto obj = doc.object();
    const auto choices = obj.value(QStringLiteral("choices")).toArray();
    if (!choices.isEmpty()) {
        const auto msg = choices.first().toObject().value(QStringLiteral("message")).toObject();
        const QString content = msg.value(QStringLiteral("content")).toString();
        if (!content.isEmpty())
            return content;
    }
    const QString direct = obj.value(QStringLiteral("text")).toString();
    if (!direct.isEmpty())
        return direct;
    QString errMsg;
    const auto errVal = obj.value(QStringLiteral("error"));
    if (errVal.isString())
        errMsg = errVal.toString();
    else if (errVal.isObject())
        errMsg = errVal.toObject().value(QStringLiteral("message")).toString();
    if (!errMsg.isEmpty()) {
        if (errorOut) {
            *errorOut = errMsg;
            return {};
        }
        return errMsg;
    }
    return {};
}
