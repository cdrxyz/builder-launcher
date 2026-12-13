#pragma once

#include <QByteArray>
#include <QString>
#include <QVariantList>
#include <QVariantMap>

struct HermesResolvedUrls {
    QString webUrl;
    QString apiBase;
};

struct HermesModelSelection {
    QString model;
    QString providerId;
    QString raw;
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
HermesModelSelection parseHermesModelValue(const QString &raw);
QString formatHermesModelValue(const QString &modelId, const QString &providerId = {});
QVariantMap parseHermesModelsCatalog(const QByteArray &raw);
QVariantList filterHermesModelGroups(const QVariantList &groups, const QString &query);
QString hermesModelDisplayLabel(const QString &rawValue, const QVariantList &groups, const QString &defaultModel = {});
QVariantMap parseHermesStreamEvent(const QString &eventName, const QString &rawData);
