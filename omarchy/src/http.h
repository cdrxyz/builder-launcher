#pragma once

#include <QByteArray>
#include <QHash>
#include <QList>
#include <QNetworkAccessManager>
#include <QObject>
#include <QPair>
#include <QSet>
#include <QString>
#include <QUrl>
#include <functional>

class QNetworkReply;

class Http : public QObject {
    Q_OBJECT
public:
    using Done = std::function<void(int status, const QByteArray &body, const QString &error)>;
    using Chunk = std::function<void(const QByteArray &chunk)>;
    using StreamDone = std::function<void(int status, const QString &contentType, const QByteArray &body, const QString &error)>;
    using HeaderList = QList<QPair<QByteArray, QByteArray>>;
    using HopGuard = std::function<bool(const QUrl &)>;
    explicit Http(QObject *parent = nullptr);
    ~Http() override;
    quint64 request(const QString &method, const QUrl &url, const QByteArray &body, const QString &token, Done done,
                    int timeoutMs = 20000);
    quint64 request(const QString &method, const QUrl &url, const QByteArray &body, const QString &token,
                    const QByteArray &accept, int timeoutMs, Chunk onChunk, StreamDone done,
                    const QString &userAgent = {}, const HeaderList &extraHeaders = {}, bool bufferChunks = true,
                    const HopGuard &hopGuard = {});
    void cancel(quint64 requestId);

private:
    void dispatch(quint64 requestId, const QString &method, const QUrl &url, const QByteArray &body,
                  const QString &token, const QByteArray &accept, int timeoutMs, Chunk onChunk, StreamDone done,
                  const QString &userAgent, const HeaderList &extraHeaders, bool bufferChunks, int redirectsLeft,
                  const HopGuard &hopGuard);

    QNetworkAccessManager m_network;
    QSet<QNetworkReply *> m_replies;
    QHash<quint64, QNetworkReply *> m_byId;
    quint64 m_nextId = 1;
    bool m_destroying = false;
};
