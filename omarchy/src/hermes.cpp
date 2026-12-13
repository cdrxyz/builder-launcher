#include "hermes.h"

#include <QHash>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QSet>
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

namespace {

QString titleCaseHermesProvider(const QString &raw) {
    const QString trimmed = raw.trimmed();
    if (trimmed.isEmpty())
        return QStringLiteral("Models");
    static const QHash<QString, QString> kKnown = {
        {QStringLiteral("openai"), QStringLiteral("OpenAI")},
        {QStringLiteral("anthropic"), QStringLiteral("Anthropic")},
        {QStringLiteral("xai"), QStringLiteral("xAI")},
        {QStringLiteral("google"), QStringLiteral("Google")},
        {QStringLiteral("gemini"), QStringLiteral("Google Gemini")},
        {QStringLiteral("openrouter"), QStringLiteral("OpenRouter")},
        {QStringLiteral("deepseek"), QStringLiteral("DeepSeek")},
        {QStringLiteral("groq"), QStringLiteral("Groq")},
        {QStringLiteral("mistral"), QStringLiteral("Mistral")},
        {QStringLiteral("nous"), QStringLiteral("Nous Portal")},
        {QStringLiteral("ollama"), QStringLiteral("Ollama")},
        {QStringLiteral("lmstudio"), QStringLiteral("LM Studio")},
        {QStringLiteral("together"), QStringLiteral("Together")},
        {QStringLiteral("fireworks"), QStringLiteral("Fireworks")},
        {QStringLiteral("perplexity"), QStringLiteral("Perplexity")},
        {QStringLiteral("cohere"), QStringLiteral("Cohere")},
        {QStringLiteral("bedrock"), QStringLiteral("AWS Bedrock")},
        {QStringLiteral("azure"), QStringLiteral("Azure OpenAI")},
        {QStringLiteral("vertex"), QStringLiteral("Google Vertex")},
        {QStringLiteral("github"), QStringLiteral("GitHub Models")},
        {QStringLiteral("huggingface"), QStringLiteral("Hugging Face")},
        {QStringLiteral("cerebras"), QStringLiteral("Cerebras")},
    };
    const auto it = kKnown.constFind(trimmed.toLower());
    if (it != kKnown.constEnd())
        return it.value();
    QStringList parts = trimmed.split(QRegularExpression(QStringLiteral("[-_\\s]+")), Qt::SkipEmptyParts);
    for (QString &p : parts) {
        if (!p.isEmpty())
            p[0] = p[0].toUpper();
    }
    return parts.join(QLatin1Char(' '));
}

QVariantMap normalizeHermesModelEntry(const QJsonValue &entry, const QString &providerId, const QString &providerName) {
    if (entry.isString()) {
        const QString rawId = entry.toString().trimmed();
        const auto parsed = parseHermesModelValue(rawId);
        if (parsed.model.isEmpty())
            return {};
        const QString pId = !providerId.isEmpty() ? providerId : parsed.providerId;
        const QString pName = !providerName.isEmpty() ? providerName : titleCaseHermesProvider(pId);
        return {
            {QStringLiteral("id"), rawId},
            {QStringLiteral("bareId"), parsed.model},
            {QStringLiteral("name"), parsed.model},
            {QStringLiteral("providerId"), pId},
            {QStringLiteral("providerName"), pName},
            {QStringLiteral("value"), formatHermesModelValue(parsed.model, pId)},
        };
    }
    if (!entry.isObject())
        return {};
    const auto obj = entry.toObject();
    const QString rawId = obj.value(QStringLiteral("id")).toString(obj.value(QStringLiteral("model")).toString()).trimmed();
    const auto parsed = parseHermesModelValue(rawId);
    if (parsed.model.isEmpty())
        return {};
    QString pId = obj.value(QStringLiteral("provider_id")).toString(obj.value(QStringLiteral("providerId")).toString()).trimmed();
    if (pId.isEmpty())
        pId = !providerId.isEmpty() ? providerId : parsed.providerId;
    QString pName = obj.value(QStringLiteral("provider_name")).toString(obj.value(QStringLiteral("providerName")).toString()).trimmed();
    if (pName.isEmpty())
        pName = !providerName.isEmpty() ? providerName : titleCaseHermesProvider(pId);
    QString name = obj.value(QStringLiteral("name")).toString(obj.value(QStringLiteral("label")).toString()).trimmed();
    if (name.isEmpty())
        name = parsed.model;
    return {
        {QStringLiteral("id"), rawId},
        {QStringLiteral("bareId"), parsed.model},
        {QStringLiteral("name"), name},
        {QStringLiteral("providerId"), pId},
        {QStringLiteral("providerName"), pName},
        {QStringLiteral("value"), formatHermesModelValue(parsed.model, pId)},
    };
}

QString summarizeHermesArgs(const QJsonObject &args) {
    if (args.isEmpty())
        return {};
    static const QStringList kPriority = {
        QStringLiteral("command"), QStringLiteral("cmd"), QStringLiteral("path"), QStringLiteral("file_path"),
        QStringLiteral("file"), QStringLiteral("query"), QStringLiteral("q"), QStringLiteral("url"),
        QStringLiteral("pattern"), QStringLiteral("prompt"), QStringLiteral("message"), QStringLiteral("text"),
        QStringLiteral("title"), QStringLiteral("name"),
    };
    for (const QString &key : kPriority) {
        const QString val = args.value(key).toString().simplified();
        if (!val.isEmpty())
            return val.left(120);
    }
    for (auto it = args.constBegin(); it != args.constEnd(); ++it) {
        if (it.value().isString()) {
            const QString val = it.value().toString().simplified();
            if (!val.isEmpty())
                return val.left(120);
        }
    }
    return {};
}

QVariantMap parseApprovalObject(const QJsonObject &obj) {
    QJsonObject candidate;
    if (obj.value(QStringLiteral("pending")).isObject()) {
        candidate = obj.value(QStringLiteral("pending")).toObject();
    } else if (!obj.contains(QStringLiteral("pending")) &&
               (obj.contains(QStringLiteral("approval_id")) || obj.contains(QStringLiteral("command")) ||
                obj.contains(QStringLiteral("description")))) {
        candidate = obj;
    }
    if (candidate.isEmpty())
        return {};
    const QString approvalId = candidate.value(QStringLiteral("approval_id"))
                                   .toString(candidate.value(QStringLiteral("approvalId"))
                                                 .toString(candidate.value(QStringLiteral("id")).toString()))
                                   .trimmed();
    const QString command = candidate.value(QStringLiteral("command")).toString().trimmed();
    const QString description = candidate.value(QStringLiteral("description")).toString().trimmed();
    if (approvalId.isEmpty() && command.isEmpty() && description.isEmpty())
        return {};
    return {
        {QStringLiteral("approvalId"), approvalId},
        {QStringLiteral("command"), command},
        {QStringLiteral("description"), description},
    };
}

QVariantMap parseClarifyObject(const QJsonObject &obj) {
    QJsonObject candidate;
    if (obj.value(QStringLiteral("pending")).isObject()) {
        candidate = obj.value(QStringLiteral("pending")).toObject();
    } else if (!obj.contains(QStringLiteral("pending")) &&
               (obj.contains(QStringLiteral("clarify_id")) || obj.contains(QStringLiteral("question")) ||
                obj.contains(QStringLiteral("choices_offered")))) {
        candidate = obj;
    }
    if (candidate.isEmpty())
        return {};
    const QString clarifyId = candidate.value(QStringLiteral("clarify_id"))
                                  .toString(candidate.value(QStringLiteral("clarifyId"))
                                                .toString(candidate.value(QStringLiteral("id")).toString()))
                                  .trimmed();
    QString question = candidate.value(QStringLiteral("question")).toString().trimmed();
    QStringList choices;
    const auto rawChoices = candidate.contains(QStringLiteral("choices_offered"))
                                ? candidate.value(QStringLiteral("choices_offered")).toArray()
                                : candidate.value(QStringLiteral("choices")).toArray();
    for (const auto &v : rawChoices) {
        const QString c = v.toString().trimmed();
        if (!c.isEmpty())
            choices.append(c);
    }
    if (clarifyId.isEmpty() && question.isEmpty() && choices.isEmpty())
        return {};
    if (question.isEmpty())
        question = QStringLiteral("Hermes needs more information before continuing.");
    return {
        {QStringLiteral("clarifyId"), clarifyId},
        {QStringLiteral("question"), question},
        {QStringLiteral("choices"), QVariant::fromValue(choices)},
    };
}

} // namespace

HermesModelSelection parseHermesModelValue(const QString &raw) {
    const QString trimmed = raw.trimmed();
    if (trimmed.isEmpty() || trimmed.compare(QLatin1String("default"), Qt::CaseInsensitive) == 0)
        return {};
    if (trimmed.startsWith(QLatin1Char('@'))) {
        const int sep = trimmed.indexOf(QLatin1Char(':'));
        if (sep > 1 && sep < trimmed.size() - 1) {
            const QString prov = trimmed.mid(1, sep - 1).trimmed();
            const QString model = trimmed.mid(sep + 1).trimmed();
            if (!prov.isEmpty() && !model.isEmpty())
                return {model, prov, QStringLiteral("@%1:%2").arg(prov, model)};
        }
    }
    return {trimmed, {}, trimmed};
}

QString formatHermesModelValue(const QString &modelId, const QString &providerId) {
    const auto parsed = parseHermesModelValue(modelId);
    if (parsed.model.isEmpty())
        return {};
    const QString prov = !providerId.trimmed().isEmpty() ? providerId.trimmed() : parsed.providerId;
    return prov.isEmpty() ? parsed.model : QStringLiteral("@%1:%2").arg(prov, parsed.model);
}

QVariantMap parseHermesModelsCatalog(const QByteArray &raw) {
    QVariantMap out;
    out.insert(QStringLiteral("defaultModel"), QString());
    out.insert(QStringLiteral("activeProvider"), QString());
    out.insert(QStringLiteral("groups"), QVariantList());

    const auto doc = QJsonDocument::fromJson(raw);
    if (!doc.isObject())
        return out;
    const auto obj = doc.object();
    const QString defaultModel = obj.value(QStringLiteral("default_model"))
                                     .toString(obj.value(QStringLiteral("defaultModel"))
                                                   .toString(obj.value(QStringLiteral("model")).toString()))
                                     .trimmed();
    const QString activeProvider = obj.value(QStringLiteral("active_provider"))
                                       .toString(obj.value(QStringLiteral("activeProvider"))
                                                     .toString(obj.value(QStringLiteral("provider")).toString()))
                                       .trimmed();
    out.insert(QStringLiteral("defaultModel"), defaultModel);
    out.insert(QStringLiteral("activeProvider"), activeProvider);

    QVariantList groups;
    auto pushGroup = [&groups](const QString &pId, const QString &name, const QJsonArray &entries,
                               const QSet<QString> &blocked = {}) {
        const QString cleanId = pId.trimmed();
        const QString cleanName = !name.trimmed().isEmpty() ? name.trimmed() : titleCaseHermesProvider(cleanId);
        QSet<QString> seen;
        QVariantList models;
        for (const auto &el : entries) {
            const QVariantMap item = normalizeHermesModelEntry(el, cleanId, cleanName);
            if (item.isEmpty())
                continue;
            const QString id = item.value(QStringLiteral("id")).toString();
            const QString bare = item.value(QStringLiteral("bareId")).toString();
            if (blocked.contains(id) || blocked.contains(bare))
                continue;
            const QString key = item.value(QStringLiteral("providerId")).toString() + QLatin1Char(':') + bare;
            if (seen.contains(key))
                continue;
            seen.insert(key);
            models.append(item);
        }
        if (!models.isEmpty()) {
            groups.append(QVariantMap{
                {QStringLiteral("providerId"), cleanId},
                {QStringLiteral("name"), cleanName},
                {QStringLiteral("models"), models},
            });
        }
    };

    const auto rawGroups = obj.value(QStringLiteral("groups")).toArray();
    const auto rawProviders = obj.value(QStringLiteral("providers")).toArray();
    if (!rawGroups.isEmpty()) {
        for (const auto &gVal : rawGroups) {
            if (!gVal.isObject())
                continue;
            const auto g = gVal.toObject();
            const QString pId = g.value(QStringLiteral("provider_id"))
                                    .toString(g.value(QStringLiteral("providerId"))
                                                  .toString(g.value(QStringLiteral("slug"))
                                                                .toString(g.value(QStringLiteral("id")).toString())))
                                    .trimmed();
            const QString name = g.value(QStringLiteral("name"))
                                     .toString(g.value(QStringLiteral("display_name"))
                                                   .toString(g.value(QStringLiteral("label")).toString()))
                                     .trimmed();
            QJsonArray combined = g.value(QStringLiteral("models")).toArray();
            for (const auto &extra : g.value(QStringLiteral("extra_models")).toArray())
                combined.append(extra);
            for (const auto &extra : g.value(QStringLiteral("extraModels")).toArray())
                combined.append(extra);
            QSet<QString> blocked;
            for (const auto &u : g.value(QStringLiteral("unavailable_models")).toArray())
                blocked.insert(u.toString().trimmed());
            pushGroup(pId, name, combined, blocked);
        }
    } else if (!rawProviders.isEmpty()) {
        for (const auto &pVal : rawProviders) {
            if (!pVal.isObject())
                continue;
            const auto p = pVal.toObject();
            if (p.contains(QStringLiteral("authenticated")) && !p.value(QStringLiteral("authenticated")).toBool(true))
                continue;
            if (p.contains(QStringLiteral("has_key")) && !p.value(QStringLiteral("has_key")).toBool(true))
                continue;
            const QString pId = p.value(QStringLiteral("slug"))
                                    .toString(p.value(QStringLiteral("id"))
                                                  .toString(p.value(QStringLiteral("provider_id")).toString()))
                                    .trimmed();
            const QString name = p.value(QStringLiteral("display_name"))
                                     .toString(p.value(QStringLiteral("name"))
                                                   .toString(p.value(QStringLiteral("label")).toString()))
                                     .trimmed();
            QSet<QString> blocked;
            for (const auto &u : p.value(QStringLiteral("unavailable_models")).toArray())
                blocked.insert(u.toString().trimmed());
            pushGroup(pId, name, p.value(QStringLiteral("models")).toArray(), blocked);
        }
    } else {
        const auto flat = obj.contains(QStringLiteral("data")) ? obj.value(QStringLiteral("data")).toArray()
                                                               : obj.value(QStringLiteral("models")).toArray();
        QStringList order;
        QHash<QString, QString> pIds;
        QHash<QString, QJsonArray> buckets;
        for (const auto &item : flat) {
            const QString rawId = item.isString()
                                      ? item.toString().trimmed()
                                      : item.toObject()
                                            .value(QStringLiteral("id"))
                                            .toString(item.toObject().value(QStringLiteral("model")).toString())
                                            .trimmed();
            const auto parsed = parseHermesModelValue(rawId);
            if (parsed.model.isEmpty())
                continue;
            QString pId = parsed.providerId;
            if (item.isObject()) {
                const auto o = item.toObject();
                const QString cand = o.value(QStringLiteral("provider_id"))
                                         .toString(o.value(QStringLiteral("providerId"))
                                                       .toString(o.value(QStringLiteral("owned_by")).toString()))
                                         .trimmed();
                if (!cand.isEmpty())
                    pId = cand;
            }
            if ((pId.isEmpty() || pId == QLatin1String("system") || pId == QLatin1String("organization-owner")) &&
                parsed.model.contains(QLatin1Char('/'))) {
                pId = parsed.model.section(QLatin1Char('/'), 0, 0).trimmed();
            }
            const QString key = pId.isEmpty() ? QStringLiteral("models") : pId.toLower();
            if (!buckets.contains(key)) {
                order.append(key);
                pIds.insert(key, pId);
            }
            buckets[key].append(item);
        }
        for (const QString &key : order) {
            pushGroup(pIds.value(key), titleCaseHermesProvider(pIds.value(key)), buckets.value(key));
        }
    }

    out.insert(QStringLiteral("groups"), groups);
    return out;
}

QVariantList filterHermesModelGroups(const QVariantList &groups, const QString &query) {
    const QStringList tokens = query.trimmed().toLower().split(QRegularExpression(QStringLiteral("\\s+")), Qt::SkipEmptyParts);
    if (tokens.isEmpty())
        return groups;
    QVariantList out;
    for (const auto &gVar : groups) {
        const auto g = gVar.toMap();
        const QString gText = (g.value(QStringLiteral("name")).toString() + QLatin1Char(' ') +
                               g.value(QStringLiteral("providerId")).toString())
                                  .toLower();
        QVariantList matched;
        for (const auto &mVar : g.value(QStringLiteral("models")).toList()) {
            const auto m = mVar.toMap();
            const QString hay = (gText + QLatin1Char(' ') + m.value(QStringLiteral("name")).toString() + QLatin1Char(' ') +
                                 m.value(QStringLiteral("bareId")).toString() + QLatin1Char(' ') +
                                 m.value(QStringLiteral("id")).toString())
                                    .toLower();
            bool allMatch = true;
            for (const QString &tok : tokens) {
                if (!hay.contains(tok)) {
                    allMatch = false;
                    break;
                }
            }
            if (allMatch)
                matched.append(m);
        }
        if (!matched.isEmpty()) {
            QVariantMap copy = g;
            copy.insert(QStringLiteral("models"), matched);
            out.append(copy);
        }
    }
    return out;
}

QString hermesModelDisplayLabel(const QString &rawValue, const QVariantList &groups, const QString &defaultModel) {
    const auto parsed = parseHermesModelValue(rawValue);
    if (parsed.model.isEmpty()) {
        const auto def = parseHermesModelValue(defaultModel);
        return def.model.isEmpty() ? QStringLiteral("default (server default)")
                                   : QStringLiteral("default (%1)").arg(def.model);
    }
    for (const auto &gVar : groups) {
        const auto g = gVar.toMap();
        const QString gProv = g.value(QStringLiteral("providerId")).toString();
        const QString gName = g.value(QStringLiteral("name")).toString();
        for (const auto &mVar : g.value(QStringLiteral("models")).toList()) {
            const auto m = mVar.toMap();
            const QString val = m.value(QStringLiteral("value")).toString();
            const QString id = m.value(QStringLiteral("id")).toString();
            const QString bare = m.value(QStringLiteral("bareId")).toString();
            const QString mProv = m.value(QStringLiteral("providerId")).toString();
            const bool exact = (val == parsed.raw || id == parsed.raw);
            const bool sameBare = (bare == parsed.model &&
                                   (parsed.providerId.isEmpty() || mProv == parsed.providerId || gProv == parsed.providerId));
            if (exact || sameBare) {
                const QString name = m.value(QStringLiteral("name")).toString();
                const QString provLabel = !gName.isEmpty() ? gName : parsed.providerId;
                return provLabel.isEmpty() ? name : QStringLiteral("%1 (%2)").arg(name, provLabel);
            }
        }
    }
    return parsed.providerId.isEmpty() ? parsed.model
                                       : QStringLiteral("%1 (%2)").arg(parsed.model, parsed.providerId);
}

QVariantMap parseHermesStreamEvent(const QString &eventName, const QString &rawData) {
    const QString type = eventName.trimmed().toLower().isEmpty() ? QStringLiteral("message") : eventName.trimmed().toLower();
    const auto doc = QJsonDocument::fromJson(rawData.toUtf8());
    const auto obj = doc.isObject() ? doc.object() : QJsonObject();

    if (type == QLatin1String("token") || type == QLatin1String("message") || type == QLatin1String("delta")) {
        const QString text = obj.value(QStringLiteral("text")).toString();
        if (!text.isEmpty())
            return {{QStringLiteral("type"), type == QLatin1String("delta") ? QStringLiteral("delta") : QStringLiteral("token")},
                    {QStringLiteral("text"), text}};
        return {{QStringLiteral("type"), QStringLiteral("ignore")}};
    }
    if (type == QLatin1String("session")) {
        return {{QStringLiteral("type"), QStringLiteral("session")},
                {QStringLiteral("sessionId"), obj.value(QStringLiteral("sessionId")).toString(obj.value(QStringLiteral("session_id")).toString())}};
    }
    if (type == QLatin1String("reasoning")) {
        const QString text = obj.value(QStringLiteral("text")).toString();
        return text.isEmpty() ? QVariantMap{{QStringLiteral("type"), QStringLiteral("ignore")}}
                              : QVariantMap{{QStringLiteral("type"), QStringLiteral("reasoning")}, {QStringLiteral("text"), text}};
    }
    if (type == QLatin1String("interim_assistant") || type == QLatin1String("interim")) {
        const QString text = obj.value(QStringLiteral("text")).toString();
        return text.isEmpty() ? QVariantMap{{QStringLiteral("type"), QStringLiteral("ignore")}}
                              : QVariantMap{{QStringLiteral("type"), QStringLiteral("interim")}, {QStringLiteral("text"), text}};
    }
    if (type == QLatin1String("tool") || type == QLatin1String("tool_complete")) {
        const QString name = obj.value(QStringLiteral("name")).toString(QStringLiteral("tool")).trimmed();
        const QString id = obj.value(QStringLiteral("tid"))
                               .toString(obj.value(QStringLiteral("tool_call_id"))
                                             .toString(obj.value(QStringLiteral("tool_use_id"))
                                                           .toString(obj.value(QStringLiteral("call_id"))
                                                                         .toString(obj.value(QStringLiteral("id")).toString()))))
                               .trimmed();
        QString summary = obj.value(QStringLiteral("summary")).toString().trimmed();
        if (summary.isEmpty())
            summary = summarizeHermesArgs(obj.value(QStringLiteral("args")).toObject());
        const QString preview = obj.value(QStringLiteral("preview")).toString().trimmed().left(300);
        const double duration = obj.value(QStringLiteral("duration")).toDouble(-1.0);
        const bool isError = obj.value(QStringLiteral("is_error")).toBool(obj.value(QStringLiteral("isError")).toBool(false));
        return {
            {QStringLiteral("type"), type},
            {QStringLiteral("id"), id},
            {QStringLiteral("name"), name},
            {QStringLiteral("summary"), summary},
            {QStringLiteral("preview"), preview},
            {QStringLiteral("duration"), duration},
            {QStringLiteral("isError"), isError},
        };
    }
    if (type == QLatin1String("approval")) {
        return {
            {QStringLiteral("type"), QStringLiteral("approval")},
            {QStringLiteral("sessionId"), obj.value(QStringLiteral("sessionId")).toString(obj.value(QStringLiteral("session_id")).toString())},
            {QStringLiteral("pending"), parseApprovalObject(obj)},
        };
    }
    if (type == QLatin1String("clarify")) {
        return {
            {QStringLiteral("type"), QStringLiteral("clarify")},
            {QStringLiteral("sessionId"), obj.value(QStringLiteral("sessionId")).toString(obj.value(QStringLiteral("session_id")).toString())},
            {QStringLiteral("pending"), parseClarifyObject(obj)},
        };
    }
    if (type == QLatin1String("error") || type == QLatin1String("apperror")) {
        const QString msg = obj.value(QStringLiteral("error"))
                                .toString(obj.value(QStringLiteral("message")).toString(rawData.trimmed()));
        return {{QStringLiteral("type"), QStringLiteral("error")},
                {QStringLiteral("message"), msg.isEmpty() ? QStringLiteral("Web UI stream error.") : msg}};
    }
    if (type == QLatin1String("done")) {
        return {{QStringLiteral("type"), QStringLiteral("done")},
                {QStringLiteral("text"), obj.value(QStringLiteral("text")).toString()}};
    }
    return {{QStringLiteral("type"), QStringLiteral("ignore")}};
}
