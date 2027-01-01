#pragma once

#include <QHash>
#include <QJsonObject>
#include <QLocalServer>
#include <QLocale>
#include <QStringList>
#include <QAudioOutput>
#include <QMediaPlayer>
#include <QObject>
#include <QPointer>
#include <QProcess>
#include <QSet>
#include <QTimeZone>
#include <QTimer>
#include <QVariantList>
#include <QVideoSink>
#include <QVector>

#include "http.h"
#include "library.h"
#include "s3.h"
#include "video_captions.h"
#include "video_extractor.h"

class BuilderLauncherTests;

class Backend : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString page READ page NOTIFY changed)
    Q_PROPERTY(int homePane READ homePane NOTIFY changed)
    Q_PROPERTY(QString prompt READ prompt NOTIFY changed)
    Q_PROPERTY(QString draft READ draft WRITE setDraft NOTIFY changed)
    Q_PROPERTY(QString status READ status NOTIFY changed)
    Q_PROPERTY(QString title READ title NOTIFY changed)
    Q_PROPERTY(bool signedIn READ signedIn NOTIFY changed)
    Q_PROPERTY(QString email READ email NOTIFY changed)
    Q_PROPERTY(bool syncing READ syncing NOTIFY changed)
    Q_PROPERTY(QString syncLabel READ syncLabel NOTIFY changed)
    Q_PROPERTY(QString autoSyncMode READ autoSyncMode NOTIFY changed)
    Q_PROPERTY(QVariantList rows READ rows NOTIFY rowsChanged)
    Q_PROPERTY(int selected READ selected NOTIFY changed)
    Q_PROPERTY(QString detail READ detail NOTIFY changed)
    Q_PROPERTY(QString detailKey READ detailKey NOTIFY changed)
    Q_PROPERTY(double readingFraction READ readingFraction NOTIFY changed)
    Q_PROPERTY(bool detailEditor READ detailEditor NOTIFY changed)
    Q_PROPERTY(QString nowPlaying READ nowPlaying NOTIFY playbackChanged)
    Q_PROPERTY(bool playing READ playing NOTIFY playbackChanged)
    Q_PROPERTY(QString positionLabel READ positionLabel NOTIFY playbackPositionChanged)
    Q_PROPERTY(double playbackPosition READ playbackPosition NOTIFY playbackPositionChanged)
    Q_PROPERTY(bool playbackSeekable READ playbackSeekable NOTIFY playbackChanged)
    Q_PROPERTY(double playbackRate READ playbackRate NOTIFY playbackChanged)
    Q_PROPERTY(bool videoVisible READ videoVisible NOTIFY playbackChanged)
    Q_PROPERTY(QVariantList videoQualities READ videoQualities NOTIFY playbackChanged)
    Q_PROPERTY(QString videoQuality READ videoQuality NOTIFY playbackChanged)
    Q_PROPERTY(bool videoAudioOnly READ videoAudioOnly NOTIFY playbackChanged)
    Q_PROPERTY(bool videoPoppedOut READ videoPoppedOut NOTIFY playbackChanged)
    Q_PROPERTY(bool videoFloatingActive READ videoFloatingActive NOTIFY playbackChanged)
    Q_PROPERTY(QVariantList videoChapters READ videoChapters NOTIFY playbackChanged)
    Q_PROPERTY(bool captionsEnabled READ captionsEnabled NOTIFY playbackChanged)
    Q_PROPERTY(QString activeCaptionText READ activeCaptionText NOTIFY playbackPositionChanged)
    Q_PROPERTY(QVariantList videoCaptionTracks READ videoCaptionTracks NOTIFY playbackChanged)
    Q_PROPERTY(QString videoCaptionLang READ videoCaptionLang NOTIFY playbackChanged)
    Q_PROPERTY(bool sponsorBlockEnabled READ sponsorBlockEnabled NOTIFY changed)
    Q_PROPERTY(QVariantList videoChannels READ videoChannels NOTIFY rowsChanged)
    Q_PROPERTY(bool videoChannelSubscribed READ videoChannelSubscribed NOTIFY playbackChanged)
    Q_PROPERTY(QString videoChannelId READ videoChannelId NOTIFY playbackChanged)
    Q_PROPERTY(QVariantList channelFeedVideos READ channelFeedVideos NOTIFY rowsChanged)
    Q_PROPERTY(bool videoDownloaded READ videoDownloaded NOTIFY playbackChanged)
    Q_PROPERTY(bool videoDownloading READ videoDownloading NOTIFY playbackChanged)
    Q_PROPERTY(QString aiProvider READ aiProvider NOTIFY changed)
    Q_PROPERTY(QString aiModel READ aiModel NOTIFY changed)
    Q_PROPERTY(QString aiBaseUrl READ aiBaseUrl NOTIFY changed)
    Q_PROPERTY(QString aiAccessStatus READ aiAccessStatus NOTIFY changed)
    Q_PROPERTY(QVariantList chatThreads READ chatThreads NOTIFY rowsChanged)
    Q_PROPERTY(QString activeChatId READ activeChatId NOTIFY changed)
    Q_PROPERTY(QString hermesWebUrl READ hermesWebUrl NOTIFY changed)
    Q_PROPERTY(QString hermesBaseUrl READ hermesBaseUrl NOTIFY changed)
    Q_PROPERTY(QString hermesProbeStatus READ hermesProbeStatus NOTIFY changed)
    Q_PROPERTY(bool hermesProbing READ hermesProbing NOTIFY changed)
    Q_PROPERTY(QVariantList hermesModelGroups READ hermesModelGroups NOTIFY changed)
    Q_PROPERTY(QString hermesDefaultModel READ hermesDefaultModel NOTIFY changed)
    Q_PROPERTY(QString hermesModelLabel READ hermesModelLabel NOTIFY changed)
    Q_PROPERTY(bool hermesModelsLoading READ hermesModelsLoading NOTIFY changed)
    Q_PROPERTY(QString hermesModelsStatus READ hermesModelsStatus NOTIFY changed)
    Q_PROPERTY(QVariantList hermesActivity READ hermesActivity NOTIFY changed)
    Q_PROPERTY(QString hermesStreamDraft READ hermesStreamDraft NOTIFY changed)
    Q_PROPERTY(QVariantMap hermesPendingApproval READ hermesPendingApproval NOTIFY changed)
    Q_PROPERTY(QVariantMap hermesPendingClarify READ hermesPendingClarify NOTIFY changed)
    Q_PROPERTY(bool hermesActionBusy READ hermesActionBusy NOTIFY changed)
    Q_PROPERTY(QString articleAudioStatus READ articleAudioStatus NOTIFY playbackChanged)
    Q_PROPERTY(QString articleAudioError READ articleAudioError NOTIFY playbackChanged)
    Q_PROPERTY(QString articleVoice READ articleVoice NOTIFY changed)
    Q_PROPERTY(QStringList articleVoices READ articleVoices CONSTANT)
    Q_PROPERTY(double articleSpeed READ articleSpeed NOTIFY changed)
    Q_PROPERTY(double podcastPlaybackSpeed READ podcastPlaybackSpeed NOTIFY changed)
    Q_PROPERTY(bool podcastSkipSilence READ podcastSkipSilence NOTIFY changed)
    Q_PROPERTY(QString stockInsert READ stockInsert NOTIFY changed)
    Q_PROPERTY(QString clockSound READ clockSound NOTIFY changed)
    Q_PROPERTY(int clockVolume READ clockVolume NOTIFY changed)
    Q_PROPERTY(bool desktopAlarms READ desktopAlarms NOTIFY changed)
    Q_PROPERTY(QString desktopClockSound READ desktopClockSound NOTIFY changed)
    Q_PROPERTY(int desktopClockVolume READ desktopClockVolume NOTIFY changed)
    Q_PROPERTY(bool habitReminders READ habitReminders NOTIFY changed)
    Q_PROPERTY(QString habitSound READ habitSound NOTIFY changed)
    Q_PROPERTY(QVariantList weatherPlaceHits READ weatherPlaceHits NOTIFY changed)
    Q_PROPERTY(bool articlePlaying READ articlePlaying NOTIFY playbackChanged)
    Q_PROPERTY(bool notePreview READ notePreview NOTIFY changed)
    Q_PROPERTY(bool linkPreviewOpen READ linkPreviewOpen NOTIFY changed)
    Q_PROPERTY(QString linkPreviewUrl READ linkPreviewUrl NOTIFY changed)
    Q_PROPERTY(QString linkPreviewTitle READ linkPreviewTitle NOTIFY changed)
    Q_PROPERTY(QString linkPreviewPublication READ linkPreviewPublication NOTIFY changed)
    Q_PROPERTY(QString linkPreviewError READ linkPreviewError NOTIFY changed)
    Q_PROPERTY(bool linkPreviewLoading READ linkPreviewLoading NOTIFY changed)
    Q_PROPERTY(bool linkPreviewSaved READ linkPreviewSaved NOTIFY changed)
    Q_PROPERTY(QString s3Endpoint READ s3Endpoint NOTIFY changed)
    Q_PROPERTY(QString s3Bucket READ s3Bucket NOTIFY changed)
    Q_PROPERTY(QString s3AccessKey READ s3AccessKey NOTIFY changed)
    Q_PROPERTY(QString s3SecretKey READ s3SecretKey NOTIFY changed)
    Q_PROPERTY(QString s3EncryptionKey READ s3EncryptionKey NOTIFY changed)
    Q_PROPERTY(QString showEpisodeOrder READ showEpisodeOrder NOTIFY changed)
    Q_PROPERTY(QVariantList menu READ menu NOTIFY rowsChanged)
    Q_PROPERTY(bool menuOpen READ menuOpen NOTIFY rowsChanged)
    Q_PROPERTY(QString alert READ alert NOTIFY alertChanged)
    Q_PROPERTY(QString alertTime READ alertTime NOTIFY alertChanged)
    Q_PROPERTY(bool includeAi READ includeAi NOTIFY changed)
    Q_PROPERTY(QString weatherPlace READ weatherPlace NOTIFY changed)
    Q_PROPERTY(QString weatherUnits READ weatherUnits NOTIFY changed)
    Q_PROPERTY(QString uiTheme READ uiTheme NOTIFY themeChanged)
    Q_PROPERTY(QString uiTone READ uiTone NOTIFY themeChanged)
    Q_PROPERTY(QString accentHex READ accentHex NOTIFY themeChanged)
    Q_PROPERTY(QString clockFace READ clockFace NOTIFY changed)
    Q_PROPERTY(int homeTodoCount READ homeTodoCount NOTIFY changed)
    Q_PROPERTY(QString videoResolverUrl READ videoResolverUrl NOTIFY changed)
    Q_PROPERTY(int openTaskCount READ openTaskCount NOTIFY rowsChanged)
    Q_PROPERTY(QString homeWeather READ homeWeather NOTIFY rowsChanged)
    Q_PROPERTY(QString peekDate READ peekDate NOTIFY changed)
    Q_PROPERTY(QString peekTime READ peekTime NOTIFY changed)
    Q_PROPERTY(QVariantList dayDots READ dayDots NOTIFY changed)
    Q_PROPERTY(QVariantList habitGraph READ habitGraph NOTIFY rowsChanged)
    Q_PROPERTY(QString commandHint READ commandHint NOTIFY changed)
    Q_PROPERTY(bool dirty READ dirty NOTIFY changed)
    Q_PROPERTY(bool updating READ updating NOTIFY changed)
    Q_PROPERTY(bool restartPending READ restartPending NOTIFY changed)
    Q_PROPERTY(bool asking READ asking NOTIFY changed)
    Q_PROPERTY(bool canBack READ canBack NOTIFY historyChanged)
    Q_PROPERTY(bool canForward READ canForward NOTIFY historyChanged)
    Q_PROPERTY(int taskSettleTick READ taskSettleTick NOTIFY taskSettleChanged)
    Q_PROPERTY(int taskLeaveMs READ taskLeaveMs CONSTANT)
    Q_PROPERTY(QString stockSymbol READ stockSymbol NOTIFY stockChanged)
    Q_PROPERTY(QString stockName READ stockName NOTIFY stockChanged)
    Q_PROPERTY(QString stockPrice READ stockPrice NOTIFY stockScrubChanged)
    Q_PROPERTY(QString stockChange READ stockChange NOTIFY stockScrubChanged)
    Q_PROPERTY(QString stockTone READ stockTone NOTIFY stockScrubChanged)
    Q_PROPERTY(QString stockChartTone READ stockChartTone NOTIFY stockChanged)
    Q_PROPERTY(QString stockDate READ stockDate NOTIFY stockScrubChanged)
    Q_PROPERTY(QString stockExtended READ stockExtended NOTIFY stockScrubChanged)
    Q_PROPERTY(QString stockExtendedTone READ stockExtendedTone NOTIFY stockChanged)
    Q_PROPERTY(QVariantList stockCloses READ stockCloses NOTIFY stockChanged)
    Q_PROPERTY(int stockScrub READ stockScrub NOTIFY stockScrubChanged)
    Q_PROPERTY(QString stockRange READ stockRange NOTIFY stockChanged)
    Q_PROPERTY(QStringList stockRanges READ stockRanges CONSTANT)
    Q_PROPERTY(QVariantList stockStats READ stockStats NOTIFY stockChanged)
    Q_PROPERTY(QVariantList stockCagr READ stockCagr NOTIFY stockChanged)
    Q_PROPERTY(QString stockChartNote READ stockChartNote NOTIFY stockChanged)
    Q_PROPERTY(int reorderCount READ reorderCount NOTIFY rowsChanged)

public:
    explicit Backend(QObject *parent = nullptr);
    ~Backend() override;

    QString page() const { return m_page; }
    QString prompt() const { return m_prompt; }
    QString draft() const { return m_draft; }
    QString status() const { return m_status; }
    QString title() const;
    bool signedIn() const { return !m_token.isEmpty() && m_token != QLatin1String("demo"); }
    QString email() const { return m_email; }
    bool syncing() const { return m_syncing || m_s3Syncing; }
    QString syncLabel() const;
    QString autoSyncMode() const { return m_autoSyncMode; }
    QVariantList rows() const { return m_rows; }
    int selected() const { return m_selected; }
    QString detail() const { return m_detail; }
    QString detailKey() const { return m_page + QLatin1Char(':') + m_detailId; }
    double readingFraction() const;
    bool detailEditor() const { return m_page == QLatin1String("note"); }
    QString nowPlaying() const { return m_nowPlaying; }
    bool playing() const { return m_player.playbackState() == QMediaPlayer::PlayingState; }
    QString positionLabel() const;
    double playbackPosition() const;
    bool playbackSeekable() const { return m_player.duration() > 0; }
    double playbackRate() const { return m_playbackRate; }
    bool videoVisible() const {
        return m_page == QLatin1String("video") && m_videoHasPicture && !m_videoAudioOnly && !m_videoPoppedOut;
    }
    QVariantList videoQualities() const;
    QString videoQuality() const { return m_videoQuality; }
    bool videoAudioOnly() const { return m_videoAudioOnly; }
    bool videoPoppedOut() const { return m_videoPoppedOut; }
    bool videoFloatingActive() const {
        return !m_videoId.isEmpty() && m_videoHasPicture && !m_videoAudioOnly && m_page != QLatin1String("video") &&
               !m_videoPoppedOut;
    }
    QVariantList videoChapters() const;
    bool captionsEnabled() const;
    QString activeCaptionText() const { return m_activeCaptionText; }
    QVariantList videoCaptionTracks() const;
    QString videoCaptionLang() const { return m_videoCaptionLang; }
    bool sponsorBlockEnabled() const;
    QVariantList videoChannels() const;
    bool videoChannelSubscribed() const { return m_videoChannelSubscribed; }
    QString videoChannelId() const { return m_resolvedVideo.channelId; }
    QVariantList channelFeedVideos() const { return m_channelFeedVideos; }
    bool videoDownloaded() const { return m_videoDownloaded; }
    bool videoDownloading() const { return m_videoDownloading; }
    QString aiProvider() const;
    QString aiModel() const;
    QString aiBaseUrl() const;
    QString aiAccessStatus() const;
    QVariantList chatThreads() const;
    QString activeChatId() const { return m_page == QLatin1String("chat") ? m_detailId : QString(); }
    QString hermesWebUrl() const;
    QString hermesBaseUrl() const;
    QString hermesProbeStatus() const { return m_hermesProbeStatus; }
    bool hermesProbing() const { return m_hermesProbing; }
    QVariantList hermesModelGroups() const { return m_hermesModelGroups; }
    QString hermesDefaultModel() const { return m_hermesDefaultModel; }
    QString hermesModelLabel() const;
    bool hermesModelsLoading() const { return m_hermesModelsLoading; }
    QString hermesModelsStatus() const { return m_hermesModelsStatus; }
    QVariantList hermesActivity() const { return m_hermesActivity; }
    QString hermesStreamDraft() const { return m_hermesStreamDraft; }
    QVariantMap hermesPendingApproval() const { return m_hermesPendingApproval; }
    QVariantMap hermesPendingClarify() const { return m_hermesPendingClarify; }
    bool hermesActionBusy() const { return m_hermesActionBusy; }
    QString articleAudioStatus() const { return m_articleAudioStatus; }
    QString articleAudioError() const { return m_articleAudioError; }
    QString articleVoice() const;
    QStringList articleVoices() const { return articleVoiceIds(); }
    double articleSpeed() const;
    double podcastPlaybackSpeed() const;
    bool podcastSkipSilence() const;
    QString stockInsert() const;
    QString clockSound() const;
    int clockVolume() const;
    bool desktopAlarms() const { return m_desktopAlarms; }
    QString desktopClockSound() const { return m_desktopClockSound; }
    int desktopClockVolume() const { return m_desktopClockVolume; }
    QString effectiveClockSound() const;
    int effectiveClockVolume() const;
    bool habitReminders() const;
    QString habitSound() const;
    QVariantList weatherPlaceHits() const { return m_weatherPlaceHits; }
    bool articlePlaying() const {
        return !m_articleAudioId.isEmpty() && m_articleAudioId == m_detailId && playing();
    }
    bool notePreview() const { return m_notePreview; }
    bool linkPreviewOpen() const { return m_linkPreviewOpen; }
    QString linkPreviewUrl() const { return m_linkPreviewUrl; }
    QString linkPreviewTitle() const { return m_linkPreviewTitle; }
    QString linkPreviewPublication() const { return m_linkPreviewPublication; }
    QString linkPreviewError() const { return m_linkPreviewError; }
    bool linkPreviewLoading() const { return m_linkPreviewLoading; }
    bool linkPreviewSaved() const;
    Q_INVOKABLE QString articleHtml(const QString &accentColor) const;
    Q_INVOKABLE QString linkPreviewHtml(const QString &accentColor) const;
    Q_INVOKABLE void openArticleLinkPreview(const QString &url);
    Q_INVOKABLE void closeArticleLinkPreview();
    Q_INVOKABLE void savePreviewedArticle();
    Q_INVOKABLE void copyPreviewUrl();
    QString s3Endpoint() const { return m_s3.endpoint; }
    QString s3Bucket() const { return m_s3.bucket; }
    QString s3AccessKey() const { return m_s3.accessKey; }
    QString s3SecretKey() const { return m_s3.secretKey; }
    QString s3EncryptionKey() const { return m_s3.encryptionKey; }
    QString showEpisodeOrder() const;
    QVariantList menu() const { return m_menu; }
    bool menuOpen() const { return m_prompt == QLatin1String("/"); }
    QString alert() const { return m_alert; }
    QString alertTime() const { return m_alertTime; }
    bool includeAi() const { return m_includeAi; }
    QString weatherPlace() const;
    QString weatherUnits() const;
    QString uiTheme() const;
    QString uiTone() const;
    QString accentHex() const;
    QString clockFace() const;
    int homeTodoCount() const;
    QString videoResolverUrl() const;
    int openTaskCount() const;
    QString homeWeather() const;
    QString peekDate() const;
    QString peekTime() const;
    QVariantList dayDots() const;
    QVariantList habitGraph() const { return m_habitGraph; }
    QString commandHint() const;
    bool dirty() const { return m_dirty; }
    bool updating() const { return m_updateProc != nullptr; }
    bool restartPending() const;
    bool asking() const { return m_asking; }
    bool canBack() const { return m_historyIndex > 0; }
    bool canForward() const { return m_historyIndex + 1 < m_history.size(); }
    int taskSettleTick() const { return m_taskSettleTick; }
    int taskLeaveMs() const { return kTaskCompleteLeaveMs; }
    Q_INVOKABLE QString taskPhase(const QString &id) const;

    void setDraft(const QString &draft);
    Q_INVOKABLE void loadDemo();
    void start();
    void refreshLocale();

    Q_INVOKABLE void submit();
    Q_INVOKABLE void setPrompt(const QString &glyph);
    Q_INVOKABLE void go(const QString &page);
    Q_INVOKABLE void back();
    Q_INVOKABLE void forward();
    Q_INVOKABLE void nudgeHomePane(int dx);
    int homePane() const { return m_homePane; }
    Q_INVOKABLE void moveSelection(int delta);
    QString stockSymbol() const { return m_viewSymbol; }
    QString stockName() const { return m_viewName; }
    QString stockPrice() const { return m_viewPrice; }
    QString stockChange() const { return m_viewChange; }
    QString stockTone() const { return m_viewTone; }
    QString stockChartTone() const { return m_viewChartTone; }
    QString stockDate() const { return m_viewDate; }
    QString stockExtended() const { return m_viewExtended; }
    QString stockExtendedTone() const { return m_viewExtendedTone; }
    QVariantList stockCloses() const { return m_viewCloses; }
    int stockScrub() const { return m_stockScrub; }
    QString stockRange() const { return m_stockRange; }
    QStringList stockRanges() const;
    QVariantList stockStats() const { return m_viewStats; }
    QVariantList stockCagr() const { return m_viewCagr; }
    QString stockChartNote() const { return m_viewNote; }
    Q_INVOKABLE void setStockRange(const QString &label);
    Q_INVOKABLE void setStockScrub(double x, double width);
    Q_INVOKABLE void stepStockScrub(int delta);
    Q_INVOKABLE void clearStockScrub();
    Q_INVOKABLE void moveRow(int from, int to);
    int reorderCount() const;
    Q_INVOKABLE void activateSelection();
    Q_INVOKABLE void deleteSelection();
    Q_INVOKABLE void deleteOpenNote();
    Q_INVOKABLE void printOpenNote();
    Q_INVOKABLE void toggleSelection();
    Q_INVOKABLE void editSelection();
    Q_INVOKABLE void renameTask(const QString &id, const QString &text);
    Q_INVOKABLE void undo();
    Q_INVOKABLE void redo();
    // QML does not apply a C++ default, so the buttons call these with no flag.
    Q_INVOKABLE void pull();
    Q_INVOKABLE void push();
    Q_INVOKABLE void forceUpdate();
    Q_INVOKABLE void restartDesk();
    Q_INVOKABLE void signIn(const QString &email, const QString &password);
    Q_INVOKABLE void signUp(const QString &email, const QString &password, const QString &code);
    Q_INVOKABLE void joinWaitlist(const QString &email);
    Q_INVOKABLE void signOut();
    Q_INVOKABLE bool openExternalUrl(const QString &url);
    Q_INVOKABLE void setIncludeAi(bool on);
    Q_INVOKABLE void setAutoSyncMode(const QString &mode);
    Q_INVOKABLE void saveApiKey(const QString &key);
    Q_INVOKABLE void clearApiKey();
    Q_INVOKABLE void playPause();
    Q_INVOKABLE void seekPlayback(double fraction);
    Q_INVOKABLE void skipPlayback(int deltaMs);
    Q_INVOKABLE void setPlaybackRate(double rate);
    Q_INVOKABLE void seekToMs(qint64 ms);
    Q_INVOKABLE void selectVideoQuality(const QString &label);
    Q_INVOKABLE void toggleVideoAudioOnly();
    Q_INVOKABLE void popOutVideo();
    Q_INVOKABLE void dockVideo();
    Q_INVOKABLE void closeFloatingVideo();
    Q_INVOKABLE void toggleCaptions();
    Q_INVOKABLE void setCaptionsEnabled(bool on);
    Q_INVOKABLE void selectCaptionTrack(const QString &lang);
    Q_INVOKABLE void setSponsorBlockEnabled(bool on);
    Q_INVOKABLE void subscribeCurrentChannel();
    Q_INVOKABLE void unsubscribeChannel(const QString &channelId);
    Q_INVOKABLE void refreshChannelFeed();
    Q_INVOKABLE void subscribeChannelUrl(const QString &raw);
    Q_INVOKABLE void downloadCurrentVideo();
    Q_INVOKABLE void cancelVideoDownload();
    Q_INVOKABLE void deleteDownloadedVideo(const QString &videoId);
    Q_INVOKABLE void setAiProvider(const QString &provider);
    Q_INVOKABLE void setAiModel(const QString &model);
    Q_INVOKABLE void setAiBaseUrl(const QString &url);
    Q_INVOKABLE void newChat();
    Q_INVOKABLE void selectChat(const QString &id);
    Q_INVOKABLE void deleteChat(const QString &id);
    Q_INVOKABLE void copyText(const QString &text);
    Q_INVOKABLE void setHermesUrls(const QString &webUrl, const QString &apiBase);
    Q_INVOKABLE void probeHermesAccess();
    Q_INVOKABLE void fetchHermesModels();
    Q_INVOKABLE QVariantList filteredHermesModels(const QString &query) const;
    Q_INVOKABLE void respondHermesApproval(const QString &choice);
    Q_INVOKABLE void respondHermesClarify(const QString &answer);
    Q_INVOKABLE void openInHermes(const QString &prompt = {});
    Q_INVOKABLE void playArticleAudio();
    Q_INVOKABLE void prepareArticleAudio();
    Q_INVOKABLE void retryArticleAudio();
    Q_INVOKABLE void setArticleVoice(const QString &voice);
    Q_INVOKABLE void setArticleSpeed(double speed);
    Q_INVOKABLE void setPodcastPlaybackSpeed(double speed);
    Q_INVOKABLE void setPodcastSkipSilence(bool on);
    Q_INVOKABLE void importPodcastOpml();
    Q_INVOKABLE bool importPodcastOpmlFromPath(const QString &path);
    Q_INVOKABLE int importPodcastOpmlText(const QString &xml);
    Q_INVOKABLE void exportPodcastOpml();
    Q_INVOKABLE bool exportPodcastOpmlToPath(const QString &path);
    Q_INVOKABLE QString exportPodcastOpmlText() const;
    Q_INVOKABLE void setStockInsert(const QString &position);
    Q_INVOKABLE QString watchlistCsv() const;
    Q_INVOKABLE void copyWatchlistCsv();
    Q_INVOKABLE void importWatchlistCsv();
    Q_INVOKABLE bool importWatchlistCsvFromPath(const QString &path);
    Q_INVOKABLE int importWatchlistCsvText(const QString &csv);
    Q_INVOKABLE void pasteWatchlistCsv();
    Q_INVOKABLE void setClockSound(const QString &sound);
    Q_INVOKABLE void setClockVolume(int percent);
    Q_INVOKABLE void setDesktopAlarms(bool on);
    Q_INVOKABLE void setDesktopClockSound(const QString &sound);
    Q_INVOKABLE void setDesktopClockVolume(int percent);
    Q_INVOKABLE void testAlarmSound();
    Q_INVOKABLE void setHabitReminders(bool on);
    Q_INVOKABLE void setHabitSound(const QString &sound);
    Q_INVOKABLE void toggleNotePreview();
    Q_INVOKABLE void setNotePreview(bool on);
    Q_INVOKABLE void saveS3Config(const QString &endpoint, const QString &bucket, const QString &accessKey,
                                  const QString &secretKey, const QString &encryptionKey);
    Q_INVOKABLE void forgetS3Config();
    Q_INVOKABLE void s3Pull();
    Q_INVOKABLE void s3Push();
    Q_INVOKABLE void toggleShowEpisodeOrder();
    Q_INVOKABLE void setVideoSink(QObject *sink);
    Q_INVOKABLE void dismissAlert();
    Q_INVOKABLE void snoozeAlert();
    Q_INVOKABLE void setComposing(bool on);
    Q_INVOKABLE void saveDetail(const QString &text);
    Q_INVOKABLE void saveReadingProgress(double fraction);
    Q_INVOKABLE void setWeatherPlace(const QString &query);
    Q_INVOKABLE void searchWeatherPlaces(const QString &query);
    Q_INVOKABLE void pickWeatherPlace(int index);
    Q_INVOKABLE void setWeatherUnits(const QString &units);
    Q_INVOKABLE void setUiTheme(const QString &theme);
    Q_INVOKABLE void setUiTone(const QString &tone);
    Q_INVOKABLE void setAccentHex(const QString &hex);
    Q_INVOKABLE void setClockFace(const QString &face);
    Q_INVOKABLE void setHomeTodoCount(int count);
    Q_INVOKABLE void setVideoResolverUrl(const QString &url);
    Q_INVOKABLE void startTimer(int seconds, const QString &label = {});
    Q_INVOKABLE void toggleTimer(const QString &id);
    Q_INVOKABLE void resetTimer(const QString &id);
    Q_INVOKABLE void deleteTimer(const QString &id);
    Q_INVOKABLE bool addWorldClock(const QString &query);
    Q_INVOKABLE void exportBackup();
    Q_INVOKABLE bool exportBackupToPath(const QString &path);
    Q_INVOKABLE void importBackup();
    Q_INVOKABLE bool importBackupFromPath(const QString &path);
    Q_INVOKABLE void navigateUp();
    Q_INVOKABLE bool signupOpens(const QString &code) const;
    Q_INVOKABLE QStringList shortcutRows() const;
    Q_INVOKABLE void showHelp();

signals:
    void changed();
    // Rows are a new list on every read. Notifying them from changed() made the
    // task list rebuild, and playback ticks then yanked the scroll position.
    void rowsChanged();
    void playbackChanged();
    void playbackPositionChanged();
    void themeChanged();
    void alertChanged();
    void taskSettleChanged();
    void helpRequested();
    void historyChanged();
    void raiseRequested();
    void stockChanged();
    void stockScrubChanged();

private:
    friend class BuilderLauncherTests;

    // A page plus the detail it opened. Podcast search keeps its hit list so
    // Back can return to those results after a show is opened.
    struct Place {
        QString page;
        QString detailId;
        bool podcastHits = false;
        QVariantList hits;
        // Restored with the page. Left out of equality so a range change
        // does not push another history entry.
        QString stockRange;
        bool operator==(const Place &other) const;
    };

    struct CountdownTimer {
        QString id;
        QString label;
        qint64 durationMs = 0;
        qint64 remainingMs = 0;
        qint64 endAtMs = 0;
        bool running = false;
    };

    struct PendingAlert {
        QString id;
        QString title;
        QString time;
        bool isTimer = false;
    };

    void applyPrompt(const QString &page);
    Place capture() const;
    void visit();
    void travel(int delta);
    void dropNoteHistory(const QString &id);
    void setStatus(const QString &status);
    void clearDraft();
    void rebuild();
    QVariantList visibleRows() const;
    void runSlash(const QString &name);
    void openSelection();
    void hydrate();
    int displayTemp(double celsius) const;
    QString formatWind(double kmh) const;
    QString placeLabel(qint64 positionMs, qint64 durationMs) const;
    QString articlePlace(const QJsonObject &article) const;
    QString episodePlace(const QJsonObject &episode) const;
    QString videoPlace(const QJsonObject &video) const;
    void mutate(const QJsonObject &next, const QString &hold = {});
    void remember();
    void saveVault();
    void flushNoteSave();
    void saveSession();
    void loadLocal();
    void scheduleSync(const QString &hold);
    void syncIfDue();
    void armBackgroundSync();
    void syncInBackground();
    void api(const QString &method, const QString &path, const QJsonObject &body, bool refresh,
             const std::function<void(QJsonObject, QString)> &done, int timeoutMs = 20000);
    void apiBytes(const QString &method, const QString &path, const QJsonObject &body, const QByteArray &accept,
                  bool refresh, const std::function<void(QByteArray, QString)> &done, int timeoutMs = 30000);
    void refreshAuth(std::function<void(const QString &)> done);
    void afterAuth(const QJsonObject &body);
    void pull(bool quiet);
    void push(bool quiet);
    void applyRemote(const QJsonObject &remote, bool existed, bool quiet);
    void noteSyncFailure(bool quiet, const QString &error);
    void noteSyncSuccess();
    QString selectedId() const;
    void playUrl(const QString &url, const QString &title, const QString &show, const QString &episodeId = {},
                 bool hasVideo = false);
    void checkpointPlayback(bool force, bool ended);
    void checkAlarms();
    void startAlarmSound();
    void stopAlarmSound();
    void playAlarmChime();
    void showNextAlert();
    void tickTimers();
    void updateSecondTimer();
    void saveTimers();
    void loadTimers();
    void notify(const QString &title, const QString &body);
    void playHabitSound(const QString &sound);
    void searchStock(const QString &query);
    void scheduleStockSearch();
    void stopStockSearch();
    void runStockSearch();
    void applyStockSearch(const QJsonObject &body);
    // Puts the ticker at the top of the watchlist. A name already there is left
    // where it is, and the list stays capped at 100.
    bool addWatched(const QString &symbol, const QString &name, const QString &exchange);
    void removeWatched(const QString &symbol);
    void deleteOpenStock();
    void searchPodcast(const QString &query);
    void saveArticle(const QString &url);
    void tryArticleAttempt(const QString &url, const QList<ArticleFetchAttempt> &queue, int index, const QJsonObject &teaser);
    void tryPreviewAttempt(int gen, const QString &url, const QList<ArticleFetchAttempt> &queue, int index,
                           const QJsonObject &teaser);
    void commitFetchedArticle(const QJsonObject &body, const QString &url, bool openAfter = true);
    void saveVideo(const QString &url);
    void saveVideoWithMeta(const QString &url, const QString &title, const QString &author, qint64 durationMs);
    void resolveVideo(const QString &id);
    void resolveVideoInnerTube(const QString &id, const QString &youtubeId, int gen);
    void resolveVideoWorker(const QString &id, const QString &youtubeId, int gen);
    void applyResolvedVideo(const QString &id, const ResolvedVideo &resolved);
    void startVideoPlayback(qint64 resumeMs, bool openVideoPage);
    void syncSplitVideo();
    void stopVideoPlayer();
    void searchVideos(const QString &query);
    void searchVideosInnerTube(const QString &query, int gen);
    void searchVideosWorker(const QString &query, int gen);
    bool useLocalVideoExtraction() const;
    void fetchCaptionTrack(const VideoCaptionTrack &track);
    void updateActiveCaption(qint64 posMs);
    void fetchSponsorBlockSegments(const QString &youtubeId);
    void checkSponsorSkip(qint64 posMs);
    void onVideoPositionTick(qint64 posMs);
    void refreshVideoFlags();
    void syncThemeSignals();
    QString localVideoPath(const QString &videoIdOrYoutubeId) const;
    void downloadVideoDirectHttp(const QString &youtubeId, const QString &url, const QString &targetPath, int gen);
    void fetchChannelFeedForId(const QString &channelId, const QString &fallbackTitle, bool subscribeOnLoad, int gen);
    void rebuildChannelFeedList();
    void scheduleChannelFeedRebuild();
    void flushChannelFeedRebuild();
    void askHermesDirect(const QString &webUrl, const QString &apiBase, const QString &model, const QString &apiKey,
                         const QJsonArray &turns, bool preferApi,
                         const std::function<void(const QString &, const QString &)> &finishReply);
    void askHermesDirectApi(const QString &apiBase, const QString &model, const QString &apiKey,
                            const QJsonArray &turns,
                            const std::function<void(const QString &, const QString &)> &finishReply);
    void probeHermesDirect(const QString &webUrl, const QString &apiBase, const QString &apiKey, bool apiFirst, int gen);
    void probeHermesDirectWebUi(const QString &webUrl, const QString &apiKey, const std::function<void(bool, const QString &)> &done);
    void probeHermesDirectApi(const QString &apiBase, const QString &apiKey, const std::function<void(bool, const QString &)> &done);
    void fetchHermesModelsDirect(const QString &webUrl, const QString &apiBase, const QString &apiKey, int gen);
    void applyHermesStreamEvent(const QVariantMap &ev);
    void flushHermesStreamNotify();
    void clearHermesLiveState();
    void startHermesPendingPoll(const QString &root, const QString &apiKey, const QString &sessionId);
    void stopHermesPendingPoll();
    void probeArticleAudio(const QString &articleId, bool autoPrepare);
    void requestNextArticlePiece(const QString &articleId, const QString &voice, const QString &hash, int gen);
    void downloadAndPlayArticlePiece(const QString &articleId, const QString &voice, const QString &hash,
                                     int pieceIndex, qint64 seekIntoPieceMs, int gen);
    void onArticlePieceEnded();
    QString xaiFallbackBearer() const;
    void ask(const QString &question);
    void refreshWeather(bool quiet = false);
    void refreshQuotes(bool force = false);
    void pumpQuotes(int gen);
    void cancelQuoteRefresh();
    void openStock(const QString &symbol);
    void beginStockLoad();
    void fetchStockChart();
    void fetchStockFacts();
    void refreshStockView();
    void refreshStockScrubView();
    void recomputeStockBeta();
    void scheduleBar();
    void scheduleBarPosition();
    void publishBar();
    void scheduleQuoteRebuild();
    void flushQuoteRebuild();
    void toggleTodo(const QString &id);
    void noteSettle();
    void pruneSettling();
    void armSettleTimer(qint64 now);
    void advanceSettling();
    // A note or a podcast stays on screen through the same pause and leave as
    // a checked task. The delete is stored when the leave finishes. A second
    // press before then keeps the row.
    void beginRemoval(const QString &id, const QString &kind, int index);
    void cancelRemoval(const QString &id);
    void cancelRemovals();
    void commitRemoval(const QString &id);
    void startBar();
    bool handleBar(const QJsonObject &command);
    void refreshPodcastFeeds();
    void pumpFeeds();
    void storeFeed(const QString &feedUrl, const QByteArray &xml, bool deferPersist = false);
    void subscribeShow(const QString &feedUrl, const QString &title, const QString &author);

    QJsonObject m_doc;
    QString m_page = QStringLiteral("home");
    QVector<Place> m_history;
    int m_historyIndex = 0;
    bool m_restoring = false;
    QString m_prompt = QStringLiteral("-");
    QString m_draft;
    QString m_status;
    QString m_email;
    QString m_token;
    QString m_refresh;
    QString m_detailId;
    QString m_detail;
    QString m_nowPlaying;
    QString m_alert;
    QString m_alertTime;
    QString m_alertId;
    bool m_alertIsTimer = false;
    QVector<PendingAlert> m_pendingAlerts;
    QVector<CountdownTimer> m_timers;
    QVariantList m_rows;
    QVariantList m_menu;
    QVariantList m_habitGraph;
    QVector<QJsonObject> m_undo;
    QVector<QJsonObject> m_redo;
    int m_selected = 0;
    int m_homePane = 0;
    int m_revision = 0;
    // Bumped on every local edit. A push that started earlier must not replace a later undo.
    int m_editGen = 0;
    // Bumped on sign-out, sign-in, and the sample desk. A token refresh is the same session.
    int m_authGen = 0;
    // Newest pull or push. An older reply must not clear the in-flight flag or apply.
    int m_sendId = 0;
    // A push has not applied yet. It captured m_editGen and must not mark a later merge clean.
    bool m_sendIsPush = false;
    bool m_dirty = false;
    bool m_syncing = false;
    bool m_s3Syncing = false;
    int m_s3Gen = 0;
    bool m_newChatDraft = false;
    QString m_lastHomeClockMinute;
    // A background pull is in flight. The header stays quiet while this is set.
    bool m_quietSync = false;
    // A background sync failed. The header must not say Synced until a later one works.
    bool m_quietFailed = false;
    bool m_includeAi = false;
    QString m_autoSyncMode = QStringLiteral("save");
    bool m_desktopAlarms = true;
    QString m_desktopClockSound;
    int m_desktopClockVolume = -1;
    QVariantList m_weatherPlaceHits;
    int m_weatherSearchGen = 0;
    bool m_asking = false;
    bool m_composing = false;
    bool m_refreshing = false;
    QVector<std::function<void(const QString &)>> m_refreshWaiters;
    qint64 m_holdUntil = 0;
    QTimer m_syncTimer;
    QTimer m_backgroundSync;
    QTimer m_clockTimer;
    QTimer m_secondTimer;
    QTimer m_alarmSoundTimer;
    QTimer m_noteSaveTimer;
    bool m_vaultPending = false;
    QString m_noteUndoId;
    QSet<QString> m_habitReminded;
    QString m_editingHabitId;
    QAudioOutput m_audio;
    QMediaPlayer m_player;
    QMediaPlayer m_videoPlayer;
    QPointer<QVideoSink> m_activeVideoSink;
    QTimer m_videoSyncTimer;
    double m_playbackRate = 1.0;
    bool m_videoHasPicture = false;
    bool m_lastVideoVisible = false;
    bool m_lastVideoFloating = false;
    bool m_splitVideo = false;
    bool m_videoAudioOnly = false;
    bool m_videoPoppedOut = false;
    QString m_videoId;
    QString m_videoQuality;
    ResolvedVideo m_resolvedVideo;
    QVariantList m_videoHits;
    bool m_showVideoHits = false;
    int m_videoResolveGen = 0;
    int m_videoSearchGen = 0;
    QProcess *m_ytDlpResolveProc = nullptr;
    QProcess *m_ytDlpSearchProc = nullptr;
    QProcess *m_ytDlpDownloadProc = nullptr;
    QProcess *m_updateProc = nullptr;
    bool m_localVideoExtract = true;
    QString m_innerTubeBase = QStringLiteral("https://www.youtube.com");
    QString m_sponsorBlockBase = QStringLiteral("https://sponsor.ajay.app");
    QString m_youtubeFeedBase = QStringLiteral("https://www.youtube.com");
    QVector<CaptionCue> m_captionCues;
    QString m_videoCaptionLang;
    QString m_activeCaptionText;
    int m_captionGen = 0;
    QVector<SponsorSegment> m_sponsorSegments;
    QSet<int> m_skippedSponsorIndices;
    int m_sponsorGen = 0;
    QHash<QString, QVector<YouTubeChannelVideo>> m_channelFeeds;
    QVariantList m_channelFeedVideos;
    int m_channelFeedGen = 0;
    int m_channelFeedsInFlight = 0;
    QTimer m_channelFeedRebuildTimer;
    bool m_channelFeedRebuildPending = false;
    bool m_videoDownloaded = false;
    bool m_videoChannelSubscribed = false;
    bool m_videoDownloading = false;
    QString m_downloadingVideoId;
    int m_videoDownloadGen = 0;
    quint64 m_videoDownloadHttpId = 0;
    QString m_lastUiTheme;
    QString m_lastUiTone;
    QString m_lastAccentHex;
    QString m_hermesProbeStatus;
    bool m_hermesProbing = false;
    int m_hermesProbeGen = 0;
    QVariantList m_hermesModelGroups;
    QString m_hermesDefaultModel;
    bool m_hermesModelsLoading = false;
    QString m_hermesModelsStatus;
    int m_hermesModelsGen = 0;
    QString m_hermesSessionId;
    QString m_hermesActiveRoot;
    QString m_hermesActiveKey;
    bool m_hermesActiveDirect = false;
    QVariantList m_hermesActivity;
    QString m_hermesStreamDraft;
    QVariantMap m_hermesPendingApproval;
    QVariantMap m_hermesPendingClarify;
    bool m_hermesActionBusy = false;
    QTimer m_hermesPollTimer;
    QTimer m_hermesStreamTimer;
    bool m_hermesStreamPending = false;
    QString m_lastHermesOpenedUrl;
    QString m_articleAudioStatus;
    QString m_articleAudioError;
    QString m_articleVoice = QStringLiteral("leo");
    QString m_articleAudioId;
    QString m_articleAudioHash;
    QString m_articleAudioVoice;
    QStringList m_articlePieceTexts;
    QVector<qint64> m_articlePieceStartsMs;
    QVector<qint64> m_articlePieceDurationsMs;
    QSet<int> m_articleReadyPieces;
    int m_articlePieceIndex = 0;
    int m_articleAudioGen = 0;
    bool m_articleAutoPlay = false;
    bool m_notePreview = false;
    bool m_linkPreviewOpen = false;
    bool m_linkPreviewLoading = false;
    int m_linkPreviewGen = 0;
    QString m_linkPreviewUrl;
    QString m_linkPreviewTitle;
    QString m_linkPreviewPublication;
    QString m_linkPreviewText;
    QString m_linkPreviewError;
    QJsonObject m_linkPreviewArticle;
    S3Config m_s3;
    QJsonObject m_forecast;
    QJsonObject m_airQuality;
    QHash<QString, Quote> m_quotes;
    QHash<QString, qint64> m_quoteFetchedAt;
    QLocale m_locale;
    QLocalServer m_barServer;
    QTimer m_barTimer;
    QTimer m_barPosTimer;
    QByteArray m_lastBarPayload;
    QByteArray m_lastBarStructuralPayload;
    qint64 m_lastBarWriteMs = 0;
    QTimer m_settleTimer;
    TaskSettleMap m_settling;
    TaskSettleMap m_removing;
    QHash<QString, QString> m_removalKind;
    int m_taskSettleTick = 0;
    QString m_api = QStringLiteral("https://builder.cdr.xyz");
    QString m_episodeId;
    QStringList m_feedQueue;
    QVariantList m_podcastHits;
    int m_searchGen = 0;
    int m_feedsInFlight = 0;
    bool m_feedSavePending = false;
    bool m_feedRebuildPending = false;
    bool m_showPodcastHits = false;
    // Live Yahoo matches for the $ bar. Shown in place of the watchlist until
    // the query is cleared or one of them is added.
    QTimer m_stockSearchTimer;
    QVariantList m_stockHits;
    int m_stockSearchGen = 0;
    bool m_showStockHits = false;
    int m_quotesGen = 0;
    QStringList m_quoteQueue;
    int m_quotesInFlight = 0;
    QTimer m_quoteRebuildTimer;
    bool m_quoteRebuildPending = false;
    qint64 m_resumeMs = 0;
    qint64 m_playSavedAt = 0;
    qint64 m_playSavedPos = 0;
    QString m_stockRange = QStringLiteral("1D");
    int m_stockGen = 0;
    int m_stockFundGen = 0;
    int m_stockScrub = -1;
    bool m_stockChartPending = false;
    bool m_stockHasBeta = false;
    double m_stockBeta = 0;
    StockChart m_stockChart;
    StockChart m_stockLong;
    QHash<QString, StockChart> m_stockDayCache;
    StockFundamentals m_stockFunds;
    QVector<qint64> m_stockVols;
    QVector<StockPoint> m_marketPoints;
    QString m_viewSymbol;
    QString m_viewName;
    QString m_viewPrice = QStringLiteral("—");
    QString m_viewChange;
    QString m_viewTone = QStringLiteral("flat");
    QString m_viewChartTone = QStringLiteral("flat");
    QString m_viewDate;
    QString m_viewExtended;
    QString m_viewExtendedTone = QStringLiteral("up");
    QString m_viewNote;
    QVariantList m_viewCloses;
    QVariantList m_viewStats;
    QVariantList m_viewCagr;
    QString m_stockLivePrice = QStringLiteral("—");
    QString m_stockLiveChange;
    QString m_stockLiveTone = QStringLiteral("up");
    QString m_stockLiveExtended;
    QString m_stockCurrency;
    QTimeZone m_stockTimeZone;
    bool m_stockHasScrubBase = false;
    double m_stockScrubBase = 0;
    // Declared last so ~Http() aborts and disconnects in-flight replies before
    // any Backend state they reference is destroyed.
    Http m_http;
};
