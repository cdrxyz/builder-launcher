import AVFoundation
import AVKit
import SwiftUI
import UIKit

@MainActor
final class PiPControllerBridge: NSObject, ObservableObject {
    @Published private(set) var isPiPPossible: Bool = false
    @Published private(set) var isPiPActive: Bool = false

    private var pipController: AVPictureInPictureController?
    private var possibleObservation: NSKeyValueObservation?
    private weak var attachedLayer: AVPlayerLayer?
    private var notifiedWillStart: Bool = false

    var onPiPWillStart: (() -> Void)?
    var onPiPDidStop: (() -> Void)?
    var onRestoreUserInterface: (() -> Void)?

    func attach(to layer: AVPlayerLayer) {
        if attachedLayer === layer && pipController != nil {
            return
        }
        attachedLayer = layer
        possibleObservation?.invalidate()
        possibleObservation = nil
        pipController = nil

        guard AVPictureInPictureController.isPictureInPictureSupported() else {
            isPiPPossible = false
            return
        }
        guard let controller = AVPictureInPictureController(playerLayer: layer) else {
            isPiPPossible = false
            return
        }
        controller.delegate = self
        controller.canStartPictureInPictureAutomaticallyFromInline = true
        pipController = controller
        isPiPPossible = controller.isPictureInPicturePossible

        possibleObservation = controller.observe(\.isPictureInPicturePossible, options: [.initial, .new]) { [weak self] ctrl, _ in
            let possible = ctrl.isPictureInPicturePossible
            Task { @MainActor [weak self] in
                self?.isPiPPossible = possible
            }
        }
    }

    func startPiP() {
        guard let pipController, pipController.isPictureInPicturePossible else { return }
        if !notifiedWillStart {
            notifiedWillStart = true
            onPiPWillStart?()
        }
        pipController.startPictureInPicture()
    }

    func stopPiP() {
        guard let pipController, pipController.isPictureInPictureActive else { return }
        pipController.stopPictureInPicture()
    }

    func togglePiP() {
        if isPiPActive {
            stopPiP()
        } else {
            startPiP()
        }
    }
}

extension PiPControllerBridge: AVPictureInPictureControllerDelegate {
    nonisolated func pictureInPictureControllerWillStartPictureInPicture(
        _ pictureInPictureController: AVPictureInPictureController
    ) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            if !self.notifiedWillStart {
                self.notifiedWillStart = true
                self.onPiPWillStart?()
            }
            self.isPiPActive = true
        }
    }

    nonisolated func pictureInPictureControllerDidStartPictureInPicture(
        _ pictureInPictureController: AVPictureInPictureController
    ) {
        Task { @MainActor [weak self] in
            self?.isPiPActive = true
        }
    }

    nonisolated func pictureInPictureControllerDidStopPictureInPicture(
        _ pictureInPictureController: AVPictureInPictureController
    ) {
        Task { @MainActor [weak self] in
            self?.isPiPActive = false
            self?.notifiedWillStart = false
            self?.onPiPDidStop?()
        }
    }

    nonisolated func pictureInPictureController(
        _ pictureInPictureController: AVPictureInPictureController,
        failedToStartPictureInPictureWithError error: Error
    ) {
        Task { @MainActor [weak self] in
            self?.isPiPActive = false
            self?.notifiedWillStart = false
        }
    }

    nonisolated func pictureInPictureController(
        _ pictureInPictureController: AVPictureInPictureController,
        restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void
    ) {
        Task { @MainActor [weak self] in
            self?.onRestoreUserInterface?()
            completionHandler(true)
        }
    }
}

final class PlayerLayerContainerView: UIView {
    override class var layerClass: AnyClass {
        AVPlayerLayer.self
    }

    var playerLayer: AVPlayerLayer {
        layer as! AVPlayerLayer
    }
}

struct PiPVideoPlayerView: UIViewRepresentable {
    let player: AVPlayer
    let pipBridge: PiPControllerBridge
    var videoGravity: AVLayerVideoGravity = .resizeAspect

    func makeUIView(context: Context) -> PlayerLayerContainerView {
        let view = PlayerLayerContainerView()
        view.backgroundColor = .black
        view.playerLayer.videoGravity = videoGravity
        view.playerLayer.player = player
        pipBridge.attach(to: view.playerLayer)
        return view
    }

    func updateUIView(_ uiView: PlayerLayerContainerView, context: Context) {
        if uiView.playerLayer.player !== player {
            uiView.playerLayer.player = player
        }
        if uiView.playerLayer.videoGravity != videoGravity {
            uiView.playerLayer.videoGravity = videoGravity
        }
        pipBridge.attach(to: uiView.playerLayer)
    }
}
