#include "http.h"

#include <QCoreApplication>
#include <QNetworkReply>
#include <QTimer>
#include <algorithm>
#include <memory>

namespace {

constexpr int kMaxRedirects = 5;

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

bool sameOrigin(const QUrl &a, const QUrl &b) {
    return a.scheme().compare(b.scheme(), Qt::CaseInsensitive) == 0 &&
           a.host().compare(b.host(), Qt::CaseInsensitive) == 0 &&
           effectivePort(a) == effectivePort(b);
}

bool isRedirectStatus(int status) {
    return status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
}

bool isSensitiveHeader(const QByteArray &name) {
    const QByteArray lower = name.trimmed().toLower();
    return lower == "authorization" || lower == "cookie";
}

} // namespace

Http::Http(QObject *parent) : QObject(parent) {}

Http::~Http() {
    m_destroying = true;
    const auto replies = m_replies;
    m_replies.clear();
    m_byId.clear();
    for (QNetworkReply *reply : replies) {
        reply->disconnect(this);
        reply->abort();
        reply->deleteLater();
    }
}

void Http::cancel(quint64 requestId) {
    if (requestId == 0)
        return;
    QNetworkReply *reply = m_byId.take(requestId);
    if (!reply)
        return;
    reply->abort();
}

quint64 Http::request(const QString &method, const QUrl &url, const QByteArray &body, const QString &token, Done done,
                      int timeoutMs) {
    return request(method, url, body, token, QByteArrayLiteral("application/json"), timeoutMs, nullptr,
                   [done](int status, const QString &, const QByteArray &payload, const QString &message) {
                       if (done)
                           done(status, payload, message);
                   });
}

quint64 Http::request(const QString &method, const QUrl &url, const QByteArray &body, const QString &token,
                      const QByteArray &accept, int timeoutMs, Chunk onChunk, StreamDone done,
                      const QString &userAgent, const HeaderList &extraHeaders, bool bufferChunks,
                      const HopGuard &hopGuard) {
    if (m_destroying)
        return 0;
    const quint64 requestId = m_nextId++;
    dispatch(requestId, method, url, body, token, accept, timeoutMs, std::move(onChunk), std::move(done),
             userAgent, extraHeaders, bufferChunks, kMaxRedirects, hopGuard);
    return requestId;
}

void Http::dispatch(quint64 requestId, const QString &method, const QUrl &url, const QByteArray &body,
                    const QString &token, const QByteArray &accept, int timeoutMs, Chunk onChunk, StreamDone done,
                    const QString &userAgent, const HeaderList &extraHeaders, bool bufferChunks, int redirectsLeft,
                    const HopGuard &hopGuard) {
    if (m_destroying)
        return;
    const QString initialScheme = url.scheme().toLower();
    if (!url.isValid() || (initialScheme != QLatin1String("http") && initialScheme != QLatin1String("https"))) {
        if (done)
            done(0, QString(), QByteArray(), QStringLiteral("URL scheme not allowed"));
        return;
    }
    if (hopGuard && !hopGuard(url)) {
        if (done)
            done(0, QString(), QByteArray(), QStringLiteral("URL not allowed"));
        return;
    }
    QNetworkRequest request(url);
    request.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
    request.setHeader(QNetworkRequest::UserAgentHeader,
                      userAgent.isEmpty() ? QStringLiteral("BuilderLauncher/0.1.0") : userAgent);
    request.setRawHeader("accept", accept.isEmpty() ? QByteArrayLiteral("application/json") : accept);

    bool hasContentType = false;
    bool hasAuthorization = false;
    for (const auto &header : extraHeaders) {
        const QByteArray lower = header.first.trimmed().toLower();
        if (lower.isEmpty() || lower == "host")
            continue;
        if (lower == "content-type")
            hasContentType = true;
        else if (lower == "authorization")
            hasAuthorization = true;
        request.setRawHeader(header.first, header.second);
    }
    if (!body.isEmpty() && !hasContentType)
        request.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    if (!token.isEmpty() && !hasAuthorization)
        request.setRawHeader("authorization", QByteArray("Bearer ") + token.toUtf8());

    QNetworkReply *reply = nullptr;
    if (method == QLatin1String("GET"))
        reply = m_network.get(request);
    else if (method == QLatin1String("PUT"))
        reply = m_network.put(request, body);
    else
        reply = m_network.sendCustomRequest(request, method.toUtf8(), body);
    m_replies.insert(reply);
    m_byId.insert(requestId, reply);
    QObject::connect(reply, &QObject::destroyed, this, [this, reply, requestId] {
        m_replies.remove(reply);
        if (m_byId.value(requestId) == reply)
            m_byId.remove(requestId);
    });

    auto *timer = new QTimer(reply);
    timer->setSingleShot(true);
    auto timedOut = std::make_shared<bool>(false);
    QObject::connect(timer, &QTimer::timeout, reply, [reply, timedOut] {
        *timedOut = true;
        reply->abort();
    });
    const auto resetTimer = [timer, timeoutMs] {
        if (timeoutMs > 0)
            timer->start(timeoutMs);
    };
    resetTimer();

    QObject::connect(reply, &QNetworkReply::downloadProgress, reply, [resetTimer](qint64, qint64) { resetTimer(); });
    QObject::connect(reply, &QNetworkReply::uploadProgress, reply, [resetTimer](qint64, qint64) { resetTimer(); });

    auto buffer = std::make_shared<QByteArray>();
    QObject::connect(reply, &QNetworkReply::readyRead, this,
                     [this, reply, buffer, onChunk, bufferChunks, resetTimer] {
                         resetTimer();
                         if (m_destroying)
                             return;
                         const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
                         if (isRedirectStatus(status) && reply->hasRawHeader("Location"))
                             return;
                         if (!onChunk)
                             return;
                         const QByteArray chunk = reply->readAll();
                         if (chunk.isEmpty())
                             return;
                         if (bufferChunks)
                             buffer->append(chunk);
                         onChunk(chunk);
                     });

    QObject::connect(reply, &QNetworkReply::finished, this,
                     [this, reply, timer, timedOut, requestId, method, url, body, token, accept, timeoutMs,
                      onChunk, done, userAgent, extraHeaders, bufferChunks, redirectsLeft, buffer, hopGuard] {
                         timer->stop();
                         m_replies.remove(reply);
                         if (m_byId.value(requestId) == reply)
                             m_byId.remove(requestId);
                         if (m_destroying) {
                             reply->deleteLater();
                             return;
                         }
                         const auto error = reply->error();
                         const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
                         const QUrl redirectTarget =
                             reply->attribute(QNetworkRequest::RedirectionTargetAttribute).toUrl();
                         if (error == QNetworkReply::NoError && isRedirectStatus(status) && !redirectTarget.isEmpty() &&
                             redirectsLeft > 0) {
                             const QUrl nextUrl = url.resolved(redirectTarget);
                             const QString scheme = nextUrl.scheme().toLower();
                             if (nextUrl.isValid() &&
                                 (scheme == QLatin1String("http") || scheme == QLatin1String("https"))) {
                                 const bool downgrade =
                                     url.scheme().compare(QLatin1String("https"), Qt::CaseInsensitive) == 0 &&
                                     scheme == QLatin1String("http");
                                 const bool hasCreds = !token.isEmpty() ||
                                     std::any_of(extraHeaders.cbegin(), extraHeaders.cend(),
                                                 [](const auto &h) { return isSensitiveHeader(h.first); });
                                 if (downgrade && hasCreds) {
                                     reply->deleteLater();
                                     if (done)
                                         done(0, QString(), QByteArray(), QStringLiteral("Blocked HTTPS to HTTP redirect"));
                                     return;
                                 }
                                 const bool keepCreds = sameOrigin(url, nextUrl);
                                 QString nextToken = keepCreds ? token : QString();
                                 HeaderList nextHeaders;
                                 for (const auto &h : extraHeaders) {
                                     if (!keepCreds && isSensitiveHeader(h.first))
                                         continue;
                                     nextHeaders.append(h);
                                 }
                                 QString nextMethod = method;
                                 QByteArray nextBody = body;
                                 if (status == 303 ||
                                     ((status == 301 || status == 302) &&
                                      method.compare(QLatin1String("POST"), Qt::CaseInsensitive) == 0)) {
                                     nextMethod = QStringLiteral("GET");
                                     nextBody.clear();
                                 }
                                 reply->deleteLater();
                                 if (hopGuard && !hopGuard(nextUrl)) {
                                     if (done)
                                         done(0, QString(), QByteArray(), QStringLiteral("Redirect target not allowed"));
                                     return;
                                 }
                                 dispatch(requestId, nextMethod, nextUrl, nextBody, nextToken, accept, timeoutMs,
                                          onChunk, done, userAgent, nextHeaders, bufferChunks, redirectsLeft - 1,
                                          hopGuard);
                                 return;
                             }
                         }

                         const QString contentType = reply->header(QNetworkRequest::ContentTypeHeader).toString();
                         const QByteArray tail = reply->readAll();
                         if (!tail.isEmpty()) {
                             if (onChunk && !bufferChunks) {
                                 onChunk(tail);
                             } else {
                                 buffer->append(tail);
                                 if (onChunk)
                                     onChunk(tail);
                             }
                         }
                         QString message;
                         if (error == QNetworkReply::OperationCanceledError) {
                             message = *timedOut
                                           ? QCoreApplication::translate("Backend", "Request timed out. Try again.")
                                           : QCoreApplication::translate("Backend", "Request canceled.");
                         } else if (error != QNetworkReply::NoError && status == 0) {
                             message = reply->errorString();
                         }
                         const QByteArray payload = *buffer;
                         reply->deleteLater();
                         if (done)
                             done(status, contentType, payload, message);
                     });
}
