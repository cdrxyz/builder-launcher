#pragma once

#include <QByteArray>
#include <QNetworkAccessManager>
#include <QObject>
#include <QString>
#include <functional>

class Http : public QObject {
    Q_OBJECT
public:
    using Done = std::function<void(int status, const QByteArray &body, const QString &error)>;
    using Chunk = std::function<void(const QByteArray &chunk)>;
    using StreamDone = std::function<void(int status, const QString &contentType, const QByteArray &body, const QString &error)>;
    explicit Http(QObject *parent = nullptr);
    void request(const QString &method, const QUrl &url, const QByteArray &body, const QString &token, Done done,
                 int timeoutMs = 20000);
    void request(const QString &method, const QUrl &url, const QByteArray &body, const QString &token,
                 const QByteArray &accept, int timeoutMs, Chunk onChunk, StreamDone done);

private:
    QNetworkAccessManager m_network;
};
