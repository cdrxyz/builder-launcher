import QtQuick
import QtQuick.Controls
import QtQuick.Controls.Material
import QtQuick.Layouts

Flickable {
    id: scroller
    clip: true
    contentWidth: width
    contentHeight: form.implicitHeight + 16
    boundsBehavior: Flickable.StopAtBounds
    flickableDirection: Flickable.VerticalFlick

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

    function themeDescription(id) {
        if (id === "PLAIN")
            return qsTr("Minimal OS (Minimal Phone 2). Peek widget, 24-dot activity bar, coral accent.")
        if (id === "MATERIAL")
            return qsTr("Android Material 3. Tonal cards, pill search, segmented buttons.")
        if (id === "IOS")
            return qsTr("Apple iOS. Large titles, inset grouped cards, segmented controls.")
        return qsTr("Terminal UI. Monospace, green on black.")
    }

    function speedLabel(rate) {
        const s = Number(rate).toFixed(2).replace(/0+$/, "").replace(/\.$/, "")
        return s + "×"
    }

    Timer {
        id: weatherSearchDebounce
        interval: 350
        repeat: false
        onTriggered: {
            const q = place.text.trim()
            if (q.length === 0 || q.length >= 2)
                backend.searchWeatherPlaces(q)
        }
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

    ColumnLayout {
        id: form
        width: scroller.width - 12
        spacing: 8
        Label { text: qsTr("Appearance"); color: win.skin.muted }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Theme"); color: win.skin.muted }
            Flow {
                Layout.fillWidth: true
                spacing: 6
                Repeater {
                    model: [
                        { id: "CYBERPUNK", label: qsTr("Cyberpunk") },
                        { id: "PLAIN", label: qsTr("Minimal") },
                        { id: "MATERIAL", label: qsTr("Material") },
                        { id: "IOS", label: qsTr("iOS") }
                    ]
                    Button {
                        required property var modelData
                        text: modelData.label
                        highlighted: backend.uiTheme === modelData.id
                        Material.accent: win.skin.accent
                        onClicked: backend.setUiTheme(modelData.id)
                    }
                }
            }
        }
        Label {
            text: scroller.themeDescription(backend.uiTheme)
            wrapMode: Text.WordWrap
            color: win.skin.muted
            Layout.fillWidth: true
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Tone"); color: win.skin.muted }
            Button {
                text: qsTr("Dark")
                highlighted: backend.uiTone !== "LIGHT"
                Material.accent: win.skin.accent
                onClicked: backend.setUiTone("DARK")
            }
            Button {
                text: qsTr("Light")
                highlighted: backend.uiTone === "LIGHT"
                Material.accent: win.skin.accent
                onClicked: backend.setUiTone("LIGHT")
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Accent color"); color: win.skin.muted }
            TextField {
                id: accentField
                property string savedVal: backend.accentHex
                placeholderText: qsTr("#RRGGBB (blank for theme default)")
                text: savedVal
                Material.accent: win.skin.accent
                Layout.fillWidth: true
                onSavedValChanged: if (!activeFocus) text = savedVal
                onAccepted: backend.setAccentHex(text)
            }
            Button {
                text: qsTr("Save")
                Material.accent: win.skin.accent
                onClicked: backend.setAccentHex(accentField.text)
            }
            Button {
                text: qsTr("Reset")
                visible: backend.accentHex.length > 0
                onClicked: {
                    accentField.text = ""
                    backend.setAccentHex("")
                }
            }
        }
        Flow {
            Layout.fillWidth: true
            spacing: 6
            Button {
                text: qsTr("Default")
                highlighted: backend.accentHex.length === 0
                Material.accent: win.skin.accent
                onClicked: {
                    accentField.text = ""
                    backend.setAccentHex("")
                }
            }
            Repeater {
                model: ["#00FF66", "#F05232", "#B7C9A8", "#6750A4", "#0A84FF", "#F59E0B", "#EC4899"]
                AbstractButton {
                    id: swatchBtn
                    required property string modelData
                    readonly property bool active: backend.accentHex.toUpperCase() === modelData
                    implicitWidth: 28
                    implicitHeight: 28
                    hoverEnabled: true
                    Accessible.name: modelData
                    onClicked: {
                        accentField.text = modelData
                        backend.setAccentHex(modelData)
                    }
                    contentItem: Item {
                        Rectangle {
                            anchors.centerIn: parent
                            width: swatchBtn.active ? 26 : 22
                            height: swatchBtn.active ? 26 : 22
                            radius: width / 2
                            color: swatchBtn.modelData
                            border.width: swatchBtn.active ? 2 : 1
                            border.color: swatchBtn.active ? win.skin.fg : win.skin.line
                        }
                    }
                    ToolTip.visible: swatchBtn.hovered
                    ToolTip.text: swatchBtn.modelData
                    ToolTip.delay: 300
                }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Clock face"); color: win.skin.muted }
            Button {
                text: qsTr("Analog")
                highlighted: backend.clockFace !== "DIGITAL"
                Material.accent: win.skin.accent
                onClicked: backend.setClockFace("ANALOG")
            }
            Button {
                text: qsTr("Digital")
                highlighted: backend.clockFace === "DIGITAL"
                Material.accent: win.skin.accent
                onClicked: backend.setClockFace("DIGITAL")
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Home tasks"); color: win.skin.muted }
            Flow {
                Layout.fillWidth: true
                spacing: 6
                Repeater {
                    model: [0, 1, 2, 3, 4, 5]
                    Button {
                        required property int modelData
                        text: modelData.toString()
                        highlighted: backend.homeTodoCount === modelData
                        Material.accent: win.skin.accent
                        onClicked: backend.setHomeTodoCount(modelData)
                    }
                }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Language"); color: win.skin.muted }
            Flow {
                Layout.fillWidth: true
                spacing: 6
                Repeater {
                    model: [
                        { id: "", label: qsTr("System") },
                        { id: "en", label: qsTr("English") },
                        { id: "da", label: qsTr("Dansk") }
                    ]
                    Button {
                        required property var modelData
                        text: modelData.label
                        highlighted: translator.languageOverride === modelData.id
                        Material.accent: win.skin.accent
                        onClicked: translator.setLanguageOverride(modelData.id)
                    }
                }
            }
        }

        Label { text: qsTr("Account"); color: win.skin.muted; Layout.topMargin: 4 }
        Label {
            text: backend.syncLabel
            color: win.skin.muted
            wrapMode: Text.WordWrap
            Layout.fillWidth: true
        }
        TextField {
            id: email
            property string accountEmail: backend.email
            placeholderText: qsTr("Email")
            text: accountEmail
            Material.accent: win.skin.accent
            Layout.fillWidth: true
            onAccountEmailChanged: if (!activeFocus) text = accountEmail
        }
        TextField {
            id: password
            placeholderText: qsTr("Password")
            echoMode: TextInput.Password
            Material.accent: win.skin.accent
            Layout.fillWidth: true
            onAccepted: if (!backend.syncing) backend.signIn(email.text, password.text)
        }
        TextField {
            id: code
            placeholderText: qsTr("Invite code")
            Material.accent: win.skin.accent
            Layout.fillWidth: true
            onAccepted: if (!backend.syncing) (backend.signupOpens(code.text) ? backend.signUp(email.text, password.text, code.text) : backend.joinWaitlist(email.text))
        }
        Flow {
            Layout.fillWidth: true
            spacing: 8
            Button {
                text: qsTr("Sign in")
                enabled: !backend.syncing
                Material.accent: win.skin.accent
                onClicked: backend.signIn(email.text, password.text)
            }
            Button {
                text: qsTr("Sign out")
                visible: backend.signedIn
                enabled: !backend.syncing
                onClicked: backend.signOut()
            }
            Button {
                text: backend.signupOpens(code.text) ? qsTr("Create account") : qsTr("Join waitlist")
                visible: !backend.signedIn
                enabled: !backend.syncing
                onClicked: backend.signupOpens(code.text) ? backend.signUp(email.text, password.text, code.text) : backend.joinWaitlist(email.text)
            }
            Button {
                text: qsTr("Sync down")
                enabled: !backend.syncing
                onClicked: backend.pull()
            }
            Button {
                text: qsTr("Sync up")
                enabled: !backend.syncing
                onClicked: backend.push()
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Auto-sync"); color: win.skin.muted }
            Flow {
                Layout.fillWidth: true
                spacing: 6
                Repeater {
                    model: [
                        { id: "off", label: qsTr("Off") },
                        { id: "save", label: qsTr("On save") },
                        { id: "5m", label: qsTr("5 min") },
                        { id: "30s", label: qsTr("30 sec") }
                    ]
                    Button {
                        required property var modelData
                        text: modelData.label
                        highlighted: backend.autoSyncMode === modelData.id
                        Material.accent: win.skin.accent
                        onClicked: backend.setAutoSyncMode(modelData.id)
                    }
                }
            }
        }

        Label { text: qsTr("AI"); color: win.skin.muted; Layout.topMargin: 4 }
        Label {
            text: backend.aiAccessStatus
            color: win.skin.muted
            wrapMode: Text.WordWrap
            Layout.fillWidth: true
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Provider"); color: win.skin.muted }
            ComboBox {
                id: providerCombo
                property string savedProvider: backend.aiProvider
                model: ["XAI", "OPENAI", "ANTHROPIC", "GEMINI", "NOUS", "GROQ", "OPENROUTER", "DEEPSEEK", "MISTRAL", "HERMES", "OLLAMA", "LMSTUDIO", "GENERIC"]
                currentIndex: Math.max(0, model.indexOf(savedProvider))
                Material.accent: win.skin.accent
                Layout.fillWidth: true
                onActivated: backend.setAiProvider(currentText)
                onSavedProviderChanged: {
                    const idx = model.indexOf(savedProvider)
                    if (idx >= 0 && currentIndex !== idx)
                        currentIndex = idx
                }
            }
        }
        RowLayout {
            visible: backend.aiProvider !== "HERMES"
            Layout.fillWidth: true
            spacing: 8
            TextField {
                id: aiModelField
                property string savedVal: backend.aiModel
                placeholderText: qsTr("Model (optional)")
                text: savedVal
                Material.accent: win.skin.accent
                Layout.fillWidth: true
                onSavedValChanged: if (!activeFocus) text = savedVal
                onAccepted: backend.setAiModel(text)
            }
            Button {
                text: qsTr("Save")
                Material.accent: win.skin.accent
                onClicked: backend.setAiModel(aiModelField.text)
            }
        }
        ColumnLayout {
            id: hermesModelPicker
            visible: backend.aiProvider === "HERMES"
            Layout.fillWidth: true
            spacing: 6
            property bool dropdownOpen: false
            property string searchQuery: ""
            property var filteredGroups: []
            onDropdownOpenChanged: {
                if (dropdownOpen)
                    filteredGroups = backend.filteredHermesModels(searchQuery)
            }
            Connections {
                target: backend
                function onChanged() {
                    if (backend.page === "settings" && hermesModelPicker.dropdownOpen)
                        hermesModelPicker.filteredGroups = backend.filteredHermesModels(hermesModelPicker.searchQuery)
                }
            }
            RowLayout {
                Layout.fillWidth: true
                spacing: 8
                Label { text: qsTr("Model"); color: win.skin.muted; Layout.fillWidth: true }
                Button {
                    text: backend.hermesModelsLoading ? qsTr("Loading…") : qsTr("Refresh models")
                    enabled: !backend.hermesModelsLoading
                    onClicked: {
                        backend.setHermesUrls(hermesWebField.text, hermesBaseField.text)
                        backend.fetchHermesModels()
                    }
                }
            }
            Button {
                Layout.fillWidth: true
                text: backend.hermesModelLabel + (hermesModelPicker.dropdownOpen ? "  ▴" : "  ▾")
                onClicked: {
                    hermesModelPicker.dropdownOpen = !hermesModelPicker.dropdownOpen
                    if (hermesModelPicker.dropdownOpen) {
                        if (backend.hermesModelGroups.length === 0 && !backend.hermesModelsLoading)
                            backend.fetchHermesModels()
                        hermesModelSearch.forceActiveFocus()
                    }
                }
            }
            Rectangle {
                visible: hermesModelPicker.dropdownOpen
                Layout.fillWidth: true
                implicitHeight: Math.min(300, modelDropdownCol.implicitHeight + 16)
                color: win.skin.surface
                border.color: win.skin.line
                border.width: 1
                radius: Math.min(6, win.skin.cardRadius)
                ColumnLayout {
                    id: modelDropdownCol
                    anchors.fill: parent
                    anchors.margins: 8
                    spacing: 6
                    TextField {
                        id: hermesModelSearch
                        Layout.fillWidth: true
                        placeholderText: qsTr("Search models or providers…")
                        Material.accent: win.skin.accent
                        onTextChanged: {
                            hermesModelPicker.searchQuery = text
                            hermesModelPicker.filteredGroups = backend.filteredHermesModels(text)
                        }
                        onAccepted: {
                            const q = text.trim()
                            if (q.length > 0) {
                                backend.setAiModel(q)
                                hermesModelPicker.dropdownOpen = false
                                text = ""
                            }
                        }
                    }
                    Flickable {
                        Layout.fillWidth: true
                        Layout.fillHeight: true
                        Layout.preferredHeight: Math.min(230, modelGroupsCol.implicitHeight)
                        contentWidth: width
                        contentHeight: modelGroupsCol.implicitHeight
                        clip: true
                        ColumnLayout {
                            id: modelGroupsCol
                            width: parent.width
                            spacing: 4
                            ItemDelegate {
                                visible: hermesModelPicker.searchQuery.trim().length === 0 ||
                                         "default server default".indexOf(hermesModelPicker.searchQuery.trim().toLowerCase()) >= 0
                                Layout.fillWidth: true
                                text: backend.hermesDefaultModel.length > 0
                                      ? qsTr("Server default (%1)").arg(backend.hermesDefaultModel)
                                      : qsTr("Server default")
                                highlighted: backend.aiModel.trim().length === 0 || backend.aiModel.trim().toLowerCase() === "default"
                                onClicked: {
                                    backend.setAiModel("")
                                    hermesModelPicker.dropdownOpen = false
                                    hermesModelSearch.text = ""
                                }
                            }
                            Repeater {
                                model: hermesModelPicker.filteredGroups
                                ColumnLayout {
                                    required property var modelData
                                    Layout.fillWidth: true
                                    spacing: 2
                                    Label {
                                        text: String(modelData.name || "").toUpperCase()
                                        color: win.skin.muted
                                        font.pixelSize: 11
                                        font.bold: true
                                        Layout.topMargin: 6
                                        Layout.leftMargin: 6
                                    }
                                    Repeater {
                                        model: modelData.models || []
                                        ItemDelegate {
                                            required property var modelData
                                            Layout.fillWidth: true
                                            text: modelData.bareId && modelData.bareId !== modelData.name
                                                  ? modelData.name + "  (" + modelData.bareId + ")"
                                                  : modelData.name
                                            highlighted: backend.aiModel === modelData.value || backend.aiModel === modelData.bareId
                                            onClicked: {
                                                backend.setAiModel(modelData.value)
                                                hermesModelPicker.dropdownOpen = false
                                                hermesModelSearch.text = ""
                                            }
                                        }
                                    }
                                }
                            }
                            ItemDelegate {
                                visible: hermesModelPicker.searchQuery.trim().length > 0
                                Layout.fillWidth: true
                                text: qsTr("Use custom model \"%1\"").arg(hermesModelPicker.searchQuery.trim())
                                onClicked: {
                                    backend.setAiModel(hermesModelPicker.searchQuery.trim())
                                    hermesModelPicker.dropdownOpen = false
                                    hermesModelSearch.text = ""
                                }
                            }
                        }
                    }
                }
            }
            Label {
                visible: backend.hermesModelsStatus.length > 0
                text: backend.hermesModelsStatus
                color: win.skin.muted
                font.pixelSize: 12
                wrapMode: Text.WordWrap
                Layout.fillWidth: true
            }
        }
        RowLayout {
            visible: backend.aiProvider === "OLLAMA" || backend.aiProvider === "LMSTUDIO" || backend.aiProvider === "GENERIC"
            Layout.fillWidth: true
            spacing: 8
            TextField {
                id: aiBaseUrlField
                property string savedVal: backend.aiBaseUrl
                placeholderText: backend.aiProvider === "OLLAMA"
                                 ? qsTr("Base URL (default http://localhost:11434/v1)")
                                 : backend.aiProvider === "LMSTUDIO"
                                   ? qsTr("Base URL (default http://localhost:1234/v1)")
                                   : qsTr("Base URL (e.g. http://localhost:8080/v1)")
                text: savedVal
                Material.accent: win.skin.accent
                Layout.fillWidth: true
                onSavedValChanged: if (!activeFocus) text = savedVal
                onAccepted: backend.setAiBaseUrl(text)
            }
            Button {
                text: qsTr("Save")
                Material.accent: win.skin.accent
                onClicked: backend.setAiBaseUrl(aiBaseUrlField.text)
            }
        }
        CheckBox {
            text: qsTr("Include AI credentials")
            checked: backend.includeAi
            onToggled: backend.setIncludeAi(checked)
        }
        ColumnLayout {
            visible: backend.aiProvider === "HERMES"
            Layout.fillWidth: true
            spacing: 6
            TextField {
                id: hermesWebField
                property string savedVal: backend.hermesWebUrl
                placeholderText: qsTr("Hermes Web UI URL (e.g. http://192.168.1.50:9119)")
                text: savedVal
                Material.accent: win.skin.accent
                Layout.fillWidth: true
                onSavedValChanged: if (!activeFocus) text = savedVal
                onAccepted: backend.setHermesUrls(hermesWebField.text, hermesBaseField.text)
            }
            TextField {
                id: hermesBaseField
                property string savedVal: backend.hermesBaseUrl
                placeholderText: qsTr("Hermes API Base URL (optional, e.g. :8642)")
                text: savedVal
                Material.accent: win.skin.accent
                Layout.fillWidth: true
                onSavedValChanged: if (!activeFocus) text = savedVal
                onAccepted: backend.setHermesUrls(hermesWebField.text, hermesBaseField.text)
            }
            Flow {
                Layout.fillWidth: true
                spacing: 8
                Button {
                    text: qsTr("Save Hermes")
                    Material.accent: win.skin.accent
                    onClicked: backend.setHermesUrls(hermesWebField.text, hermesBaseField.text)
                }
                Button {
                    text: backend.hermesProbing ? qsTr("Testing…") : qsTr("Test Hermes")
                    enabled: !backend.hermesProbing
                    onClicked: {
                        backend.setHermesUrls(hermesWebField.text, hermesBaseField.text)
                        backend.probeHermesAccess()
                    }
                }
                Button {
                    text: qsTr("Open in Hermes")
                    onClicked: {
                        backend.setHermesUrls(hermesWebField.text, hermesBaseField.text)
                        backend.openInHermes("")
                    }
                }
            }
            Label {
                visible: backend.hermesProbeStatus.length > 0
                text: backend.hermesProbeStatus
                color: backend.hermesProbeStatus === qsTr("Hermes connected") ? win.skin.up : win.skin.accent
                wrapMode: Text.WordWrap
                Layout.fillWidth: true
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            TextField {
                id: apiKey
                placeholderText: qsTr("API key")
                echoMode: TextInput.Password
                Material.accent: win.skin.accent
                Layout.fillWidth: true
                onAccepted: backend.saveApiKey(text)
            }
            Button {
                text: qsTr("Save")
                Material.accent: win.skin.accent
                onClicked: backend.saveApiKey(apiKey.text)
            }
            Button {
                text: qsTr("Clear key")
                onClicked: {
                    apiKey.text = ""
                    backend.clearApiKey()
                }
            }
        }
        Label {
            text: qsTr("The Worker forwards the key and does not store it. Local, LAN, and Tailscale Hermes, Ollama, and LM Studio boxes connect directly from this desk.")
            wrapMode: Text.WordWrap
            color: win.skin.muted
            Layout.fillWidth: true
        }

        Label { text: qsTr("Videos"); color: win.skin.muted; Layout.topMargin: 4 }
        CheckBox {
            text: qsTr("Skip sponsors (SponsorBlock)")
            checked: backend.sponsorBlockEnabled
            onToggled: backend.setSponsorBlockEnabled(checked)
        }
        CheckBox {
            text: qsTr("Captions (CC)")
            checked: backend.captionsEnabled
            onToggled: backend.setCaptionsEnabled(checked)
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            TextField {
                id: videoResolverField
                property string savedVal: backend.videoResolverUrl
                placeholderText: qsTr("Video resolver URL (optional)")
                text: savedVal
                Material.accent: win.skin.accent
                Layout.fillWidth: true
                onSavedValChanged: if (!activeFocus) text = savedVal
                onAccepted: backend.setVideoResolverUrl(text)
            }
            Button {
                text: qsTr("Save")
                Material.accent: win.skin.accent
                onClicked: backend.setVideoResolverUrl(videoResolverField.text)
            }
            Button {
                text: qsTr("Clear")
                enabled: backend.videoResolverUrl.length > 0 || videoResolverField.text.length > 0
                onClicked: {
                    videoResolverField.text = ""
                    backend.setVideoResolverUrl("")
                }
            }
        }

        Label { text: qsTr("Podcasts"); color: win.skin.muted; Layout.topMargin: 4 }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Playback speed"); color: win.skin.muted }
            Flow {
                Layout.fillWidth: true
                spacing: 6
                Repeater {
                    model: [1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0]
                    Button {
                        required property real modelData
                        text: scroller.speedLabel(modelData)
                        highlighted: Math.abs(backend.podcastPlaybackSpeed - modelData) < 0.01
                        Material.accent: win.skin.accent
                        onClicked: backend.setPodcastPlaybackSpeed(modelData)
                    }
                }
            }
        }
        CheckBox {
            text: qsTr("Skip silence")
            checked: backend.podcastSkipSilence
            onToggled: backend.setPodcastSkipSilence(checked)
        }
        Flow {
            Layout.fillWidth: true
            spacing: 8
            Button {
                text: qsTr("Import OPML")
                onClicked: backend.importPodcastOpml()
            }
            Button {
                text: qsTr("Export OPML")
                onClicked: backend.exportPodcastOpml()
            }
        }

        Label { text: qsTr("Articles"); color: win.skin.muted; Layout.topMargin: 4 }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Voice"); color: win.skin.muted }
            Flow {
                Layout.fillWidth: true
                spacing: 6
                Repeater {
                    model: backend.articleVoices
                    Button {
                        required property string modelData
                        text: modelData
                        highlighted: backend.articleVoice === modelData
                        Material.accent: win.skin.accent
                        onClicked: backend.setArticleVoice(modelData)
                    }
                }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Reading speed"); color: win.skin.muted }
            Flow {
                Layout.fillWidth: true
                spacing: 6
                Repeater {
                    model: [0.8, 1.0, 1.25, 1.5, 1.75, 2.0]
                    Button {
                        required property real modelData
                        text: scroller.speedLabel(modelData)
                        highlighted: Math.abs(backend.articleSpeed - modelData) < 0.01
                        Material.accent: win.skin.accent
                        onClicked: backend.setArticleSpeed(modelData)
                    }
                }
            }
        }

        Label { text: qsTr("Stocks"); color: win.skin.muted; Layout.topMargin: 4 }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("New tickers"); color: win.skin.muted }
            Button {
                text: qsTr("Top")
                highlighted: backend.stockInsert !== "BOTTOM"
                Material.accent: win.skin.accent
                onClicked: backend.setStockInsert("TOP")
            }
            Button {
                text: qsTr("Bottom")
                highlighted: backend.stockInsert === "BOTTOM"
                Material.accent: win.skin.accent
                onClicked: backend.setStockInsert("BOTTOM")
            }
        }
        Flow {
            Layout.fillWidth: true
            spacing: 8
            Button {
                text: qsTr("Copy watchlist CSV")
                onClicked: backend.copyWatchlistCsv()
            }
            Button {
                text: qsTr("Import CSV")
                onClicked: backend.importWatchlistCsv()
            }
            Button {
                text: qsTr("Paste CSV")
                onClicked: backend.pasteWatchlistCsv()
            }
        }

        Label { text: qsTr("Clock & Habits"); color: win.skin.muted; Layout.topMargin: 4 }
        CheckBox {
            text: qsTr("Ring alarms on this desk")
            checked: backend.desktopAlarms
            onToggled: backend.setDesktopAlarms(checked)
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Desk sound"); color: win.skin.muted }
            Flow {
                Layout.fillWidth: true
                spacing: 6
                Repeater {
                    model: [
                        { id: "", label: qsTr("Synced") },
                        { id: "OFF", label: qsTr("Off") },
                        { id: "PULSE", label: qsTr("Pulse") },
                        { id: "CHIME", label: qsTr("Chime") },
                        { id: "BELL", label: qsTr("Bell") },
                        { id: "SOFT", label: qsTr("Soft") },
                        { id: "CHIRP", label: qsTr("Chirp") },
                        { id: "TONE", label: qsTr("Tone") }
                    ]
                    Button {
                        required property var modelData
                        text: modelData.label
                        highlighted: backend.desktopClockSound === modelData.id
                        Material.accent: win.skin.accent
                        onClicked: backend.setDesktopClockSound(modelData.id)
                    }
                }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Desk volume"); color: win.skin.muted }
            Slider {
                id: deskVolumeSlider
                from: 0
                to: 100
                stepSize: 5
                value: backend.desktopClockVolume >= 0 ? backend.desktopClockVolume : backend.clockVolume
                Material.accent: win.skin.accent
                Layout.fillWidth: true
                onMoved: backend.setDesktopClockVolume(Math.round(value))
            }
            Label {
                text: Math.round(deskVolumeSlider.value) + "%"
                color: win.skin.muted
                Layout.minimumWidth: 36
            }
            Button {
                text: qsTr("Reset")
                visible: backend.desktopClockVolume >= 0
                onClicked: backend.setDesktopClockVolume(-1)
            }
            Button {
                text: qsTr("Test sound")
                onClicked: backend.testAlarmSound()
            }
        }
        Label {
            text: qsTr("Desk alarm settings stay on this computer and are never synced to your phone.")
            wrapMode: Text.WordWrap
            color: win.skin.muted
            Layout.fillWidth: true
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Alarm & timer sound"); color: win.skin.muted }
            Flow {
                Layout.fillWidth: true
                spacing: 6
                Repeater {
                    model: [
                        { id: "PULSE", label: qsTr("Pulse") },
                        { id: "CHIME", label: qsTr("Chime") },
                        { id: "BELL", label: qsTr("Bell") },
                        { id: "SOFT", label: qsTr("Soft") },
                        { id: "CHIRP", label: qsTr("Chirp") },
                        { id: "TONE", label: qsTr("Tone") }
                    ]
                    Button {
                        required property var modelData
                        text: modelData.label
                        highlighted: backend.clockSound === modelData.id
                        Material.accent: win.skin.accent
                        onClicked: backend.setClockSound(modelData.id)
                    }
                }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Alarm volume"); color: win.skin.muted }
            Slider {
                id: alarmVolumeSlider
                from: 0
                to: 100
                stepSize: 5
                value: backend.clockVolume
                Material.accent: win.skin.accent
                Layout.fillWidth: true
                onMoved: backend.setClockVolume(Math.round(value))
            }
            Label {
                text: Math.round(alarmVolumeSlider.value) + "%"
                color: win.skin.muted
                Layout.minimumWidth: 36
            }
        }
        CheckBox {
            text: qsTr("Habit reminders")
            checked: backend.habitReminders
            onToggled: backend.setHabitReminders(checked)
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Habit sound"); color: win.skin.muted }
            Flow {
                Layout.fillWidth: true
                spacing: 6
                Repeater {
                    model: [
                        { id: "PULSE", label: qsTr("Pulse") },
                        { id: "CHIME", label: qsTr("Chime") },
                        { id: "BELL", label: qsTr("Bell") },
                        { id: "SOFT", label: qsTr("Soft") },
                        { id: "CHIRP", label: qsTr("Chirp") },
                        { id: "TONE", label: qsTr("Tone") }
                    ]
                    Button {
                        required property var modelData
                        text: modelData.label
                        highlighted: backend.habitSound === modelData.id
                        Material.accent: win.skin.accent
                        onClicked: backend.setHabitSound(modelData.id)
                    }
                }
            }
        }

        Label { text: qsTr("Weather"); color: win.skin.muted; Layout.topMargin: 4 }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            TextField {
                id: place
                property string savedPlace: backend.weatherPlace
                placeholderText: qsTr("Place")
                text: savedPlace
                Material.accent: win.skin.accent
                Layout.fillWidth: true
                onSavedPlaceChanged: if (!activeFocus) text = savedPlace
                onTextEdited: weatherSearchDebounce.restart()
                onAccepted: backend.setWeatherPlace(text)
            }
            Button {
                text: qsTr("Save")
                Material.accent: win.skin.accent
                onClicked: backend.setWeatherPlace(place.text)
            }
            Button {
                text: qsTr("Search city")
                onClicked: backend.searchWeatherPlaces(place.text)
            }
        }
        ColumnLayout {
            visible: backend.weatherPlaceHits.length > 0
            Layout.fillWidth: true
            spacing: 4
            Repeater {
                model: backend.weatherPlaceHits
                Button {
                    required property int index
                    required property var modelData
                    text: modelData.label
                    flat: true
                    Layout.fillWidth: true
                    onClicked: {
                        weatherSearchDebounce.stop()
                        place.text = modelData.name
                        backend.pickWeatherPlace(index)
                    }
                }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Temperature units"); color: win.skin.muted }
            Button {
                text: "°C"
                highlighted: backend.weatherUnits !== "IMPERIAL"
                Material.accent: win.skin.accent
                onClicked: backend.setWeatherUnits("METRIC")
            }
            Button {
                text: "°F"
                highlighted: backend.weatherUnits === "IMPERIAL"
                Material.accent: win.skin.accent
                onClicked: backend.setWeatherUnits("IMPERIAL")
            }
        }

        Label { text: qsTr("Backup"); color: win.skin.muted; Layout.topMargin: 4 }
        Flow {
            Layout.fillWidth: true
            spacing: 8
            Button {
                text: qsTr("Export JSON")
                onClicked: backend.exportBackup()
            }
            Button {
                text: qsTr("Import JSON")
                onClicked: backend.importBackup()
            }
        }
        Label { text: qsTr("Encrypted S3 backup"); color: win.skin.muted; Layout.topMargin: 4 }
        TextField {
            id: s3Endpoint
            property string savedVal: backend.s3Endpoint
            placeholderText: qsTr("S3 endpoint URL")
            text: savedVal
            Material.accent: win.skin.accent
            Layout.fillWidth: true
            onSavedValChanged: if (!activeFocus) text = savedVal
        }
        TextField {
            id: s3Bucket
            property string savedVal: backend.s3Bucket
            placeholderText: qsTr("Bucket")
            text: savedVal
            Material.accent: win.skin.accent
            Layout.fillWidth: true
            onSavedValChanged: if (!activeFocus) text = savedVal
        }
        TextField {
            id: s3AccessKey
            property string savedVal: backend.s3AccessKey
            placeholderText: qsTr("Access key")
            text: savedVal
            Material.accent: win.skin.accent
            Layout.fillWidth: true
            onSavedValChanged: if (!activeFocus) text = savedVal
        }
        TextField {
            id: s3SecretKey
            property string savedVal: backend.s3SecretKey
            placeholderText: qsTr("Secret key")
            echoMode: TextInput.Password
            text: savedVal
            Material.accent: win.skin.accent
            Layout.fillWidth: true
            onSavedValChanged: if (!activeFocus) text = savedVal
        }
        TextField {
            id: s3EncryptionKey
            property string savedVal: backend.s3EncryptionKey
            placeholderText: qsTr("Encryption key")
            echoMode: TextInput.Password
            text: savedVal
            Material.accent: win.skin.accent
            Layout.fillWidth: true
            onSavedValChanged: if (!activeFocus) text = savedVal
        }
        Flow {
            Layout.fillWidth: true
            spacing: 8
            Button {
                text: qsTr("Save S3")
                enabled: !backend.syncing
                Material.accent: win.skin.accent
                onClicked: backend.saveS3Config(s3Endpoint.text, s3Bucket.text, s3AccessKey.text, s3SecretKey.text, s3EncryptionKey.text)
            }
            Button {
                text: qsTr("S3 Pull")
                enabled: !backend.syncing
                onClicked: {
                    backend.saveS3Config(s3Endpoint.text, s3Bucket.text, s3AccessKey.text, s3SecretKey.text, s3EncryptionKey.text)
                    backend.s3Pull()
                }
            }
            Button {
                text: qsTr("S3 Push")
                enabled: !backend.syncing
                onClicked: {
                    backend.saveS3Config(s3Endpoint.text, s3Bucket.text, s3AccessKey.text, s3SecretKey.text, s3EncryptionKey.text)
                    backend.s3Push()
                }
            }
            Button {
                text: qsTr("Forget S3")
                enabled: !backend.syncing
                onClicked: {
                    s3Endpoint.text = ""
                    s3Bucket.text = ""
                    s3AccessKey.text = ""
                    s3SecretKey.text = ""
                    s3EncryptionKey.text = ""
                    backend.forgetS3Config()
                }
            }
        }
        Label {
            text: qsTr("S3 credentials stay on this desk, talk directly to your bucket, and are never synced into the vault.")
            wrapMode: Text.WordWrap
            color: win.skin.muted
            Layout.fillWidth: true
        }

        Label { text: qsTr("App"); color: win.skin.muted; Layout.topMargin: 4 }
        Label {
            visible: backend.restartPending
            text: qsTr("An update is ready. Restart to apply it.")
            wrapMode: Text.WordWrap
            color: win.skin.accent
            Layout.fillWidth: true
        }
        Flow {
            Layout.fillWidth: true
            spacing: 8
            Button {
                text: backend.updating ? qsTr("Updating…") : qsTr("Update now")
                enabled: !backend.updating
                onClicked: backend.forceUpdate()
            }
            Button {
                text: qsTr("Restart")
                enabled: !backend.updating
                highlighted: backend.restartPending
                Material.accent: win.skin.accent
                onClicked: backend.restartDesk()
            }
        }
    }
}
