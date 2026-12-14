import AVFoundation
import AVKit
import BuilderCore
import Foundation
import MediaPlayer
import UIKit

private final class NotificationTokenBag: @unchecked Sendable {
    private let lock = NSLock()
    private var tokens: [NSObjectProtocol] = []

    func add(_ token: NSObjectProtocol) {
        lock.lock()
        tokens.append(token)
        lock.unlock()
    }

    func removeAll() {
        lock.lock()
        let current = tokens
        tokens.removeAll()
        lock.unlock()
        for token in current {
            NotificationCenter.default.removeObserver(token)
        }
    }

    deinit {
        removeAll()
    }
}

enum ActiveMediaKind: Equatable {
    case none
    case video
    case article
    case podcast
}

@MainActor
final class MediaManager: NSObject, ObservableObject {
    // Shared playback state
    @Published var kind: ActiveMediaKind = .none
    @Published var title: String = ""
    @Published var subtitle: String = ""
    @Published var artworkUrl: String = ""
    @Published var isPlaying: Bool = false
    @Published var isLoading: Bool = false
    @Published var errorMessage: String = ""
    @Published var positionMs: Int64 = 0
    @Published var durationMs: Int64 = 0
    @Published var playbackRate: Float = 1.0

    // Video state
    @Published var activeVideoId: String = ""
    @Published var activeYouTubeId: String = ""
    @Published var resolvedVideo: ResolvedVideo?
    @Published var selectedQualityLabel: String = "Auto"
    @Published var audioOnlyVideo: Bool = false
    @Published var isPlayingOfflineVideo: Bool = false
    @Published var isDownloadingVideo: Bool = false
    @Published var offlineDownloadRevision: Int = 0
    @Published var captionsEnabled: Bool = true
    @Published var selectedCaptionIndex: Int = -1
    @Published var captionCues: [CaptionCue] = []
    @Published var activeCaptionText: String = ""
    @Published var sponsorSegments: [SponsorSegment] = []
    @Published var sponsorBlockEnabled: Bool = true
    @Published var skipNotice: String = ""

    // Article TTS state
    @Published var activeArticleId: String = ""
    @Published var activeArticleVoice: String = ArticleAudioCore.defaultVoice
    @Published var articleStatusText: String = ""
    @Published var articlePieceIndex: Int = 0
    @Published var articlePieceCount: Int = 0
    @Published var isGeneratingArticleAudio: Bool = false

    // Podcast state
    @Published var activeEpisodeId: String = ""
    @Published var activeShowFeedUrl: String = ""

    let videoPlayer: AVPlayer = AVPlayer()
    let pipBridge: PiPControllerBridge = PiPControllerBridge()

    private let splitAudioPlayer: AVPlayer = AVPlayer()
    private let audioPlayer: AVPlayer = AVPlayer()
    private var usingSplitAudio: Bool = false
    private var timeObserverToken: Any?
    private var observedPlayer: AVPlayer?
    private var timeControlObservation: NSKeyValueObservation?
    private var itemStatusObservation: NSKeyValueObservation?
    private var splitItemStatusObservation: NSKeyValueObservation?
    private let sessionObserverBag = NotificationTokenBag()
    private let itemObserverBag = NotificationTokenBag()
    private var lastCheckpointMs: Int64 = 0
    private var lastNowPlayingUpdateMs: Int64 = 0
    private var cachedNowPlayingInfo: [String: Any] = [:]
    private var cachedArtwork: MPMediaItemArtwork?
    private var lastSkippedSegmentEndMs: Int64 = -1
    private var skipNoticeTask: Task<Void, Never>?
    private var articleRows: [StoredSpeechRow] = []
    private var articleText: String = ""
    private var articleHash: String = ""
    private var articleBearer: String = ""
    private var articleTask: Task<Void, Never>?
    private var artworkImage: UIImage?
    private var loadedArtworkUrl: String = ""
    private var wasPlayingBeforeInterruption: Bool = false
    private let offlineVideosDir: URL
    private var downloadedVideoIds: Set<String> = []

    weak var apiClient: ApiClient?
    var onVideoProgress: ((String, Int64, Int64, Bool) -> Void)?
    var onArticleProgress: ((String, Int64, Int64, String, Bool) -> Void)?
    var onPodcastProgress: ((String, Int64, Int64, Bool) -> Void)?
    var onRestoreVideoUI: ((String) -> Void)?

    override init() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        self.offlineVideosDir = docs.appendingPathComponent("videos", isDirectory: true)
        super.init()
        videoPlayer.automaticallyWaitsToMinimizeStalling = true
        splitAudioPlayer.automaticallyWaitsToMinimizeStalling = true
        audioPlayer.automaticallyWaitsToMinimizeStalling = true

        refreshDownloadedVideoIds()
        setupAudioSessionObservers()
        setupRemoteCommands()

        pipBridge.onPiPWillStart = { [weak self] in
            self?.ensureMuxedStreamForPiP()
        }
        pipBridge.onRestoreUserInterface = { [weak self] in
            guard let self, !self.activeVideoId.isEmpty else { return }
            self.onRestoreVideoUI?(self.activeVideoId)
        }
    }

    deinit {
        sessionObserverBag.removeAll()
        itemObserverBag.removeAll()
    }

    var currentPlayer: AVPlayer {
        kind == .video ? videoPlayer : audioPlayer
    }

    func isVideoMiniPlayerVisible(currentRoute: Route) -> Bool {
        guard kind == .video, !activeVideoId.isEmpty else { return false }
        if case .videoDetail(let id) = currentRoute, id == activeVideoId {
            return false
        }
        return true
    }

    // MARK: - Audio Session & Lock Screen

    private func activateAudioSession() {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playback, mode: .default, options: [])
            try session.setActive(true)
        } catch {
            // Best-effort on simulator or restricted audio states.
        }
    }

    private func setupAudioSessionObservers() {
        let interruptionToken = NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: nil,
            queue: .main
        ) { [weak self] note in
            let typeRaw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            let optsRaw = note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt
            Task { @MainActor [weak self] in
                guard let self, let typeRaw, let type = AVAudioSession.InterruptionType(rawValue: typeRaw) else { return }
                switch type {
                case .began:
                    self.wasPlayingBeforeInterruption = self.isPlaying
                    self.pause()
                case .ended:
                    if let optsRaw,
                       AVAudioSession.InterruptionOptions(rawValue: optsRaw).contains(.shouldResume),
                       self.wasPlayingBeforeInterruption
                    {
                        self.play()
                    }
                    self.wasPlayingBeforeInterruption = false
                @unknown default:
                    break
                }
            }
        }
        sessionObserverBag.add(interruptionToken)

        let routeToken = NotificationCenter.default.addObserver(
            forName: AVAudioSession.routeChangeNotification,
            object: nil,
            queue: .main
        ) { [weak self] note in
            let reasonRaw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            Task { @MainActor [weak self] in
                guard let self, let reasonRaw,
                      let reason = AVAudioSession.RouteChangeReason(rawValue: reasonRaw)
                else { return }
                if reason == .oldDeviceUnavailable && self.isPlaying {
                    self.pause()
                }
            }
        }
        sessionObserverBag.add(routeToken)
    }

    private func setupRemoteCommands() {
        let cc = MPRemoteCommandCenter.shared()

        cc.playCommand.isEnabled = true
        cc.playCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in self?.play() }
            return .success
        }

        cc.pauseCommand.isEnabled = true
        cc.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in self?.pause() }
            return .success
        }

        cc.togglePlayPauseCommand.isEnabled = true
        cc.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in self?.togglePlayPause() }
            return .success
        }

        cc.skipBackwardCommand.isEnabled = true
        cc.skipBackwardCommand.preferredIntervals = [NSNumber(value: 15)]
        cc.skipBackwardCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in self?.skip(byMs: -15_000) }
            return .success
        }

        cc.skipForwardCommand.isEnabled = true
        cc.skipForwardCommand.preferredIntervals = [NSNumber(value: 15)]
        cc.skipForwardCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in self?.skip(byMs: 15_000) }
            return .success
        }

        cc.changePlaybackPositionCommand.isEnabled = true
        cc.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let posEvent = event as? MPChangePlaybackPositionCommandEvent else {
                return .commandFailed
            }
            let targetMs = Int64((posEvent.positionTime * 1000.0).rounded())
            Task { @MainActor [weak self] in
                self?.seek(toMs: targetMs)
            }
            return .success
        }
    }

    private func updateNowPlayingMetadata() {
        guard kind != .none else {
            cachedNowPlayingInfo = [:]
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: title.isEmpty ? "Builder" : title,
            MPMediaItemPropertyArtist: subtitle,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: Double(positionMs) / 1000.0,
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? Double(playbackRate) : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: Double(playbackRate),
        ]
        if durationMs > 0 {
            info[MPMediaItemPropertyPlaybackDuration] = Double(durationMs) / 1000.0
        }
        if let cachedArtwork {
            info[MPMediaItemPropertyArtwork] = cachedArtwork
        }
        cachedNowPlayingInfo = info
        lastNowPlayingUpdateMs = VaultMerge.currentEpochMs()
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func updateNowPlayingPlaybackState(force: Bool) {
        guard kind != .none else {
            if !cachedNowPlayingInfo.isEmpty {
                cachedNowPlayingInfo = [:]
                MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            }
            return
        }
        let nowMs = VaultMerge.currentEpochMs()
        if !force && (nowMs - lastNowPlayingUpdateMs) < 5_000 {
            return
        }
        if cachedNowPlayingInfo.isEmpty {
            updateNowPlayingMetadata()
            return
        }
        lastNowPlayingUpdateMs = nowMs
        cachedNowPlayingInfo[MPNowPlayingInfoPropertyElapsedPlaybackTime] = Double(positionMs) / 1000.0
        cachedNowPlayingInfo[MPNowPlayingInfoPropertyPlaybackRate] = isPlaying ? Double(playbackRate) : 0.0
        cachedNowPlayingInfo[MPNowPlayingInfoPropertyDefaultPlaybackRate] = Double(playbackRate)
        if durationMs > 0 {
            cachedNowPlayingInfo[MPMediaItemPropertyPlaybackDuration] = Double(durationMs) / 1000.0
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = cachedNowPlayingInfo
    }

    private func isSafeRemoteMediaUrl(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http" else { return false }
        guard let host = url.host, !host.isEmpty else { return false }
        return !HermesCore.isLocalOrLanUrl(url.absoluteString)
    }

    private func loadArtworkIfNeeded(_ urlStr: String) {
        let trimmed = urlStr.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed != loadedArtworkUrl, let url = URL(string: trimmed), isSafeRemoteMediaUrl(url) else {
            return
        }
        loadedArtworkUrl = trimmed
        Task { [weak self] in
            guard let (data, resp) = try? await URLSession.shared.data(from: url),
                  let http = resp as? HTTPURLResponse,
                  (200..<300).contains(http.statusCode),
                  data.count <= 5_000_000,
                  let image = UIImage(data: data)
            else { return }
            await MainActor.run { [weak self] in
                guard let self, self.loadedArtworkUrl == trimmed else { return }
                self.artworkImage = image
                self.cachedArtwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
                self.updateNowPlayingMetadata()
            }
        }
    }

    // MARK: - Transport Controls

    func play() {
        guard kind != .none else { return }
        activateAudioSession()
        if kind == .video {
            videoPlayer.playImmediately(atRate: playbackRate)
            if usingSplitAudio {
                syncSplitAudio(force: true)
                splitAudioPlayer.playImmediately(atRate: playbackRate)
            }
        } else {
            audioPlayer.playImmediately(atRate: playbackRate)
        }
        isPlaying = true
        updateNowPlayingPlaybackState(force: true)
    }

    func pause() {
        if kind == .video {
            videoPlayer.pause()
            if usingSplitAudio {
                splitAudioPlayer.pause()
            }
        } else {
            audioPlayer.pause()
        }
        isPlaying = false
        checkpointCurrentProgress(force: true)
        updateNowPlayingPlaybackState(force: true)
    }

    func togglePlayPause() {
        if isPlaying {
            pause()
        } else {
            play()
        }
    }

    func setPlaybackRate(_ rate: Float) {
        let clamped = max(0.75, min(2.0, rate))
        playbackRate = clamped
        if isPlaying {
            if kind == .video {
                videoPlayer.rate = clamped
                if usingSplitAudio { splitAudioPlayer.rate = clamped }
            } else {
                audioPlayer.rate = clamped
            }
        }
        updateNowPlayingPlaybackState(force: true)
    }

    func skip(byMs deltaMs: Int64) {
        let target = max(0, min(durationMs > 0 ? durationMs : Int64.max, positionMs + deltaMs))
        seek(toMs: target)
    }

    func seek(toMs targetMs: Int64) {
        let clamped = max(0, targetMs)
        if kind == .article && !articleRows.isEmpty {
            seekArticle(toGlobalMs: clamped)
            return
        }
        let cmTime = CMTime(value: clamped, timescale: 1000)
        if clamped < lastSkippedSegmentEndMs {
            lastSkippedSegmentEndMs = -1
        }
        positionMs = clamped
        if kind == .video {
            videoPlayer.seek(to: cmTime, toleranceBefore: .zero, toleranceAfter: .zero)
            if usingSplitAudio {
                splitAudioPlayer.seek(to: cmTime, toleranceBefore: .zero, toleranceAfter: .zero)
            }
            activeCaptionText = captionsEnabled ? VideoCaptions.activeCaption(in: captionCues, atMs: clamped) : ""
        } else {
            audioPlayer.seek(to: cmTime, toleranceBefore: .zero, toleranceAfter: .zero)
        }
        updateNowPlayingPlaybackState(force: true)
        checkpointCurrentProgress(force: true)
    }

    func stopAll() {
        articleTask?.cancel()
        articleTask = nil
        checkpointCurrentProgress(force: true)
        removeObservers()
        if pipBridge.isPiPActive {
            pipBridge.stopPiP()
        }
        videoPlayer.pause()
        videoPlayer.replaceCurrentItem(with: nil)
        splitAudioPlayer.pause()
        splitAudioPlayer.replaceCurrentItem(with: nil)
        audioPlayer.pause()
        audioPlayer.replaceCurrentItem(with: nil)
        usingSplitAudio = false
        kind = .none
        isPlaying = false
        isLoading = false
        positionMs = 0
        durationMs = 0
        activeCaptionText = ""
        skipNotice = ""
        activeVideoId = ""
        activeYouTubeId = ""
        activeArticleId = ""
        activeEpisodeId = ""
        cachedArtwork = nil
        artworkImage = nil
        loadedArtworkUrl = ""
        updateNowPlayingMetadata()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    // MARK: - Video Playback

    private func refreshDownloadedVideoIds() {
        var ids = Set<String>()
        if let entries = try? FileManager.default.contentsOfDirectory(atPath: offlineVideosDir.path) {
            for name in entries where name.hasSuffix(".mp4") {
                let stem = String(name.dropLast(4))
                let ytId = VideoCore.youtubeId(stem)
                if !ytId.isEmpty {
                    ids.insert(ytId)
                }
            }
        }
        downloadedVideoIds = ids
    }

    func offlineVideoURL(youtubeId: String) -> URL {
        offlineVideosDir.appendingPathComponent("\(youtubeId).mp4")
    }

    func hasOfflineVideo(youtubeId: String) -> Bool {
        let id = VideoCore.youtubeId(youtubeId)
        guard !id.isEmpty else { return false }
        return downloadedVideoIds.contains(id)
    }

    func loadVideo(
        savedId: String,
        youtubeId: String,
        fallbackTitle: String,
        fallbackAuthor: String,
        startMs: Int64,
        resolver: String,
        sponsorBlock: Bool,
        captionsDefault: Bool
    ) async {
        articleTask?.cancel()
        audioPlayer.pause()
        audioPlayer.replaceCurrentItem(with: nil)

        kind = .video
        activeVideoId = savedId
        activeYouTubeId = youtubeId
        title = fallbackTitle
        subtitle = fallbackAuthor
        artworkUrl = "https://i.ytimg.com/vi/\(youtubeId)/hqdefault.jpg"
        loadArtworkIfNeeded(artworkUrl)
        errorMessage = ""
        isLoading = true
        sponsorBlockEnabled = sponsorBlock
        captionsEnabled = captionsDefault
        captionCues = []
        activeCaptionText = ""
        sponsorSegments = []
        lastSkippedSegmentEndMs = -1
        lastCheckpointMs = 0

        let localUrl = offlineVideoURL(youtubeId: youtubeId)
        let normalizedYtId = VideoCore.youtubeId(youtubeId)
        let cachedOffline = !normalizedYtId.isEmpty && downloadedVideoIds.contains(normalizedYtId)
        if cachedOffline && FileManager.default.fileExists(atPath: localUrl.path) {
            isPlayingOfflineVideo = true
            isLoading = false
            selectedQualityLabel = "Offline"
            audioOnlyVideo = false
            startVideoStream(videoUrl: localUrl, audioUrl: nil, startMs: startMs)
            // Still fetch metadata/chapters/sponsorblock best-effort in background if online
            Task { [weak self] in
                guard let self, let api = self.apiClient else { return }
                if sponsorBlock {
                    let segs = await api.fetchSponsorBlock(videoId: youtubeId)
                    if self.activeYouTubeId == youtubeId {
                        self.sponsorSegments = segs
                    }
                }
            }
            return
        }

        if cachedOffline {
            downloadedVideoIds.remove(normalizedYtId)
            offlineDownloadRevision += 1
        }
        isPlayingOfflineVideo = false
        guard let api = apiClient else {
            isLoading = false
            errorMessage = "Network client unavailable."
            return
        }

        do {
            let resolved = try await api.resolveVideo(id: youtubeId, resolver: resolver)
            guard activeYouTubeId == youtubeId else { return }
            resolvedVideo = resolved
            title = resolved.title
            subtitle = resolved.author
            if !resolved.thumbnailUrl.isEmpty {
                artworkUrl = resolved.thumbnailUrl
                loadArtworkIfNeeded(resolved.thumbnailUrl)
            }
            if resolved.durationMs > 0 {
                durationMs = resolved.durationMs
            }

            selectedQualityLabel = "Auto"
            applySelectedVideoQuality(startMs: startMs)
            isLoading = false

            // Load SponsorBlock + captions asynchronously
            if sponsorBlock {
                Task { [weak self] in
                    guard let self, let api = self.apiClient else { return }
                    let segs = await api.fetchSponsorBlock(videoId: youtubeId)
                    if self.activeYouTubeId == youtubeId {
                        self.sponsorSegments = segs
                    }
                }
            }
            if !resolved.captionTracks.isEmpty {
                let preferredIdx = resolved.captionTracks.firstIndex(where: { $0.languageCode.lowercased().hasPrefix("en") && !$0.isAuto })
                    ?? resolved.captionTracks.firstIndex(where: { $0.languageCode.lowercased().hasPrefix("en") })
                    ?? 0
                selectedCaptionIndex = preferredIdx
                if captionsEnabled {
                    await loadCaptionTrack(at: preferredIdx, resolver: resolver)
                }
            } else {
                selectedCaptionIndex = -1
            }
        } catch {
            isLoading = false
            errorMessage = error.localizedDescription
        }
    }

    func selectVideoQuality(_ label: String) {
        guard kind == .video else { return }
        let currentPos = positionMs
        if label == "Audio only" {
            audioOnlyVideo = true
            selectedQualityLabel = "Audio only"
        } else {
            audioOnlyVideo = false
            selectedQualityLabel = label
        }
        applySelectedVideoQuality(startMs: currentPos)
    }

    func toggleAudioOnlyVideo() {
        if audioOnlyVideo {
            selectVideoQuality("Auto")
        } else {
            selectVideoQuality("Audio only")
        }
    }

    func toggleCaptions(resolver: String) {
        captionsEnabled.toggle()
        if !captionsEnabled {
            activeCaptionText = ""
            return
        }
        if captionCues.isEmpty, selectedCaptionIndex >= 0 {
            Task {
                await loadCaptionTrack(at: selectedCaptionIndex, resolver: resolver)
            }
        } else {
            activeCaptionText = VideoCaptions.activeCaption(in: captionCues, atMs: positionMs)
        }
    }

    func selectCaptionTrack(index: Int, resolver: String) {
        selectedCaptionIndex = index
        captionsEnabled = index >= 0
        if index < 0 {
            captionCues = []
            activeCaptionText = ""
            return
        }
        Task {
            await loadCaptionTrack(at: index, resolver: resolver)
        }
    }

    private func loadCaptionTrack(at index: Int, resolver: String) async {
        guard let resolved = resolvedVideo, index >= 0, index < resolved.captionTracks.count, let api = apiClient else {
            return
        }
        let track = resolved.captionTracks[index]
        let cues = await api.fetchCaptions(trackUrl: track.url, resolver: resolver)
        if activeYouTubeId == resolved.id {
            captionCues = cues
            activeCaptionText = captionsEnabled ? VideoCaptions.activeCaption(in: cues, atMs: positionMs) : ""
        }
    }

    private func applySelectedVideoQuality(startMs: Int64) {
        guard let resolved = resolvedVideo else { return }
        if audioOnlyVideo {
            let aStr = !resolved.audioUrl.isEmpty ? resolved.audioUrl : resolved.videoUrl
            guard let url = URL(string: aStr) else {
                errorMessage = "No audio stream available."
                return
            }
            startVideoStream(videoUrl: url, audioUrl: nil, startMs: startMs)
            return
        }

        let chosenQuality: VideoQuality?
        if selectedQualityLabel == "Auto" {
            // Prefer muxed MP4 <= 720p for smooth iOS PiP + instant seeking, or highest <= 1080p
            chosenQuality = resolved.qualities.first(where: { $0.muxed && $0.height >= 360 })
                ?? resolved.qualities.first(where: { $0.height <= 1080 })
                ?? resolved.qualities.first
        } else {
            chosenQuality = resolved.qualities.first(where: { $0.label == selectedQualityLabel })
                ?? resolved.qualities.first
        }

        let vStr = chosenQuality?.videoUrl ?? resolved.videoUrl
        let isMuxed = chosenQuality?.muxed ?? resolved.muxed
        let aStr = isMuxed ? "" : (chosenQuality?.audioUrl ?? resolved.audioUrl)

        guard let vUrl = URL(string: vStr) else {
            if let fallbackAudio = URL(string: resolved.audioUrl) {
                startVideoStream(videoUrl: fallbackAudio, audioUrl: nil, startMs: startMs)
            } else {
                errorMessage = "No playable stream URL."
            }
            return
        }
        let aUrl = aStr.isEmpty ? nil : URL(string: aStr)
        startVideoStream(videoUrl: vUrl, audioUrl: aUrl, startMs: startMs)
    }

    /// When entering system-wide iOS Picture-in-Picture, promote to best muxed MP4 if currently
    /// playing split video+audio so audio never drifts or drops in system PiP.
    private func ensureMuxedStreamForPiP() {
        guard kind == .video, usingSplitAudio, let resolved = resolvedVideo else { return }
        guard let muxed = resolved.qualities.first(where: { $0.muxed && !$0.videoUrl.isEmpty }),
              let url = URL(string: muxed.videoUrl)
        else { return }
        let currentPos = positionMs
        selectedQualityLabel = muxed.label
        startVideoStream(videoUrl: url, audioUrl: nil, startMs: currentPos)
    }

    private func startVideoStream(videoUrl: URL, audioUrl: URL?, startMs: Int64) {
        removeObservers()
        activateAudioSession()

        let videoItem = makePlayerItem(url: videoUrl)
        videoPlayer.replaceCurrentItem(with: videoItem)

        var splitItem: AVPlayerItem?
        if let audioUrl, audioUrl != videoUrl {
            usingSplitAudio = true
            let audioItem = makePlayerItem(url: audioUrl)
            splitItem = audioItem
            splitAudioPlayer.replaceCurrentItem(with: audioItem)
            videoPlayer.isMuted = true
        } else {
            usingSplitAudio = false
            splitAudioPlayer.pause()
            splitAudioPlayer.replaceCurrentItem(with: nil)
            videoPlayer.isMuted = false
        }

        attachTimeObserver(to: videoPlayer)
        attachPlayerStateObservers(player: videoPlayer, item: videoItem, splitItem: splitItem)
        attachEndObserver(to: videoItem)

        if startMs > 1000 {
            let cm = CMTime(value: startMs, timescale: 1000)
            videoPlayer.seek(to: cm, toleranceBefore: .zero, toleranceAfter: .zero)
            if usingSplitAudio {
                splitAudioPlayer.seek(to: cm, toleranceBefore: .zero, toleranceAfter: .zero)
            }
            positionMs = startMs
        } else {
            positionMs = 0
        }

        videoPlayer.playImmediately(atRate: playbackRate)
        if usingSplitAudio {
            splitAudioPlayer.playImmediately(atRate: playbackRate)
        }
        isPlaying = true
        updateNowPlayingMetadata()
    }

    func downloadOfflineVideo() async -> Bool {
        guard let api = apiClient, !activeYouTubeId.isEmpty else { return false }
        guard let resolved = resolvedVideo else { return false }
        let muxedStr = resolved.qualities.first(where: { $0.muxed && !$0.videoUrl.isEmpty })?.videoUrl
            ?? (!resolved.videoUrl.isEmpty ? resolved.videoUrl : resolved.audioUrl)
        guard let remoteUrl = URL(string: muxedStr) else { return false }

        let targetYouTubeId = activeYouTubeId
        isDownloadingVideo = true
        defer { isDownloadingVideo = false }
        do {
            let dest = offlineVideoURL(youtubeId: targetYouTubeId)
            try await api.downloadFile(from: remoteUrl, to: dest)
            let normalized = VideoCore.youtubeId(targetYouTubeId)
            if !normalized.isEmpty {
                downloadedVideoIds.insert(normalized)
            }
            offlineDownloadRevision += 1
            return true
        } catch {
            errorMessage = "Download failed: \(error.localizedDescription)"
            return false
        }
    }

    func removeOfflineVideo(youtubeId: String) {
        let normalized = VideoCore.youtubeId(youtubeId)
        let key = normalized.isEmpty ? youtubeId : normalized
        let dest = offlineVideoURL(youtubeId: key)
        try? FileManager.default.removeItem(atPath: dest.path)
        downloadedVideoIds.remove(key)
        downloadedVideoIds.remove(youtubeId)
        offlineDownloadRevision += 1
        if activeYouTubeId == key || activeYouTubeId == youtubeId {
            isPlayingOfflineVideo = false
        }
    }

    // MARK: - Article TTS Playback

    func startArticleAudio(
        articleId: String,
        title: String,
        publication: String,
        text: String,
        voice: String,
        startMs: Int64,
        bearer: String
    ) {
        articleTask?.cancel()
        videoPlayer.pause()
        splitAudioPlayer.pause()
        if pipBridge.isPiPActive { pipBridge.stopPiP() }

        let spokenSource = String(text.prefix(ArticleAudioCore.speakStoreChars))
        kind = .article
        activeArticleId = articleId
        activeArticleVoice = ArticleAudioCore.normalizeArticleVoice(voice)
        self.title = title
        self.subtitle = publication.isEmpty ? "Article" : publication
        artworkUrl = ""
        artworkImage = nil
        cachedArtwork = nil
        loadedArtworkUrl = ""
        errorMessage = ""
        articleText = spokenSource
        articleHash = ArticleAudioCore.speechHash(spokenSource)
        articleBearer = bearer
        articleRows = ArticleAudioCore.storedRows(spokenSource)
        articlePieceCount = articleRows.count
        durationMs = articleRows.last?.endMs ?? ArticleAudioCore.speechDurationMs(spokenSource)
        lastCheckpointMs = 0

        guard !articleRows.isEmpty else {
            errorMessage = "Nothing to speak."
            return
        }

        let startPieceIdx = articleRows.lastIndex(where: { startMs >= $0.startMs }) ?? 0
        let localOffset = max(0, startMs - articleRows[startPieceIdx].startMs)
        articlePieceIndex = startPieceIdx

        articleTask = Task { [weak self] in
            await self?.prepareAndPlayArticlePiece(index: startPieceIdx, offsetMs: localOffset)
        }
    }

    func retryArticleAudio() {
        guard kind == .article, !activeArticleId.isEmpty, !articleText.isEmpty else { return }
        startArticleAudio(
            articleId: activeArticleId,
            title: title,
            publication: subtitle,
            text: articleText,
            voice: activeArticleVoice,
            startMs: positionMs,
            bearer: articleBearer
        )
    }

    func switchArticleVoice(_ newVoice: String) {
        let normalized = ArticleAudioCore.normalizeArticleVoice(newVoice)
        activeArticleVoice = normalized
        if kind == .article && !activeArticleId.isEmpty && !articleText.isEmpty {
            startArticleAudio(
                articleId: activeArticleId,
                title: title,
                publication: subtitle,
                text: articleText,
                voice: normalized,
                startMs: positionMs,
                bearer: articleBearer
            )
        }
    }

    private func seekArticle(toGlobalMs targetMs: Int64) {
        guard !articleRows.isEmpty else { return }
        let idx = articleRows.lastIndex(where: { targetMs >= $0.startMs }) ?? 0
        let localOffset = max(0, targetMs - articleRows[idx].startMs)
        positionMs = targetMs
        if idx == articlePieceIndex && audioPlayer.currentItem != nil {
            audioPlayer.seek(to: CMTime(value: localOffset, timescale: 1000))
            updateNowPlayingPlaybackState(force: true)
        } else {
            articleTask?.cancel()
            articlePieceIndex = idx
            articleTask = Task { [weak self] in
                await self?.prepareAndPlayArticlePiece(index: idx, offsetMs: localOffset)
            }
        }
    }

    private func articleAudioCacheUrl(articleId: String, voice: String, hash: String, index: Int) -> URL? {
        guard ArticleAudioCore.isArticleId(articleId), index >= 0, index <= 80 else { return nil }
        let safeVoice = ArticleAudioCore.normalizeArticleVoice(voice)
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let baseDir = caches.appendingPathComponent("article-audio", isDirectory: true).standardizedFileURL
        let candidate = baseDir.appendingPathComponent("\(articleId)-\(safeVoice)-\(hash)-\(index).mp3").standardizedFileURL
        guard candidate.path.hasPrefix(baseDir.path + "/") else { return nil }
        return candidate
    }

    private func prepareAndPlayArticlePiece(index: Int, offsetMs: Int64) async {
        guard index >= 0, index < articleRows.count, let api = apiClient else { return }
        isLoading = true
        errorMessage = ""
        articlePieceIndex = index

        guard let cacheUrl = articleAudioCacheUrl(
            articleId: activeArticleId,
            voice: activeArticleVoice,
            hash: articleHash,
            index: index
        ) else {
            isLoading = false
            errorMessage = "Invalid article identifier."
            return
        }

        if !FileManager.default.fileExists(atPath: cacheUrl.path) {
            do {
                articleStatusText = "Checking audio (\(index + 1)/\(articleRows.count))…"
                let ready = try await api.probeArticleAudio(
                    articleId: activeArticleId,
                    hash: articleHash,
                    voice: activeArticleVoice
                )
                if Task.isCancelled { return }
                if !ready.contains(index) {
                    isGeneratingArticleAudio = true
                    articleStatusText = "Generating speech (\(index + 1)/\(articleRows.count))…"
                    _ = try await api.generateArticleAudio(
                        articleId: activeArticleId,
                        text: articleText,
                        voice: activeArticleVoice,
                        index: index,
                        bearer: articleBearer
                    )
                    isGeneratingArticleAudio = false
                }
                if Task.isCancelled { return }
                articleStatusText = "Downloading audio…"
                let mp3 = try await api.downloadArticleAudioPiece(
                    articleId: activeArticleId,
                    hash: articleHash,
                    voice: activeArticleVoice,
                    index: index
                )
                if Task.isCancelled { return }
                try FileManager.default.createDirectory(
                    at: cacheUrl.deletingLastPathComponent(),
                    withIntermediateDirectories: true
                )
                try mp3.write(to: cacheUrl, options: .atomic)
            } catch {
                isGeneratingArticleAudio = false
                isLoading = false
                articleStatusText = ""
                errorMessage = error.localizedDescription
                return
            }
        }

        if Task.isCancelled { return }
        isLoading = false
        articleStatusText = "Playing \(index + 1)/\(articleRows.count)"
        startAudioFileOrUrl(url: cacheUrl, startMs: offsetMs)
    }

    // MARK: - Podcast Playback

    func playPodcastEpisode(_ episode: PodcastEpisodeItem, startMs: Int64) {
        articleTask?.cancel()
        videoPlayer.pause()
        splitAudioPlayer.pause()
        if pipBridge.isPiPActive { pipBridge.stopPiP() }

        guard let url = URL(string: episode.audioUrl), isSafeRemoteMediaUrl(url) else {
            errorMessage = "Invalid episode audio URL."
            return
        }

        kind = .podcast
        activeEpisodeId = episode.id
        activeShowFeedUrl = episode.showFeedUrl
        title = episode.title
        subtitle = episode.showTitle
        artworkUrl = episode.artworkUrl
        loadArtworkIfNeeded(episode.artworkUrl)
        errorMessage = ""
        isLoading = false
        durationMs = Int64(episode.durationSec) * 1000
        lastCheckpointMs = 0

        startAudioFileOrUrl(url: url, startMs: startMs)
    }

    private func startAudioFileOrUrl(url: URL, startMs: Int64) {
        removeObservers()
        activateAudioSession()

        let item = makePlayerItem(url: url)
        audioPlayer.replaceCurrentItem(with: item)
        attachTimeObserver(to: audioPlayer)
        attachPlayerStateObservers(player: audioPlayer, item: item, splitItem: nil)
        attachEndObserver(to: item)

        if startMs > 500 {
            audioPlayer.seek(to: CMTime(value: startMs, timescale: 1000))
        }
        audioPlayer.playImmediately(atRate: playbackRate)
        isPlaying = true
        updateNowPlayingMetadata()
    }

    // MARK: - Observers & Tick Loop

    private func shouldUseYouTubeUserAgent(for url: URL) -> Bool {
        let host = (url.host ?? "").lowercased()
        return host == "googlevideo.com"
            || host.hasSuffix(".googlevideo.com")
            || host == "youtube.com"
            || host.hasSuffix(".youtube.com")
            || host == "youtu.be"
            || host.hasSuffix(".ytimg.com")
    }

    private func makePlayerItem(url: URL) -> AVPlayerItem {
        if url.isFileURL || !shouldUseYouTubeUserAgent(for: url) {
            return AVPlayerItem(url: url)
        }
        let headers: [String: String] = [
            "User-Agent": VideoCore.androidVrUserAgent,
        ]
        let asset = AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": headers])
        return AVPlayerItem(asset: asset)
    }

    private func attachTimeObserver(to player: AVPlayer) {
        observedPlayer = player
        let interval = CMTime(seconds: 0.5, preferredTimescale: 600)
        timeObserverToken = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] cmTime in
            let sec = CMTimeGetSeconds(cmTime)
            Task { @MainActor [weak self] in
                self?.handlePeriodicTick(currentSeconds: sec)
            }
        }
    }

    private func attachPlayerStateObservers(player: AVPlayer, item: AVPlayerItem, splitItem: AVPlayerItem?) {
        timeControlObservation = player.observe(\.timeControlStatus, options: [.new]) { [weak self] observed, _ in
            let status = observed.timeControlStatus
            Task { @MainActor [weak self] in
                guard let self, self.observedPlayer === observed else { return }
                self.handleTimeControlStatusChange(status)
            }
        }

        itemStatusObservation = item.observe(\.status, options: [.new]) { [weak self] observedItem, _ in
            let status = observedItem.status
            let errText = observedItem.error?.localizedDescription ?? "Stream playback failed."
            Task { @MainActor [weak self] in
                guard let self, self.observedPlayer?.currentItem === observedItem else { return }
                if status == .failed {
                    self.handleStreamFailure(message: errText)
                }
            }
        }

        if let splitItem {
            splitItemStatusObservation = splitItem.observe(\.status, options: [.new]) { [weak self] observedItem, _ in
                let status = observedItem.status
                let errText = observedItem.error?.localizedDescription ?? "Audio stream failed."
                Task { @MainActor [weak self] in
                    guard let self, self.usingSplitAudio, self.splitAudioPlayer.currentItem === observedItem else { return }
                    if status == .failed {
                        self.handleStreamFailure(message: errText)
                    }
                }
            }
        }
    }

    private func handleTimeControlStatusChange(_ status: AVPlayer.TimeControlStatus) {
        switch status {
        case .paused:
            if isPlaying {
                isPlaying = false
                if kind == .video && usingSplitAudio {
                    splitAudioPlayer.pause()
                }
                checkpointCurrentProgress(force: true)
                updateNowPlayingPlaybackState(force: true)
            }
        case .playing:
            if !isPlaying {
                isPlaying = true
                if kind == .video && usingSplitAudio {
                    syncSplitAudio(force: true)
                    splitAudioPlayer.playImmediately(atRate: playbackRate)
                }
                updateNowPlayingPlaybackState(force: true)
            } else if kind == .video && usingSplitAudio && splitAudioPlayer.timeControlStatus == .paused {
                syncSplitAudio(force: true)
                splitAudioPlayer.playImmediately(atRate: playbackRate)
            }
        case .waitingToPlayAtSpecifiedRate:
            if kind == .video && usingSplitAudio {
                splitAudioPlayer.pause()
            }
        @unknown default:
            break
        }
    }

    private func handleStreamFailure(message: String) {
        isPlaying = false
        isLoading = false
        videoPlayer.pause()
        splitAudioPlayer.pause()
        audioPlayer.pause()
        errorMessage = message
        updateNowPlayingPlaybackState(force: true)
    }

    private func attachEndObserver(to item: AVPlayerItem) {
        let token = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: item,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.handlePlaybackEnded()
            }
        }
        itemObserverBag.add(token)
    }

    private func removeObservers() {
        if let token = timeObserverToken, let player = observedPlayer {
            player.removeTimeObserver(token)
        }
        timeObserverToken = nil
        observedPlayer = nil
        timeControlObservation?.invalidate()
        timeControlObservation = nil
        itemStatusObservation?.invalidate()
        itemStatusObservation = nil
        splitItemStatusObservation?.invalidate()
        splitItemStatusObservation = nil
        itemObserverBag.removeAll()
    }

    private func handlePeriodicTick(currentSeconds: Double) {
        guard currentSeconds.isFinite, currentSeconds >= 0 else { return }
        let localMs = Int64((currentSeconds * 1000.0).rounded())

        if kind == .article && articlePieceIndex < articleRows.count {
            let pieceStart = articleRows[articlePieceIndex].startMs
            let nextPos = pieceStart + localMs
            if nextPos != positionMs {
                positionMs = nextPos
            }
        } else {
            if localMs != positionMs {
                positionMs = localMs
            }
            if let itemDur = currentPlayer.currentItem?.duration {
                let dSec = CMTimeGetSeconds(itemDur)
                if dSec.isFinite && dSec > 0 {
                    let nextDur = Int64((dSec * 1000.0).rounded())
                    if nextDur != durationMs {
                        durationMs = nextDur
                    }
                }
            }
        }

        if kind == .video {
            if usingSplitAudio && isPlaying {
                syncSplitAudio(force: false)
            }
            if captionsEnabled && !captionCues.isEmpty {
                let caption = VideoCaptions.activeCaption(in: captionCues, atMs: positionMs)
                if caption != activeCaptionText {
                    activeCaptionText = caption
                }
            }
            if sponsorBlockEnabled && !sponsorSegments.isEmpty && isPlaying {
                checkSponsorBlockSkip(at: positionMs)
            }
        }

        updateNowPlayingPlaybackState(force: false)
        checkpointCurrentProgress(force: false)
    }

    private func syncSplitAudio(force: Bool) {
        guard usingSplitAudio else { return }
        let vSec = CMTimeGetSeconds(videoPlayer.currentTime())
        let aSec = CMTimeGetSeconds(splitAudioPlayer.currentTime())
        guard vSec.isFinite else { return }
        if force || !aSec.isFinite || abs(vSec - aSec) > 0.28 {
            splitAudioPlayer.seek(to: CMTime(seconds: vSec, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
        }
    }

    private func checkSponsorBlockSkip(at posMs: Int64) {
        for seg in sponsorSegments {
            if posMs >= seg.startMs && posMs < seg.endMs - 300 {
                if lastSkippedSegmentEndMs == seg.endMs {
                    return
                }
                lastSkippedSegmentEndMs = seg.endMs
                seek(toMs: seg.endMs)
                showSkipNotice("Skipped \(seg.category)")
                return
            }
        }
    }

    private func showSkipNotice(_ text: String) {
        skipNotice = text
        skipNoticeTask?.cancel()
        skipNoticeTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            guard !Task.isCancelled else { return }
            self?.skipNotice = ""
        }
    }

    private func handlePlaybackEnded() {
        if kind == .article {
            let nextIdx = articlePieceIndex + 1
            if nextIdx < articleRows.count {
                articlePieceIndex = nextIdx
                articleTask = Task { [weak self] in
                    await self?.prepareAndPlayArticlePiece(index: nextIdx, offsetMs: 0)
                }
                return
            }
        }
        isPlaying = false
        checkpointCurrentProgress(force: true)
        updateNowPlayingPlaybackState(force: true)
    }

    private func checkpointCurrentProgress(force: Bool) {
        let nowMs = VaultMerge.currentEpochMs()
        if !force && (nowMs - lastCheckpointMs) < 5_000 {
            return
        }
        lastCheckpointMs = nowMs

        switch kind {
        case .video:
            if !activeVideoId.isEmpty {
                onVideoProgress?(activeVideoId, positionMs, durationMs, force)
            }
        case .article:
            if !activeArticleId.isEmpty {
                onArticleProgress?(activeArticleId, positionMs, durationMs, activeArticleVoice, force)
            }
        case .podcast:
            if !activeEpisodeId.isEmpty {
                onPodcastProgress?(activeEpisodeId, positionMs, durationMs, force)
            }
        case .none:
            break
        }
    }
}
