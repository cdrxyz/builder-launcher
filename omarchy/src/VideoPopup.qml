import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtMultimedia

Window {
    id: popupWin
    width: 420
    height: 236
    minimumWidth: 240
    minimumHeight: 135
    visible: backend.videoPoppedOut
    title: "Builder Launcher — Video"
    color: "#000000"
    flags: Qt.Window | Qt.WindowStaysOnTopHint | Qt.FramelessWindowHint

    readonly property alias videoSink: popupVideoOutput.videoSink

    onClosing: function(close) {
        close.accepted = false
        backend.dockVideo()
    }

    Item {
        id: root
        anchors.fill: parent

        HoverHandler {
            id: rootHover
        }

        VideoOutput {
            id: popupVideoOutput
            anchors.fill: parent
            fillMode: VideoOutput.PreserveAspectFit
        }

        DragHandler {
            target: null
            onActiveChanged: {
                if (active)
                    popupWin.startSystemMove()
            }
        }

        TapHandler {
            onTapped: backend.playPause()
        }

        Rectangle {
            visible: rootHover.hovered || !backend.playing
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.top: parent.top
            height: 32
            color: "#b30e0e10"

            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 8
                anchors.rightMargin: 6
                spacing: 4

                Label {
                    text: backend.nowPlaying
                    textFormat: Text.PlainText
                    color: "#f4f4f5"
                    font.pixelSize: 12
                    elide: Text.ElideRight
                    Layout.fillWidth: true
                }

                AbstractButton {
                    id: dockBtn
                    hoverEnabled: true
                    onClicked: backend.dockVideo()
                    Layout.preferredWidth: dockLabel.implicitWidth + 12
                    Layout.preferredHeight: 24
                    Accessible.name: qsTr("Dock video")
                    contentItem: Text {
                        id: dockLabel
                        text: qsTr("Dock")
                        color: "#f4f4f5"
                        font.pixelSize: 11
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: dockBtn.down ? "#33333c" : (dockBtn.hovered ? "#26262e" : "transparent")
                        radius: 4
                    }
                    ToolTip.visible: dockBtn.hovered
                    ToolTip.text: qsTr("Dock back into window")
                    ToolTip.delay: 400
                }

                AbstractButton {
                    id: closeBtn
                    hoverEnabled: true
                    onClicked: backend.closeFloatingVideo()
                    Layout.preferredWidth: 24
                    Layout.preferredHeight: 24
                    Accessible.name: qsTr("Close video")
                    contentItem: Text {
                        text: "×"
                        color: "#d7d7de"
                        font.pixelSize: 16
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: closeBtn.down ? "#33333c" : (closeBtn.hovered ? "#26262e" : "transparent")
                        radius: 4
                    }
                    ToolTip.visible: closeBtn.hovered
                    ToolTip.text: qsTr("Close video")
                    ToolTip.delay: 400
                }
            }
        }

        // Crisp subtitle overlay at the bottom of the pop-out window.
        Rectangle {
            visible: backend.captionsEnabled && backend.activeCaptionText.length > 0
            anchors.horizontalCenter: parent.horizontalCenter
            anchors.bottom: parent.bottom
            anchors.bottomMargin: (rootHover.hovered || !backend.playing) ? 44 : 12
            width: Math.min(Math.max(24, root.width - 24), popupCaptionText.contentWidth + 18)
            height: popupCaptionText.contentHeight + 10
            radius: 5
            color: "#d9000000"
            Text {
                id: popupCaptionText
                anchors.centerIn: parent
                width: Math.max(1, root.width - 42)
                text: backend.activeCaptionText
                textFormat: Text.PlainText
                color: "#ffffff"
                font.pixelSize: 13
                font.weight: Font.Medium
                horizontalAlignment: Text.AlignHCenter
                wrapMode: Text.WordWrap
            }
        }

        Rectangle {
            visible: rootHover.hovered || !backend.playing
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            height: 36
            color: "#b30e0e10"

            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 8
                anchors.rightMargin: 18
                spacing: 6

                AbstractButton {
                    id: backBtn
                    hoverEnabled: true
                    onClicked: backend.skipPlayback(-15000)
                    Layout.preferredWidth: 34
                    Layout.preferredHeight: 26
                    Accessible.name: qsTr("Back 15 seconds")
                    contentItem: Text {
                        text: "-15s"
                        color: "#d7d7de"
                        font.pixelSize: 11
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: backBtn.down ? "#33333c" : (backBtn.hovered ? "#26262e" : "transparent")
                        radius: 4
                    }
                }

                AbstractButton {
                    id: playBtn
                    hoverEnabled: true
                    onClicked: backend.playPause()
                    Layout.preferredWidth: 28
                    Layout.preferredHeight: 26
                    Accessible.name: backend.playing ? qsTr("Pause") : qsTr("Play")
                    contentItem: Text {
                        text: backend.playing ? "❚❚" : "▶"
                        color: theme.accent
                        font.pixelSize: 13
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: playBtn.down ? "#33333c" : (playBtn.hovered ? "#26262e" : "transparent")
                        radius: 4
                    }
                }

                AbstractButton {
                    id: fwdBtn
                    hoverEnabled: true
                    onClicked: backend.skipPlayback(30000)
                    Layout.preferredWidth: 36
                    Layout.preferredHeight: 26
                    Accessible.name: qsTr("Forward 30 seconds")
                    contentItem: Text {
                        text: "+30s"
                        color: "#d7d7de"
                        font.pixelSize: 11
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: fwdBtn.down ? "#33333c" : (fwdBtn.hovered ? "#26262e" : "transparent")
                        radius: 4
                    }
                }

                Item { Layout.fillWidth: true }

                AbstractButton {
                    id: ccBtn
                    hoverEnabled: true
                    onClicked: backend.toggleCaptions()
                    Layout.preferredWidth: 30
                    Layout.preferredHeight: 26
                    Accessible.name: qsTr("Closed captions")
                    contentItem: Text {
                        text: "CC"
                        color: backend.captionsEnabled ? theme.accent : "#d7d7de"
                        font.pixelSize: 11
                        font.bold: backend.captionsEnabled
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: ccBtn.down ? "#33333c" : (ccBtn.hovered ? "#26262e" : "transparent")
                        radius: 4
                    }
                    ToolTip.visible: ccBtn.hovered
                    ToolTip.text: qsTr("Toggle closed captions")
                    ToolTip.delay: 400
                }

                Label {
                    text: backend.positionLabel
                    color: "#d7d7de"
                    font.pixelSize: 11
                }
            }
        }

        // Bottom-right resize handle for frameless window.
        MouseArea {
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            width: 16
            height: 16
            cursorShape: Qt.SizeFDiagCursor
            onPressed: popupWin.startSystemResize(Qt.RightEdge | Qt.BottomEdge)
        }
    }
}
