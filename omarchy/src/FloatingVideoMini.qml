import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtMultimedia

// In-app draggable floating mini-player while navigated away from the video page.
Rectangle {
    id: floatingMiniPlayer
    property int pad: 8
    readonly property alias videoSink: miniVideoOutput.videoSink

    visible: backend.videoFloatingActive
    z: 5
    width: 240
    height: 135
    radius: pad
    color: "#000000"
    border.color: theme.accent
    border.width: 1
    clip: true

    property bool positioned: false
    function resetPosition() {
        if (!parent)
            return
        x = Math.max(18, parent.width - width - 24)
        y = Math.max(56, parent.height - height - 156)
        positioned = true
    }
    function clampPosition() {
        if (!parent || !positioned)
            return
        const maxX = Math.max(8, parent.width - width - 8)
        const maxY = Math.max(8, parent.height - height - 8)
        const clampedX = Math.max(8, Math.min(maxX, x))
        const clampedY = Math.max(8, Math.min(maxY, y))
        if (x !== clampedX)
            x = clampedX
        if (y !== clampedY)
            y = clampedY
    }
    Connections {
        target: floatingMiniPlayer.parent
        function onWidthChanged() { floatingMiniPlayer.clampPosition() }
        function onHeightChanged() { floatingMiniPlayer.clampPosition() }
    }
    onVisibleChanged: {
        if (visible && !positioned)
            resetPosition()
        else if (visible)
            clampPosition()
    }
    onXChanged: {
        if (!parent)
            return
        const maxX = Math.max(8, parent.width - width - 8)
        const clamped = Math.max(8, Math.min(maxX, x))
        if (x !== clamped)
            x = clamped
    }
    onYChanged: {
        if (!parent)
            return
        const maxY = Math.max(8, parent.height - height - 8)
        const clamped = Math.max(8, Math.min(maxY, y))
        if (y !== clamped)
            y = clamped
    }

    HoverHandler {
        id: miniHover
    }

    VideoOutput {
        id: miniVideoOutput
        anchors.fill: parent
        fillMode: VideoOutput.PreserveAspectFit
    }

    DragHandler {
        id: miniDrag
        target: floatingMiniPlayer
        xAxis.minimum: 8
        xAxis.maximum: parent ? Math.max(8, parent.width - floatingMiniPlayer.width - 8) : 8
        yAxis.minimum: 8
        yAxis.maximum: parent ? Math.max(8, parent.height - floatingMiniPlayer.height - 8) : 8
    }

    // Crisp bottom subtitle overlay.
    Rectangle {
        visible: backend.captionsEnabled && backend.activeCaptionText.length > 0
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: (miniHover.hovered || !backend.playing) ? 34 : 6
        width: Math.min(Math.max(16, floatingMiniPlayer.width - 12), miniCaptionText.contentWidth + 12)
        height: miniCaptionText.contentHeight + 6
        radius: 4
        color: "#cc000000"
        Text {
            id: miniCaptionText
            anchors.centerIn: parent
            width: Math.max(1, floatingMiniPlayer.width - 24)
            text: backend.activeCaptionText
            textFormat: Text.PlainText
            color: "#ffffff"
            font.pixelSize: 10
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WordWrap
        }
    }

    Rectangle {
        visible: miniHover.hovered || !backend.playing
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        height: 30
        color: "#cc0e0e10"
        RowLayout {
            anchors.fill: parent
            anchors.leftMargin: 6
            anchors.rightMargin: 4
            spacing: 2
            AbstractButton {
                id: miniPlayBtn
                hoverEnabled: true
                onClicked: backend.playPause()
                Layout.preferredWidth: 26
                Layout.preferredHeight: 24
                Accessible.name: backend.playing ? qsTr("Pause") : qsTr("Play")
                contentItem: Text {
                    text: backend.playing ? "❚❚" : "▶"
                    color: theme.accent
                    font.pixelSize: 12
                    horizontalAlignment: Text.AlignHCenter
                    verticalAlignment: Text.AlignVCenter
                }
                background: Rectangle {
                    color: miniPlayBtn.down ? "#33333c" : (miniPlayBtn.hovered ? "#24242b" : "transparent")
                    radius: 4
                }
            }
            Item { Layout.fillWidth: true }
            AbstractButton {
                id: miniExpandBtn
                hoverEnabled: true
                onClicked: backend.dockVideo()
                Layout.preferredWidth: miniExpandLabel.implicitWidth + 10
                Layout.preferredHeight: 24
                Accessible.name: qsTr("Expand video")
                contentItem: Text {
                    id: miniExpandLabel
                    text: qsTr("Expand")
                    color: "#f4f4f5"
                    font.pixelSize: 11
                    horizontalAlignment: Text.AlignHCenter
                    verticalAlignment: Text.AlignVCenter
                }
                background: Rectangle {
                    color: miniExpandBtn.down ? "#33333c" : (miniExpandBtn.hovered ? "#24242b" : "transparent")
                    radius: 4
                }
            }
            AbstractButton {
                id: miniPopBtn
                hoverEnabled: true
                onClicked: backend.popOutVideo()
                Layout.preferredWidth: miniPopLabel.implicitWidth + 10
                Layout.preferredHeight: 24
                Accessible.name: qsTr("Pop out video")
                contentItem: Text {
                    id: miniPopLabel
                    text: qsTr("Pop out")
                    color: "#f4f4f5"
                    font.pixelSize: 11
                    horizontalAlignment: Text.AlignHCenter
                    verticalAlignment: Text.AlignVCenter
                }
                background: Rectangle {
                    color: miniPopBtn.down ? "#33333c" : (miniPopBtn.hovered ? "#24242b" : "transparent")
                    radius: 4
                }
            }
            AbstractButton {
                id: miniCloseBtn
                hoverEnabled: true
                onClicked: backend.closeFloatingVideo()
                Layout.preferredWidth: 24
                Layout.preferredHeight: 24
                Accessible.name: qsTr("Close video")
                contentItem: Text {
                    text: "×"
                    color: "#d7d7de"
                    font.pixelSize: 15
                    horizontalAlignment: Text.AlignHCenter
                    verticalAlignment: Text.AlignVCenter
                }
                background: Rectangle {
                    color: miniCloseBtn.down ? "#33333c" : (miniCloseBtn.hovered ? "#24242b" : "transparent")
                    radius: 4
                }
            }
        }
    }
}
