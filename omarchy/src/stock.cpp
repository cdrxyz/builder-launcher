#include "library.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QJsonArray>
#include <QLocale>
#include <QTimeZone>
#include <QtMath>
#include <algorithm>
#include <cmath>

namespace {

const double kYearSec = 365.25 * 86400.0;
const qint64 kWeekSec = 7 * 86400;
const qint64 kSkewSec = 21 * 86400;

bool readNum(const QJsonValue &value, double *out) {
    if (!value.isDouble())
        return false;
    *out = value.toDouble();
    return true;
}

qint64 readInt(const QJsonValue &value) {
    double number = 0;
    if (!readNum(value, &number))
        return -1;
    return qRound64(number);
}

QString dash() { return QStringLiteral("—"); }

QString amount(double value) {
    const double clean = std::abs(value) < 0.005 ? 0.0 : value;
    const QLocale locale(QLocale::English, QLocale::UnitedStates);
    const bool negative = clean < 0;
    QString raw = locale.toString(qAbs(clean), 'f', 2);
    const QString group = locale.groupSeparator();
    if (!group.isEmpty())
        raw.remove(group);
    const QString decimal = locale.decimalPoint();
    const int dot = raw.indexOf(decimal);
    const QString whole = dot < 0 ? raw : raw.left(dot);
    const QString frac = dot < 0 ? QString() : raw.mid(dot);
    QString grouped;
    for (int i = 0; i < whole.size(); ++i) {
        if (i > 0 && (whole.size() - i) % 3 == 0)
            grouped += group;
        grouped += whole.at(i);
    }
    return (negative ? locale.negativeSign() : QString()) + grouped + frac;
}

QString compact(double value, const QString &prefix, const QString &suffixUnit = {}) {
    const double clean = std::abs(value) < 0.005 ? 0.0 : value;
    const double abs = qAbs(clean);
    double scaled = clean;
    QString suffix;
    if (abs >= 1e12) {
        scaled = clean / 1e12;
        suffix = QStringLiteral("T");
    } else if (abs >= 1e9) {
        scaled = clean / 1e9;
        suffix = QStringLiteral("B");
    } else if (abs >= 1e6) {
        scaled = clean / 1e6;
        suffix = QStringLiteral("M");
    } else if (abs >= 1e3) {
        scaled = clean / 1e3;
        suffix = QStringLiteral("K");
    } else {
        return prefix + formatStockNumber(clean, true) + suffixUnit;
    }
    return prefix + QString::number(scaled, 'f', 1) + suffix + suffixUnit;
}

QString stockCurrencyPrefix(const QString &currency, QString *suffixOut) {
    const QString code = currency.trimmed();
    const QString upper = code.toUpper();
    if (suffixOut)
        suffixOut->clear();
    if (upper.isEmpty() || upper == QLatin1String("USD"))
        return QStringLiteral("$");
    if (upper == QLatin1String("EUR"))
        return QStringLiteral("€");
    if (upper == QLatin1String("GBP"))
        return QStringLiteral("£");
    if (upper == QLatin1String("JPY") || upper == QLatin1String("CNY"))
        return QStringLiteral("¥");
    if (upper == QLatin1String("INR"))
        return QStringLiteral("₹");
    if (upper == QLatin1String("KRW"))
        return QStringLiteral("₩");
    if (upper == QLatin1String("TRY"))
        return QStringLiteral("₺");
    if (upper == QLatin1String("BRL"))
        return QStringLiteral("R$");
    if (upper == QLatin1String("DKK") || upper == QLatin1String("SEK") || upper == QLatin1String("NOK") ||
        upper == QLatin1String("ISK")) {
        if (suffixOut)
            *suffixOut = QStringLiteral(" kr");
        return {};
    }
    if (suffixOut)
        *suffixOut = QLatin1Char(' ') + code;
    return {};
}

QString extendedSession(qint64 nowSec, bool hasPrePost, const QJsonObject &periods) {
    if (!hasPrePost || periods.isEmpty())
        return {};
    const auto pre = periods.value(QStringLiteral("pre")).toObject();
    const auto regular = periods.value(QStringLiteral("regular")).toObject();
    const auto post = periods.value(QStringLiteral("post")).toObject();
    const qint64 preStart = readInt(pre.value(QStringLiteral("start")));
    const qint64 preEnd = readInt(pre.value(QStringLiteral("end")));
    const qint64 regStart = readInt(regular.value(QStringLiteral("start")));
    const qint64 regEnd = readInt(regular.value(QStringLiteral("end")));
    const qint64 postStart = readInt(post.value(QStringLiteral("start")));
    const qint64 postEnd = readInt(post.value(QStringLiteral("end")));
    if (preStart >= 0 && preEnd >= 0 && nowSec >= preStart && nowSec <= preEnd)
        return QCoreApplication::translate("Backend", "Pre-Market");
    if (postStart >= 0 && postEnd >= 0 && nowSec >= postStart && nowSec <= postEnd)
        return QCoreApplication::translate("Backend", "After Hours");
    if (regStart >= 0 && regEnd >= 0 && nowSec >= regStart && nowSec <= regEnd)
        return {};
    if (regEnd >= 0 && nowSec > regEnd)
        return QCoreApplication::translate("Backend", "After Hours");
    if (preStart >= 0 && nowSec < preStart)
        return QCoreApplication::translate("Backend", "After Hours");
    return {};
}

double latestNumber(const QJsonObject &obj) {
    QString key;
    for (auto it = obj.constBegin(); it != obj.constEnd(); ++it) {
        if (it.key() != QLatin1String("meta") && it.key() != QLatin1String("timestamp")) {
            key = it.key();
            break;
        }
    }
    if (key.isEmpty())
        return qQNaN();
    const auto rows = obj.value(key).toArray();
    if (rows.isEmpty())
        return qQNaN();
    const auto last = rows.last().toObject();
    const auto reported = last.value(QStringLiteral("reportedValue")).toObject();
    double number = 0;
    if (readNum(reported.value(QStringLiteral("raw")), &number))
        return number;
    if (readNum(last.value(QStringLiteral("dataValue")), &number))
        return number;
    if (readNum(last.value(QStringLiteral("raw")), &number))
        return number;
    return qQNaN();
}

const StockPoint *closeBefore(const QVector<StockPoint> &points, qint64 target) {
    const StockPoint *hit = nullptr;
    for (const auto &point : points) {
        if (point.time <= target && (!hit || point.time > hit->time))
            hit = &point;
    }
    if (!hit || target - hit->time > kSkewSec)
        return nullptr;
    return hit;
}

QHash<qint64, double> weeklyReturns(QVector<StockPoint> points) {
    std::sort(points.begin(), points.end(), [](const StockPoint &a, const StockPoint &b) { return a.time < b.time; });
    QHash<qint64, double> out;
    for (int i = 1; i < points.size(); ++i) {
        const double prev = points.at(i - 1).close;
        if (prev > 0)
            out.insert(points.at(i).time / kWeekSec, points.at(i).close / prev - 1.0);
    }
    return out;
}

void take(bool *has, double *slot, const QJsonValue &value) {
    double number = 0;
    if (!readNum(value, &number))
        return;
    *has = true;
    *slot = number;
}

} // namespace

QString formatStockNumber(double value, bool ok) {
    if (!ok || !qIsFinite(value))
        return dash();
    return amount(value);
}

QString formatStockRatio(double value, bool ok) {
    if (!ok || !qIsFinite(value))
        return dash();
    const double clean = std::abs(value) < 0.005 ? 0.0 : value;
    return QString::number(clean, 'f', 2);
}

QString formatStockPrice(double price, const QString &currency) {
    const QString body = amount(price);
    if (currency.isEmpty() || currency.compare(QLatin1String("USD"), Qt::CaseInsensitive) == 0)
        return QStringLiteral("$") + body;
    return body + QLatin1Char(' ') + currency;
}

QString formatStockChange(double change) {
    const double clean = std::abs(change) < 0.005 ? 0.0 : change;
    const QString sign = clean >= 0 ? QStringLiteral("+") : QString();
    return sign + QString::number(clean, 'f', 2);
}

QString formatStockPercent(double percent) {
    const double clean = std::abs(percent) < 0.005 ? 0.0 : percent;
    const QString sign = clean >= 0 ? QStringLiteral("+") : QString();
    return sign + QString::number(clean, 'f', 2) + QLatin1Char('%');
}

QString formatStockVolume(qint64 volume, bool ok) {
    if (!ok)
        return dash();
    const double abs = qAbs(double(volume));
    if (abs >= 1e9)
        return QString::number(volume / 1e9, 'f', 1) + QLatin1Char('B');
    if (abs >= 1e6)
        return QString::number(volume / 1e6, 'f', 1) + QLatin1Char('M');
    if (abs >= 1e3)
        return QString::number(volume / 1e3, 'f', 1) + QLatin1Char('K');
    return QString::number(volume);
}

QString formatStockMarketCap(double value, bool ok, const QString &currency) {
    if (!ok || !qIsFinite(value))
        return dash();
    QString suffix;
    const QString prefix = stockCurrencyPrefix(currency, &suffix);
    return compact(value, prefix, suffix);
}

QString formatStockYield(double ratio, bool ok) {
    if (!ok || !qIsFinite(ratio))
        return dash();
    const double percent = qAbs(ratio) <= 1.0 ? ratio * 100.0 : ratio;
    const double clean = std::abs(percent) < 0.005 ? 0.0 : percent;
    return QString::number(clean, 'f', 2) + QLatin1Char('%');
}

QString formatStockChartTime(qint64 timeSec, const QString &range, const QTimeZone &zone, const QLocale &locale) {
    if (timeSec <= 0)
        return {};
    const QDateTime when = QDateTime::fromSecsSinceEpoch(timeSec, zone);
    QString pattern = QStringLiteral("MMM d, yyyy");
    if (range == QLatin1String("1D"))
        pattern = QStringLiteral("h:mm AP");
    else if (range == QLatin1String("1W"))
        pattern = QStringLiteral("ddd h:mm AP");
    else if (range == QLatin1String("1M") || range == QLatin1String("3M"))
        pattern = QStringLiteral("MMM d");
    return locale.toString(when, pattern);
}

QString formatStockExtended(const StockChart &chart) {
    if (chart.extendedLabel.isEmpty() || !chart.hasExtendedPrice)
        return {};
    const QString price = formatStockPrice(chart.extendedPrice, chart.currency);
    if (chart.hasExtendedChange && chart.hasExtendedPercent) {
        return chart.extendedLabel + QLatin1Char(' ') + price + QLatin1Char(' ') + formatStockChange(chart.extendedChange) +
               QStringLiteral(" (") + formatStockPercent(chart.extendedPercent) + QLatin1Char(')');
    }
    return chart.extendedLabel + QLatin1Char(' ') + price;
}

QStringList stockRangeLabels() {
    return {QStringLiteral("1D"), QStringLiteral("1W"), QStringLiteral("1M"),
            QStringLiteral("3M"), QStringLiteral("1Y"), QStringLiteral("5Y")};
}

bool stockRangeQuery(const QString &label, QString *range, QString *interval) {
    const QString key = label.trimmed().toUpper();
    QString yahoo = QStringLiteral("1d");
    QString step = QStringLiteral("5m");
    if (key == QLatin1String("1D")) {
        yahoo = QStringLiteral("1d");
        step = QStringLiteral("5m");
    } else if (key == QLatin1String("1W")) {
        yahoo = QStringLiteral("5d");
        step = QStringLiteral("15m");
    } else if (key == QLatin1String("1M")) {
        yahoo = QStringLiteral("1mo");
        step = QStringLiteral("1d");
    } else if (key == QLatin1String("3M")) {
        yahoo = QStringLiteral("3mo");
        step = QStringLiteral("1d");
    } else if (key == QLatin1String("1Y")) {
        yahoo = QStringLiteral("1y");
        step = QStringLiteral("1d");
    } else if (key == QLatin1String("5Y")) {
        yahoo = QStringLiteral("5y");
        step = QStringLiteral("1wk");
    } else {
        return false;
    }
    if (range)
        *range = yahoo;
    if (interval)
        *interval = step;
    return true;
}

int stockIndexAt(double x, double width, int count) {
    if (count <= 1 || width <= 0)
        return 0;
    const double t = qBound(0.0, x / width, 1.0);
    return qBound(0, qRound(t * (count - 1)), count - 1);
}

bool stockScrubBaseline(const QVector<StockPoint> &points, const QString &range, double previousClose, double *out) {
    if (range == QLatin1String("1D") && previousClose > 0) {
        *out = previousClose;
        return true;
    }
    if (!points.isEmpty() && points.first().close > 0) {
        *out = points.first().close;
        return true;
    }
    return false;
}

qint64 stockAvgVolume(const QVector<qint64> &volumes, bool *ok) {
    if (volumes.isEmpty()) {
        if (ok)
            *ok = false;
        return 0;
    }
    double sum = 0;
    for (qint64 volume : volumes)
        sum += double(volume);
    if (ok)
        *ok = true;
    return qint64(sum / double(volumes.size()));
}

StockCagr stockPerformance(const QVector<StockPoint> &points, double endPrice, qint64 nowSec) {
    StockCagr cagr;
    if (points.size() < 2 || !(endPrice > 0) || nowSec <= 0)
        return cagr;
    const auto at = [&](double years, bool *has, double *slot) {
        const qint64 target = nowSec - qint64(years * kYearSec);
        const StockPoint *start = closeBefore(points, target);
        if (!start)
            return;
        const double actual = double(nowSec - start->time) / kYearSec;
        if (actual < years * 0.85 || !(start->close > 0))
            return;
        const double rate = std::pow(endPrice / start->close, 1.0 / actual) - 1.0;
        if (!qIsFinite(rate))
            return;
        *has = true;
        *slot = rate * 100.0;
    };
    at(1, &cagr.has1, &cagr.y1);
    at(3, &cagr.has3, &cagr.y3);
    at(5, &cagr.has5, &cagr.y5);
    at(10, &cagr.has10, &cagr.y10);
    return cagr;
}

bool stockBeta(const QVector<StockPoint> &stock, const QVector<StockPoint> &market, qint64 nowSec, double *out) {
    if (stock.size() < 30 || market.size() < 30 || nowSec <= 0 || !out)
        return false;
    const qint64 cutoff = nowSec - qint64(5.0 * kYearSec);
    QVector<StockPoint> stockCut;
    QVector<StockPoint> marketCut;
    for (const auto &point : stock)
        if (point.time >= cutoff)
            stockCut.append(point);
    for (const auto &point : market)
        if (point.time >= cutoff)
            marketCut.append(point);
    const auto stockRet = weeklyReturns(stockCut);
    const auto marketRet = weeklyReturns(marketCut);
    QList<qint64> keys;
    for (auto it = stockRet.constBegin(); it != stockRet.constEnd(); ++it)
        if (marketRet.contains(it.key()))
            keys.append(it.key());
    std::sort(keys.begin(), keys.end());
    if (keys.size() < 26)
        return false;
    double xMean = 0;
    double yMean = 0;
    for (qint64 key : keys) {
        xMean += marketRet.value(key);
        yMean += stockRet.value(key);
    }
    xMean /= double(keys.size());
    yMean /= double(keys.size());
    double cov = 0;
    double varX = 0;
    for (qint64 key : keys) {
        const double dx = marketRet.value(key) - xMean;
        cov += dx * (stockRet.value(key) - yMean);
        varX += dx * dx;
    }
    if (varX == 0)
        return false;
    *out = cov / varX;
    return true;
}

StockChart stockChartFromYahoo(const QJsonObject &body, qint64 nowSec) {
    StockChart chart;
    const auto root = body.value(QStringLiteral("chart")).toObject();
    const auto error = root.value(QStringLiteral("error"));
    if (!error.isUndefined() && !error.isNull())
        return chart;
    const auto results = root.value(QStringLiteral("result")).toArray();
    if (results.isEmpty())
        return chart;
    const auto result = results.first().toObject();
    const auto meta = result.value(QStringLiteral("meta")).toObject();
    const QString symbol = meta.value(QStringLiteral("symbol")).toString().trimmed().toUpper();
    double price = 0;
    if (symbol.isEmpty() || !readNum(meta.value(QStringLiteral("regularMarketPrice")), &price))
        return chart;
    double previous = price;
    if (!readNum(meta.value(QStringLiteral("chartPreviousClose")), &previous))
        readNum(meta.value(QStringLiteral("previousClose")), &previous);
    chart.ok = true;
    chart.symbol = symbol;
    const QString shortName = meta.value(QStringLiteral("shortName")).toString();
    const QString longName = meta.value(QStringLiteral("longName")).toString();
    chart.name = !shortName.isEmpty() ? shortName : (!longName.isEmpty() ? longName : symbol);
    chart.currency = meta.value(QStringLiteral("currency")).toString();
    if (chart.currency.isEmpty())
        chart.currency = QStringLiteral("USD");
    chart.price = price;
    chart.previousClose = previous;
    chart.change = price - previous;
    chart.percent = previous == 0 ? 0 : chart.change / previous * 100.0;

    const auto quote = result.value(QStringLiteral("indicators")).toObject().value(QStringLiteral("quote")).toArray();
    const auto series = quote.isEmpty() ? QJsonObject() : quote.first().toObject();
    const auto timestamps = result.value(QStringLiteral("timestamp")).toArray();
    const auto closes = series.value(QStringLiteral("close")).toArray();
    const auto opens = series.value(QStringLiteral("open")).toArray();
    const auto highs = series.value(QStringLiteral("high")).toArray();
    const auto lows = series.value(QStringLiteral("low")).toArray();
    const auto volumes = series.value(QStringLiteral("volume")).toArray();
    for (int i = 0; i < timestamps.size(); ++i) {
        double close = 0;
        if (i >= closes.size() || !readNum(closes.at(i), &close))
            continue;
        const qint64 time = readInt(timestamps.at(i));
        if (time < 0)
            continue;
        chart.points.append(StockPoint{time, close});
    }
    bool sawHigh = false;
    double high = 0;
    bool sawLow = false;
    double low = 0;
    for (const auto &value : highs) {
        double number = 0;
        if (!readNum(value, &number))
            continue;
        if (!sawHigh || number > high)
            high = number;
        sawHigh = true;
    }
    for (const auto &value : lows) {
        double number = 0;
        if (!readNum(value, &number))
            continue;
        if (!sawLow || number < low)
            low = number;
        sawLow = true;
    }
    for (const auto &value : volumes) {
        double number = 0;
        if (!readNum(value, &number))
            continue;
        chart.volumes.append(qRound64(number));
    }
    take(&chart.hasOpen, &chart.open, meta.value(QStringLiteral("regularMarketOpen")));
    if (!chart.hasOpen) {
        for (const auto &value : opens) {
            take(&chart.hasOpen, &chart.open, value);
            if (chart.hasOpen)
                break;
        }
    }
    take(&chart.hasHigh, &chart.high, meta.value(QStringLiteral("regularMarketDayHigh")));
    if (!chart.hasHigh && sawHigh) {
        chart.hasHigh = true;
        chart.high = high;
    }
    take(&chart.hasLow, &chart.low, meta.value(QStringLiteral("regularMarketDayLow")));
    if (!chart.hasLow && sawLow) {
        chart.hasLow = true;
        chart.low = low;
    }
    double volume = 0;
    bool hasVolume = false;
    take(&hasVolume, &volume, meta.value(QStringLiteral("regularMarketVolume")));
    if (hasVolume) {
        chart.hasVolume = true;
        chart.volume = qRound64(volume);
    } else if (!chart.volumes.isEmpty()) {
        chart.hasVolume = true;
        chart.volume = chart.volumes.last();
    }
    take(&chart.hasWeek52High, &chart.week52High, meta.value(QStringLiteral("fiftyTwoWeekHigh")));
    take(&chart.hasWeek52Low, &chart.week52Low, meta.value(QStringLiteral("fiftyTwoWeekLow")));

    const QString label = extendedSession(nowSec, meta.value(QStringLiteral("hasPrePostMarketData")).toBool(false),
                                           meta.value(QStringLiteral("currentTradingPeriod")).toObject());
    double extendedPrice = 0;
    if (!label.isEmpty() && readNum(meta.value(QStringLiteral("fulldayPrice")), &extendedPrice)) {
        chart.extendedLabel = label;
        chart.hasExtendedPrice = true;
        chart.extendedPrice = extendedPrice;
        take(&chart.hasExtendedChange, &chart.extendedChange, meta.value(QStringLiteral("fulldayChange")));
        take(&chart.hasExtendedPercent, &chart.extendedPercent, meta.value(QStringLiteral("fulldayChangePercent")));
    }
    return chart;
}

StockFundamentals stockFundamentalsFromYahoo(const QJsonObject &body) {
    StockFundamentals funds;
    const auto result = body.value(QStringLiteral("timeseries")).toObject().value(QStringLiteral("result")).toArray();
    QHash<QString, double> values;
    for (const auto &value : result) {
        const auto obj = value.toObject();
        if (obj.isEmpty())
            continue;
        QString type;
        const auto types = obj.value(QStringLiteral("meta")).toObject().value(QStringLiteral("type")).toArray();
        if (!types.isEmpty())
            type = types.first().toString();
        if (type.isEmpty()) {
            for (auto it = obj.constBegin(); it != obj.constEnd(); ++it) {
                if (it.key() != QLatin1String("meta") && it.key() != QLatin1String("timestamp")) {
                    type = it.key();
                    break;
                }
            }
        }
        if (type.isEmpty())
            continue;
        const double number = latestNumber(obj);
        if (qIsFinite(number))
            values.insert(type, number);
    }
    if (values.contains(QStringLiteral("trailingPeRatio"))) {
        funds.hasPe = true;
        funds.pe = values.value(QStringLiteral("trailingPeRatio"));
    }
    if (values.contains(QStringLiteral("trailingMarketCap"))) {
        funds.hasMarketCap = true;
        funds.marketCap = values.value(QStringLiteral("trailingMarketCap"));
    }
    if (values.contains(QStringLiteral("trailingDividendYield"))) {
        funds.hasYield = true;
        funds.dividendYield = values.value(QStringLiteral("trailingDividendYield"));
    }
    if (values.contains(QStringLiteral("trailingDilutedEPS"))) {
        funds.hasEps = true;
        funds.eps = values.value(QStringLiteral("trailingDilutedEPS"));
    }
    return funds;
}

QVector<StockStatRow> stockQuoteStats(const StockChart &day, const StockFundamentals &funds, bool hasBeta, double beta,
                                      bool hasAvgVolume, qint64 avgVolume) {
    const auto row = [](const QString &leftLabel, const QString &leftValue, const QString &rightLabel, const QString &rightValue) {
        return StockStatRow{leftLabel, leftValue, rightLabel, rightValue};
    };
    return {row(QCoreApplication::translate("Backend", "Open"), formatStockNumber(day.open, day.hasOpen),
                QCoreApplication::translate("Backend", "High"), formatStockNumber(day.high, day.hasHigh)),
            row(QCoreApplication::translate("Backend", "Low"), formatStockNumber(day.low, day.hasLow),
                QCoreApplication::translate("Backend", "Vol"), formatStockVolume(day.volume, day.hasVolume)),
            row(QCoreApplication::translate("Backend", "P/E"), formatStockRatio(funds.pe, funds.hasPe),
                QCoreApplication::translate("Backend", "Mkt Cap"),
                formatStockMarketCap(funds.marketCap, funds.hasMarketCap, day.currency)),
            row(QCoreApplication::translate("Backend", "EPS"), formatStockRatio(funds.eps, funds.hasEps),
                QCoreApplication::translate("Backend", "Yield"), formatStockYield(funds.dividendYield, funds.hasYield)),
            row(QCoreApplication::translate("Backend", "Beta"), formatStockRatio(beta, hasBeta),
                QCoreApplication::translate("Backend", "Avg Vol"), formatStockVolume(avgVolume, hasAvgVolume)),
            row(QCoreApplication::translate("Backend", "52W H"), formatStockNumber(day.week52High, day.hasWeek52High),
                QCoreApplication::translate("Backend", "52W L"), formatStockNumber(day.week52Low, day.hasWeek52Low))};
}

QVector<StockStatRow> stockCagrStats(const StockCagr &cagr) {
    const auto pct = [](bool has, double value) { return has ? formatStockPercent(value) : QStringLiteral("—"); };
    return {StockStatRow{QStringLiteral("1Y"), pct(cagr.has1, cagr.y1), QStringLiteral("3Y"), pct(cagr.has3, cagr.y3)},
            StockStatRow{QStringLiteral("5Y"), pct(cagr.has5, cagr.y5), QStringLiteral("10Y"), pct(cagr.has10, cagr.y10)}};
}

bool stockLooksLikeSymbol(const QString &query) {
    const QString text = query.trimmed().toUpper();
    if (text.size() < 1 || text.size() > 8)
        return false;
    for (const QChar ch : text) {
        if (ch.isLetterOrNumber() || ch == QLatin1Char('.') || ch == QLatin1Char('-') || ch == QLatin1Char('^'))
            continue;
        return false;
    }
    return true;
}

QVector<StockHit> stockHitsFromYahoo(const QJsonObject &body, int limit) {
    QVector<StockHit> hits;
    if (limit < 1)
        return hits;
    QSet<QString> seen;
    for (const auto &value : body.value(QStringLiteral("quotes")).toArray()) {
        const auto obj = value.toObject();
        const QString symbol = obj.value(QStringLiteral("symbol")).toString().trimmed().toUpper();
        if (symbol.isEmpty() || seen.contains(symbol))
            continue;
        seen.insert(symbol);
        QString name = obj.value(QStringLiteral("shortname")).toString().trimmed();
        if (name.isEmpty())
            name = obj.value(QStringLiteral("longname")).toString().trimmed();
        if (name.isEmpty())
            name = obj.value(QStringLiteral("shortName")).toString().trimmed();
        if (name.isEmpty())
            name = symbol;
        QString exchange = obj.value(QStringLiteral("exchDisp")).toString().trimmed();
        if (exchange.isEmpty())
            exchange = obj.value(QStringLiteral("exchange")).toString().trimmed();
        hits.append(StockHit{symbol, name, exchange});
        if (hits.size() >= limit)
            break;
    }
    return hits;
}
