#pragma once

#include <QByteArray>
#include <QNetworkAccessManager>
#include <QObject>
#include <QSet>
#include <QString>
#include <functional>

class QNetworkReply;

class Http : public QObject {
    Q_OBJECT
public:
    using Done = std::function<void(int status, const QByteArray &body, const QString &error)>;
    using Chunk = std::function<void(const QByteArray &chunk)>;
    using StreamDone = std::function<void(int status, const QString &contentType, const QByteArray &body, const QString &error)>;
    explicit Http(QObject *parent = nullptr);
    ~Http() override;
    void request(const QString &method, const QUrl &url, const QByteArray &body, const QString &token, Done done,
                 int timeoutMs = 20000);
    void request(const QString &method, const QUrl &url, const QByteArray &body, const QString &token,
                 const QByteArray &accept, int timeoutMs, Chunk onChunk, StreamDone done,
                 const QString &userAgent = {});

private:
    QNetworkAccessManager m_network;
    QSet<QNetworkReply *> m_replies;
    bool m_destroying = false;
};
