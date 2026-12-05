import QtQuick
import QtQuick.Controls
import QtQuick.Controls.Material
import QtQuick.Layouts
import QtMultimedia

ColumnLayout {
    id: videoPane
    property int pad: 8
    readonly property alias videoSink: videoOutput.videoSink

    spacing: 8

    // Video toolbar: quality, CC / caption tracks, subscribe, download/offline, audio-only, pop-out.
    Flow {
        Layout.fillWidth: true
        spacing: 4

        AbstractButton {
            id: qualityButton
            visible: backend.videoQualities.length > 0
            hoverEnabled: true
            onClicked: qualityMenu.open()
            width: qualityLabel.implicitWidth + 16
            height: 30
            Accessible.name: qsTr("Video quality")
            contentItem: Text {
                id: qualityLabel
                text: backend.videoQuality.length > 0 ? backend.videoQuality : qsTr("Quality")
                color: theme.accent
                font.pixelSize: 13
                horizontalAlignment: Text.AlignHCenter
                verticalAlignment: Text.AlignVCenter
            }
            background: Rectangle {
                color: qualityButton.down ? "#2a2a30" : (qualityButton.hovered ? "#1c1c22" : "#16161a")
                radius: Math.min(4, theme.radius)
            }
            Menu {
                id: qualityMenu
                y: qualityButton.height
                Repeater {
                    model: backend.videoQualities
                    MenuItem {
                        required property var modelData
                        text: modelData.label
                        highlighted: backend.videoQuality === modelData.label
                        onTriggered: backend.selectVideoQuality(modelData.label)
                    }
                }
            }
        }

        AbstractButton {
            id: ccButton
            hoverEnabled: true
            onClicked: backend.toggleCaptions()
            width: ccLabel.implicitWidth + 16
            height: 30
            Accessible.name: qsTr("Closed captions")
            contentItem: Text {
                id: ccLabel
                text: backend.videoCaptionLang.length > 0 && backend.captionsEnabled
                      ? "CC (" + backend.videoCaptionLang + ")"
                      : "CC"
                color: backend.captionsEnabled ? theme.accent : "#d7d7de"
                font.pixelSize: 13
                font.bold: backend.captionsEnabled
                horizontalAlignment: Text.AlignHCenter
                verticalAlignment: Text.AlignVCenter
            }
            background: Rectangle {
                color: ccButton.down ? "#2a2a30" : (ccButton.hovered ? "#1c1c22" : "#16161a")
                radius: Math.min(4, theme.radius)
            }
            ToolTip.visible: ccButton.hovered
            ToolTip.text: qsTr("Toggle closed captions")
            ToolTip.delay: 400
        }

        AbstractButton {
            id: ccTrackButton
            visible: backend.videoCaptionTracks.length > 1
            hoverEnabled: true
            onClicked: ccMenu.open()
            width: ccTrackLabel.implicitWidth + 14
            height: 30
            Accessible.name: qsTr("Caption track")
            contentItem: Text {
                id: ccTrackLabel
                text: qsTr("Subtitles ▾")
                color: "#d7d7de"
                font.pixelSize: 12
                horizontalAlignment: Text.AlignHCenter
                verticalAlignment: Text.AlignVCenter
            }
            background: Rectangle {
                color: ccTrackButton.down ? "#2a2a30" : (ccTrackButton.hovered ? "#1c1c22" : "#16161a")
                radius: Math.min(4, theme.radius)
            }
            Menu {
                id: ccMenu
                y: ccTrackButton.height
                Repeater {
                    model: backend.videoCaptionTracks
                    MenuItem {
                        required property var modelData
                        text: modelData.name
                        highlighted: backend.captionsEnabled && backend.videoCaptionLang === modelData.languageCode
                        onTriggered: backend.selectCaptionTrack(modelData.languageCode)
                    }
                }
            }
        }

        AbstractButton {
            id: subscribeButton
            visible: backend.videoChannelId.length > 0
            hoverEnabled: true
            onClicked: backend.subscribeCurrentChannel()
            width: subscribeLabel.implicitWidth + 16
            height: 30
            Accessible.name: backend.videoChannelSubscribed ? qsTr("Subscribed") : qsTr("Subscribe")
            contentItem: Text {
                id: subscribeLabel
                text: backend.videoChannelSubscribed ? qsTr("Subscribed") : qsTr("Subscribe")
                color: backend.videoChannelSubscribed ? theme.accent : "#d7d7de"
                font.pixelSize: 13
                horizontalAlignment: Text.AlignHCenter
                verticalAlignment: Text.AlignVCenter
            }
            background: Rectangle {
                color: subscribeButton.down ? "#2a2a30" : (subscribeButton.hovered ? "#1c1c22" : "#16161a")
                radius: Math.min(4, theme.radius)
            }
        }

        AbstractButton {
            id: downloadButton
            hoverEnabled: true
            enabled: !backend.videoDownloading
            onClicked: backend.videoDownloaded ? backend.deleteDownloadedVideo(backend.detailKey.replace("video:", "")) : backend.downloadCurrentVideo()
            width: downloadLabel.implicitWidth + 16
            height: 30
            Accessible.name: backend.videoDownloaded ? qsTr("Remove offline") : qsTr("Download")
            contentItem: Text {
                id: downloadLabel
                text: backend.videoDownloading
                      ? qsTr("Downloading…")
                      : (backend.videoDownloaded ? qsTr("Offline ✓") : qsTr("Download"))
                color: backend.videoDownloaded ? theme.accent : "#d7d7de"
                font.pixelSize: 13
                horizontalAlignment: Text.AlignHCenter
                verticalAlignment: Text.AlignVCenter
            }
            background: Rectangle {
                color: downloadButton.down ? "#2a2a30" : (downloadButton.hovered ? "#1c1c22" : "#16161a")
                radius: Math.min(4, theme.radius)
            }
            ToolTip.visible: downloadButton.hovered
            ToolTip.text: backend.videoDownloaded ? qsTr("Click to remove offline file") : qsTr("Save video for offline playback")
            ToolTip.delay: 400
        }

        AbstractButton {
            id: videoAudioToggle
            hoverEnabled: true
            onClicked: backend.toggleVideoAudioOnly()
            width: videoAudioToggleLabel.implicitWidth + 16
            height: 30
            Accessible.name: backend.videoAudioOnly ? qsTr("Show video") : qsTr("Audio only")
            contentItem: Text {
                id: videoAudioToggleLabel
                text: backend.videoAudioOnly ? qsTr("Video") : qsTr("Audio only")
                color: "#d7d7de"
                font.pixelSize: 13
                horizontalAlignment: Text.AlignHCenter
                verticalAlignment: Text.AlignVCenter
            }
            background: Rectangle {
                color: videoAudioToggle.down ? "#2a2a30" : (videoAudioToggle.hovered ? "#1c1c22" : "#16161a")
                radius: Math.min(4, theme.radius)
            }
        }

        AbstractButton {
            id: popOutButton
            visible: !backend.videoAudioOnly
            hoverEnabled: true
            onClicked: backend.videoPoppedOut ? backend.dockVideo() : backend.popOutVideo()
            width: popOutLabel.implicitWidth + 16
            height: 30
            Accessible.name: backend.videoPoppedOut ? qsTr("Dock video") : qsTr("Pop out video")
            contentItem: Text {
                id: popOutLabel
                text: backend.videoPoppedOut ? qsTr("Dock") : qsTr("Pop out")
                color: "#d7d7de"
                font.pixelSize: 13
                horizontalAlignment: Text.AlignHCenter
                verticalAlignment: Text.AlignVCenter
            }
            background: Rectangle {
                color: popOutButton.down ? "#2a2a30" : (popOutButton.hovered ? "#1c1c22" : "#16161a")
                radius: Math.min(4, theme.radius)
            }
        }
    }

    // Inline video surface + subtitle overlay.
    Rectangle {
        Layout.fillWidth: true
        Layout.fillHeight: true
        radius: videoPane.pad
        color: "#000000"
        clip: true

        VideoOutput {
            id: videoOutput
            anchors.fill: parent
            visible: backend.videoVisible
            fillMode: VideoOutput.PreserveAspectFit
        }

        Column {
            anchors.centerIn: parent
            width: parent.width - 32
            spacing: 10
            visible: !backend.videoVisible
            Label {
                width: parent.width
                text: backend.videoPoppedOut
                      ? qsTr("Playing in pop-out window")
                      : (backend.nowPlaying.length > 0 ? backend.nowPlaying : qsTr("Audio only"))
                color: "#9a9aa3"
                wrapMode: Text.WordWrap
                horizontalAlignment: Text.AlignHCenter
            }
            Button {
                visible: backend.videoPoppedOut
                anchors.horizontalCenter: parent.horizontalCenter
                text: qsTr("Dock")
                Material.accent: theme.accent
                onClicked: backend.dockVideo()
            }
        }

        MouseArea {
            anchors.fill: parent
            enabled: !backend.videoPoppedOut
            onClicked: backend.playPause()
        }

        // Crisp subtitle overlay at the bottom of the inline player.
        Rectangle {
            visible: backend.videoVisible && backend.captionsEnabled && backend.activeCaptionText.length > 0
            anchors.horizontalCenter: parent.horizontalCenter
            anchors.bottom: parent.bottom
            anchors.bottomMargin: 16
            width: Math.min(parent.width - 32, inlineCaptionText.implicitWidth + 24)
            height: inlineCaptionText.implicitHeight + 14
            radius: 6
            color: "#d9000000"
            Text {
                id: inlineCaptionText
                anchors.centerIn: parent
                width: Math.min(parent.parent.width - 56, implicitWidth)
                text: backend.activeCaptionText
                color: "#ffffff"
                font.pixelSize: 16
                font.weight: Font.Medium
                horizontalAlignment: Text.AlignHCenter
                wrapMode: Text.WordWrap
            }
        }
    }

    // Horizontal clickable chapter chips.
    ListView {
        visible: backend.videoChapters.length > 0
        Layout.fillWidth: true
        Layout.preferredHeight: 34
        orientation: ListView.Horizontal
        spacing: 6
        clip: true
        model: backend.videoChapters
        delegate: AbstractButton {
            id: chapterChip
            required property var modelData
            hoverEnabled: true
            height: 30
            width: chapterLabel.implicitWidth + 16
            onClicked: backend.seekToMs(modelData.startMs)
            contentItem: Text {
                id: chapterLabel
                text: chapterChip.modelData.timeLabel + "  " + chapterChip.modelData.title
                color: "#d7d7de"
                font.pixelSize: 12
                horizontalAlignment: Text.AlignHCenter
                verticalAlignment: Text.AlignVCenter
            }
            background: Rectangle {
                color: chapterChip.down ? "#2a2a30" : (chapterChip.hovered ? "#222228" : "#16161a")
                radius: Math.min(4, theme.radius)
            }
        }
    }
}
