#pragma once

#include <QByteArray>
#include <QString>

struct HermesResolvedUrls {
    QString webUrl;
    QString apiBase;
};

QString normalizeHermesUrl(const QString &raw);
QString hermesApiBaseFromWeb(const QString &raw);
QString hermesWebUrlWithPrompt(const QString &webUrl, const QString &prompt);
HermesResolvedUrls hermesResolvedUrls(const QString &hermesWebUrl, const QString &hermesBaseUrl);
bool isLocalOrLanUrl(const QString &raw);
bool isPublicHttpsUrl(const QString &raw);
QString hermesChatRoot(const QString &base);
QString parseHermesSseReply(const QByteArray &raw, QString *errorOut = nullptr);
QString parseOpenAiChatReply(const QByteArray &raw, QString *errorOut = nullptr);
