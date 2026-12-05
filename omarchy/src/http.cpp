#include "http.h"

#include <QCoreApplication>
#include <QNetworkReply>
#include <QTimer>
#include <memory>

Http::Http(QObject *parent) : QObject(parent) {}

Http::~Http() {
    m_destroying = true;
    const auto replies = m_replies;
    m_replies.clear();
    for (QNetworkReply *reply : replies) {
        reply->disconnect(this);
        reply->abort();
        reply->deleteLater();
    }
}

void Http::request(const QString &method, const QUrl &url, const QByteArray &body, const QString &token, Done done,
                   int timeoutMs) {
    request(method, url, body, token, QByteArrayLiteral("application/json"), timeoutMs, nullptr,
            [done](int status, const QString &, const QByteArray &payload, const QString &message) {
                if (done)
                    done(status, payload, message);
            });
}

void Http::request(const QString &method, const QUrl &url, const QByteArray &body, const QString &token,
                   const QByteArray &accept, int timeoutMs, Chunk onChunk, StreamDone done,
                   const QString &userAgent) {
    if (m_destroying)
        return;
    QNetworkRequest request(url);
    request.setHeader(QNetworkRequest::UserAgentHeader,
                      userAgent.isEmpty() ? QStringLiteral("BuilderLauncher/0.1.0") : userAgent);
    request.setRawHeader("accept", accept.isEmpty() ? QByteArrayLiteral("application/json") : accept);
    if (!body.isEmpty())
        request.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    if (!token.isEmpty())
        request.setRawHeader("authorization", QByteArray("Bearer ") + token.toUtf8());
    QNetworkReply *reply = nullptr;
    if (method == QLatin1String("GET"))
        reply = m_network.get(request);
    else if (method == QLatin1String("PUT"))
        reply = m_network.put(request, body);
    else
        reply = m_network.sendCustomRequest(request, method.toUtf8(), body);
    m_replies.insert(reply);
    QObject::connect(reply, &QObject::destroyed, this, [this, reply] { m_replies.remove(reply); });
    auto *timer = new QTimer(reply);
    timer->setSingleShot(true);
    QObject::connect(timer, &QTimer::timeout, reply, [reply] { reply->abort(); });
    timer->start(timeoutMs);
    auto buffer = std::make_shared<QByteArray>();
    if (onChunk) {
        QObject::connect(reply, &QNetworkReply::readyRead, this, [this, reply, buffer, onChunk] {
            if (m_destroying)
                return;
            const QByteArray chunk = reply->readAll();
            if (chunk.isEmpty())
                return;
            buffer->append(chunk);
            onChunk(chunk);
        });
    }
    QObject::connect(reply, &QNetworkReply::finished, this, [this, reply, buffer, done] {
        m_replies.remove(reply);
        if (m_destroying) {
            reply->deleteLater();
            return;
        }
        const auto error = reply->error();
        const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
        const QString contentType = reply->header(QNetworkRequest::ContentTypeHeader).toString();
        const QByteArray tail = reply->readAll();
        if (!tail.isEmpty())
            buffer->append(tail);
        QString message;
        if (error == QNetworkReply::OperationCanceledError)
            message = QCoreApplication::translate("Backend", "Request timed out. Try again.");
        else if (error != QNetworkReply::NoError && status == 0)
            message = reply->errorString();
        const QByteArray payload = *buffer;
        reply->deleteLater();
        if (done)
            done(status, contentType, payload, message);
    });
}
