import QtQuick
import QtQuick.Controls
import QtQuick.Controls.Material

// TextArea grows with its text and does not scroll, so a long note paints past
// the window. TextArea.flickable keeps the caret on screen while typing.
// On notes, Preview mode renders Markdown in a selectable read-only pane while
// preserving scroll position across Edit / Preview toggles.
Item {
    id: pane
    clip: true

    readonly property bool showingPreview: backend.page === "note" && backend.notePreview
    readonly property bool showingArticle: backend.page === "article"
    property alias cursorPosition: editor.cursorPosition
    property alias length: editor.length
    readonly property bool editorFocused: editor.activeFocus

    function focusEditor() {
        if (!showingPreview && !showingArticle)
            editor.forceActiveFocus()
    }

    onShowingPreviewChanged: {
        if (showingPreview) {
            previewScroller.contentY = previewScroller.clampedContentY(scroller.contentY)
        } else {
            scroller.contentY = scroller.clampedContentY(previewScroller.contentY)
            Qt.callLater(function() { editor.forceActiveFocus() })
        }
    }

    Flickable {
        id: scroller
        anchors.fill: parent
        visible: !pane.showingPreview && !pane.showingArticle
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        flickableDirection: Flickable.VerticalFlick

        // Qt's wheel handler on Wayland moves about one row per notch, and a
        // trackpad pixelDelta is left raw. Four desktop steps matches the list.
        function clampedContentY(y) {
            const top = originY
            const bottom = originY + Math.max(0, contentHeight - height)
            return Math.max(top, Math.min(bottom, y))
        }
        function wheelDistance(wheel) {
            const notch = Math.max(1, Application.styleHints.wheelScrollLines) * 24 * 3
            if (wheel.angleDelta && Math.abs(wheel.angleDelta.y) >= 120)
                return wheel.angleDelta.y / 120 * notch
            if (wheel.pixelDelta && wheel.pixelDelta.y !== 0)
                return wheel.pixelDelta.y * 3
            if (wheel.angleDelta && wheel.angleDelta.y !== 0)
                return wheel.angleDelta.y / 120 * notch
            return 0
        }
        onHeightChanged: editor.placeReading()
        onContentYChanged: {
            if (backend.page === "article" && !editor.placing && !editor.applying && editor.scrolledKey === backend.detailKey)
                progressTimer.restart()
        }

        function reportProgress() {
            if (backend.page !== "article" || editor.placing || editor.applying || editor.scrolledKey !== backend.detailKey)
                return
            const span = Math.max(0, editor.implicitHeight - scroller.height)
            if (span <= 0)
                return
            const fraction = Math.max(0, Math.min(1, (scroller.contentY - scroller.originY) / span))
            backend.saveReadingProgress(fraction)
        }

        Timer {
            id: progressTimer
            interval: 600
            repeat: false
            onTriggered: scroller.reportProgress()
        }

        MouseArea {
            anchors.fill: parent
            z: 10
            acceptedButtons: Qt.NoButton
            onWheel: wheel => {
                const dy = scroller.wheelDistance(wheel)
                if (dy !== 0) {
                    scroller.cancelFlick()
                    scroller.contentY = scroller.clampedContentY(scroller.contentY - dy)
                }
                wheel.accepted = true
            }
        }

        ScrollBar.vertical: ScrollBar {
            policy: ScrollBar.AsNeeded
        }

        TextArea.flickable: TextArea {
            id: editor
            wrapMode: TextArea.Wrap
            readOnly: backend.page === "article"
            color: win.skin.fg
            Material.accent: win.skin.accent
            placeholderText: backend.page === "note" ? qsTr("Write the note") : ""
            // Typing breaks a text: binding, so the next note would keep this text and
            // saveDetail would write it onto that note. The field is filled only when
            // the open document changes, and an article is scrolled to its saved place once.
            property string placedKey: ""
            property string scrolledKey: ""
            property bool applying: false
            property bool placing: false
            onActiveFocusChanged: backend.setComposing(activeFocus)
            onTextChanged: if (!applying && backend.page === "note" && activeFocus) backend.saveDetail(text)
            function showDocument() {
                const note = backend.page === "note"
                const article = backend.page === "article"
                if (!note && !article) {
                    progressTimer.stop()
                    placedKey = ""
                    scrolledKey = ""
                    return
                }
                const key = backend.detailKey
                const switched = key !== placedKey
                // A content-height signal during the fill would place, then this reset
                // would throw that place away. Clear first, and place after the fill.
                if (switched) {
                    progressTimer.stop()
                    scrolledKey = ""
                    scroller.contentY = 0
                    previewScroller.contentY = 0
                }
                if (!(note && activeFocus && key === placedKey)) {
                    if (text !== backend.detail) {
                        applying = true
                        text = backend.detail
                        applying = false
                    }
                    placedKey = key
                }
                if (article && scrolledKey !== key)
                    placeReading()
            }
            function placeReading() {
                if (placing || applying || backend.page !== "article" || scrolledKey === backend.detailKey || scroller.height <= 0)
                    return
                const span = Math.max(0, editor.implicitHeight - scroller.height)
                if (span <= 0)
                    return
                placing = true
                const y = span * backend.readingFraction
                // The caret follows the viewport. Leaving it at the top would scroll
                // the article back there the next time the text is laid out.
                const pos = positionAt(leftPadding + 1, y + topPadding + 1)
                if (pos >= 0 && cursorPosition !== pos)
                    cursorPosition = pos
                scroller.contentY = scroller.clampedContentY(y)
                scrolledKey = backend.detailKey
                placing = false
            }
            onContentHeightChanged: placeReading()
            Connections {
                target: backend
                function onChanged() { editor.showDocument() }
            }
            Component.onCompleted: showDocument()
        }
    }

    Flickable {
        id: previewScroller
        anchors.fill: parent
        visible: pane.showingPreview
        clip: true
        contentWidth: width
        contentHeight: previewText.implicitHeight + 24
        boundsBehavior: Flickable.StopAtBounds
        flickableDirection: Flickable.VerticalFlick

        function clampedContentY(y) {
            const top = originY
            const bottom = originY + Math.max(0, contentHeight - height)
            return Math.max(top, Math.min(bottom, y))
        }

        MouseArea {
            anchors.fill: parent
            z: 10
            acceptedButtons: Qt.NoButton
            onWheel: wheel => {
                const dy = scroller.wheelDistance(wheel)
                if (dy !== 0) {
                    previewScroller.cancelFlick()
                    previewScroller.contentY = previewScroller.clampedContentY(previewScroller.contentY - dy)
                }
                wheel.accepted = true
            }
        }

        ScrollBar.vertical: ScrollBar {
            policy: ScrollBar.AsNeeded
        }

        TextArea {
            id: previewText
            width: previewScroller.width - 12
            readOnly: true
            selectByMouse: true
            wrapMode: TextArea.Wrap
            textFormat: TextEdit.MarkdownText
            text: pane.showingPreview ? backend.detail : ""
            color: win.skin.fg
            Material.accent: win.skin.accent
            background: Item {}
            onLinkActivated: link => backend.openExternalUrl(link)
        }
    }

    Flickable {
        id: articleScroller
        anchors.fill: parent
        visible: pane.showingArticle
        clip: true
        contentWidth: width
        contentHeight: articleText.implicitHeight + 24
        boundsBehavior: Flickable.StopAtBounds
        flickableDirection: Flickable.VerticalFlick

        property string placedKey: ""
        property string scrolledKey: ""
        property bool placing: false

        function clampedContentY(y) {
            const top = originY
            const bottom = originY + Math.max(0, contentHeight - height)
            return Math.max(top, Math.min(bottom, y))
        }

        function reportProgress() {
            if (!pane.showingArticle || placing || scrolledKey !== backend.detailKey)
                return
            const span = Math.max(0, articleText.implicitHeight - articleScroller.height)
            if (span <= 0)
                return
            const fraction = Math.max(0, Math.min(1, (articleScroller.contentY - articleScroller.originY) / span))
            backend.saveReadingProgress(fraction)
        }

        function placeReading() {
            if (placing || !pane.showingArticle || scrolledKey === backend.detailKey || articleScroller.height <= 0)
                return
            const span = Math.max(0, articleText.implicitHeight - articleScroller.height)
            if (span <= 0)
                return
            placing = true
            articleScroller.contentY = articleScroller.clampedContentY(span * backend.readingFraction)
            scrolledKey = backend.detailKey
            placing = false
        }

        function syncArticle() {
            if (!pane.showingArticle) {
                articleProgressTimer.stop()
                placedKey = ""
                scrolledKey = ""
                return
            }
            const key = backend.detailKey
            if (key !== placedKey) {
                articleProgressTimer.stop()
                scrolledKey = ""
                articleScroller.contentY = 0
                placedKey = key
            }
            articleText.text = backend.articleHtml(String(win.skin.accent))
            if (scrolledKey !== key)
                placeReading()
        }

        onHeightChanged: placeReading()
        onContentYChanged: {
            if (pane.showingArticle && !placing && scrolledKey === backend.detailKey)
                articleProgressTimer.restart()
        }

        Timer {
            id: articleProgressTimer
            interval: 600
            repeat: false
            onTriggered: articleScroller.reportProgress()
        }

        MouseArea {
            anchors.fill: parent
            z: 10
            acceptedButtons: Qt.NoButton
            onWheel: wheel => {
                const dy = scroller.wheelDistance(wheel)
                if (dy !== 0) {
                    articleScroller.cancelFlick()
                    articleScroller.contentY = articleScroller.clampedContentY(articleScroller.contentY - dy)
                }
                wheel.accepted = true
            }
        }

        ScrollBar.vertical: ScrollBar {
            policy: ScrollBar.AsNeeded
        }

        TextArea {
            id: articleText
            width: articleScroller.width - 12
            readOnly: true
            selectByMouse: true
            wrapMode: TextArea.Wrap
            textFormat: TextEdit.RichText
            color: win.skin.fg
            Material.accent: win.skin.accent
            background: Item {}
            onImplicitHeightChanged: articleScroller.placeReading()
            onLinkActivated: link => backend.openArticleLinkPreview(link)
            Connections {
                target: backend
                function onChanged() { articleScroller.syncArticle() }
            }
            Component.onCompleted: articleScroller.syncArticle()
        }
    }
}
