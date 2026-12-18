import BuilderCore
import SwiftUI
import UIKit
import WebKit

struct ArticlePreviewTarget: Identifiable, Equatable {
    let url: URL
    var id: String { url.absoluteString }
}

struct ArticleWebPreviewSheet: View {
    @ObservedObject var store: AppStore
    let initialUrl: URL
    @Environment(\.builderTheme) private var theme
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    @State private var currentUrl: URL
    @State private var pageTitle = ""
    @State private var canGoBack = false
    @State private var isLoading = true
    @State private var isSaving = false
    @State private var savedUrl: String?
    @State private var copied = false
    @State private var backTrigger = 0

    init(store: AppStore, initialUrl: URL) {
        self.store = store
        self.initialUrl = initialUrl
        _currentUrl = State(initialValue: initialUrl)
    }

    private var currentUrlString: String {
        currentUrl.absoluteString
    }

    private var alreadySaved: Bool {
        let id = ArticleAudioCore.articleIdForUrl(currentUrlString)
        if !id.isEmpty && store.savedArticles.contains(where: { ($0["id"]?.stringValue ?? "") == id }) {
            return true
        }
        if let savedUrl, ArticleAudioCore.articleIdForUrl(savedUrl) == id, !id.isEmpty {
            return true
        }
        return false
    }

    private var hostLabel: String {
        let host = currentUrl.host?.lowercased() ?? currentUrlString
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Button("Done") {
                    dismiss()
                }
                .font(theme.font(14, weight: .semibold))
                .foregroundStyle(theme.fg)

                if canGoBack {
                    Button {
                        backTrigger += 1
                    } label: {
                        Image(systemName: "chevron.left")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(theme.fg)
                    }
                }

                VStack(alignment: .leading, spacing: 2) {
                    Text(pageTitle.isEmpty ? hostLabel : pageTitle)
                        .font(theme.font(13, weight: .semibold))
                        .foregroundStyle(theme.fg)
                        .lineLimit(1)
                    Text(hostLabel)
                        .font(theme.mono(11))
                        .foregroundStyle(theme.muted)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                Button {
                    openURL(currentUrl)
                } label: {
                    Image(systemName: "safari")
                        .font(.subheadline)
                        .foregroundStyle(theme.muted)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(theme.surfaceAlt)

            HStack(spacing: 12) {
                Button {
                    guard !isSaving else { return }
                    let target = currentUrlString
                    isSaving = true
                    Task {
                        let ok = await store.saveArticle(fromUrl: target, openAfter: false)
                        isSaving = false
                        if ok {
                            savedUrl = target
                        }
                    }
                } label: {
                    HStack(spacing: 5) {
                        if isSaving {
                            ProgressView().controlSize(.mini).tint(theme.onAccent)
                        } else {
                            Image(systemName: alreadySaved ? "checkmark.circle.fill" : "plus.circle.fill")
                        }
                        Text(isSaving ? "Saving…" : (alreadySaved ? "Saved" : "Save article"))
                            .font(theme.font(13, weight: .semibold))
                    }
                    .foregroundStyle(alreadySaved ? theme.muted : theme.onAccent)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(alreadySaved ? theme.surface : theme.accent, in: Capsule())
                }
                .disabled(isSaving)

                Button {
                    UIPasteboard.general.string = currentUrlString
                    copied = true
                    store.showBanner("Copied URL")
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: copied ? "checkmark" : "doc.on.doc")
                        Text(copied ? "Copied" : "Copy URL")
                            .font(theme.font(13, weight: .medium))
                    }
                    .foregroundStyle(theme.fg)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(theme.surface, in: Capsule())
                    .overlay(Capsule().strokeBorder(theme.line, lineWidth: 1))
                }

                Spacer()

                if isLoading {
                    ProgressView().controlSize(.small).tint(theme.accent)
                }
            }
            .padding(.horizontal, 14)
            .padding(.bottom, 10)
            .background(theme.surfaceAlt)
            .overlay(alignment: .bottom) {
                Rectangle().fill(theme.line).frame(height: 1)
            }

            PreviewWebViewRepresentable(
                initialUrl: initialUrl,
                backTrigger: backTrigger,
                onNavigate: { url, title, canBack, loading in
                    if let url, url != currentUrl {
                        currentUrl = url
                        copied = false
                    }
                    if let title, !title.isEmpty {
                        pageTitle = title
                    }
                    canGoBack = canBack
                    isLoading = loading
                }
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(theme.bg)
    }
}

private struct PreviewWebViewRepresentable: UIViewRepresentable {
    let initialUrl: URL
    let backTrigger: Int
    let onNavigate: (URL?, String?, Bool, Bool) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onNavigate: onNavigate)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        context.coordinator.lastBackTrigger = backTrigger
        if ArticleLinksCore.isPublicHttpUrl(initialUrl.absoluteString) {
            webView.load(URLRequest(url: initialUrl))
        }
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        if context.coordinator.lastBackTrigger != backTrigger {
            context.coordinator.lastBackTrigger = backTrigger
            if webView.canGoBack {
                webView.goBack()
            }
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        let onNavigate: (URL?, String?, Bool, Bool) -> Void
        var lastBackTrigger = 0

        init(onNavigate: @escaping (URL?, String?, Bool, Bool) -> Void) {
            self.onNavigate = onNavigate
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            if let url = navigationAction.request.url,
               !ArticleLinksCore.isPublicHttpUrl(url.absoluteString)
            {
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }

        private func report(_ webView: WKWebView, loading: Bool) {
            let url = webView.url
            let title = webView.title
            let canBack = webView.canGoBack
            DispatchQueue.main.async {
                self.onNavigate(url, title, canBack, loading)
            }
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            report(webView, loading: true)
        }

        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
            report(webView, loading: true)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            report(webView, loading: false)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            report(webView, loading: false)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            report(webView, loading: false)
        }
    }
}
