package xyz.cdr.builderlauncher.ui

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.launch
import xyz.cdr.builderlauncher.read.Reads
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Dim
import xyz.cdr.builderlauncher.ui.theme.Ink
import xyz.cdr.builderlauncher.ui.theme.Line
import xyz.cdr.builderlauncher.ui.theme.Paper

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun ArticleWebPreviewDialog(
    initialUrl: String,
    isSaved: (String) -> Boolean,
    onSaveUrl: suspend (String) -> Boolean,
    onOpenExternal: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var currentUrl by remember(initialUrl) { mutableStateOf(initialUrl) }
    var currentTitle by remember(initialUrl) { mutableStateOf("") }
    var canGoBack by remember(initialUrl) { mutableStateOf(false) }
    var loadProgress by remember(initialUrl) { mutableIntStateOf(0) }
    var saving by remember(initialUrl) { mutableStateOf(false) }
    var savedUrl by remember(initialUrl) { mutableStateOf<String?>(null) }
    var webViewRef by remember(initialUrl) { mutableStateOf<WebView?>(null) }

    val alreadySaved = isSaved(currentUrl) ||
        (savedUrl != null && Reads.normalizeUrl(savedUrl!!) == Reads.normalizeUrl(currentUrl))

    DisposableEffect(initialUrl) {
        onDispose {
            webViewRef?.apply {
                stopLoading()
                webChromeClient = null
                destroy()
            }
            webViewRef = null
        }
    }

    Dialog(
        onDismissRequest = {
            val wv = webViewRef
            if (wv != null && wv.canGoBack()) {
                wv.goBack()
            } else {
                onDismiss()
            }
        },
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            dismissOnBackPress = true,
            dismissOnClickOutside = false,
        ),
    ) {
        BackHandler {
            val wv = webViewRef
            if (wv != null && wv.canGoBack()) {
                wv.goBack()
            } else {
                onDismiss()
            }
        }
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(Ink)
                .statusBarsPadding(),
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    "×",
                    color = Paper,
                    style = MaterialTheme.typography.headlineSmall,
                    modifier = Modifier
                        .semantics { contentDescription = "close preview" }
                        .clickable(onClick = onDismiss)
                        .padding(horizontal = 6.dp, vertical = 4.dp),
                )
                if (canGoBack) {
                    Text(
                        "←",
                        color = Paper,
                        style = MaterialTheme.typography.titleMedium,
                        modifier = Modifier
                            .semantics { contentDescription = "preview back" }
                            .clickable { webViewRef?.goBack() }
                            .padding(horizontal = 4.dp, vertical = 4.dp),
                    )
                }
                Column(modifier = Modifier.weight(1f)) {
                    val host = Reads.publicationFromUrl(currentUrl).ifBlank { currentUrl }
                    Text(
                        currentTitle.ifBlank { host },
                        color = Paper,
                        style = MaterialTheme.typography.bodyMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        host,
                        color = Dim,
                        style = MaterialTheme.typography.labelSmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Text(
                    "↗",
                    color = Dim,
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier
                        .semantics { contentDescription = "open in browser" }
                        .clickable { onOpenExternal(currentUrl) }
                        .padding(horizontal = 6.dp, vertical = 4.dp),
                )
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(18.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val saveLabel = when {
                    saving -> "saving…"
                    alreadySaved -> "saved"
                    else -> "+ save article"
                }
                Text(
                    saveLabel,
                    color = if (alreadySaved || saving) Dim else Accent,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier
                        .semantics { contentDescription = "save to articles" }
                        .clickable(enabled = !saving) {
                            val target = currentUrl
                            if (Reads.normalizeUrl(target) == null) {
                                Toast.makeText(ctx, Reads.NOT_A_URL, Toast.LENGTH_SHORT).show()
                                return@clickable
                            }
                            saving = true
                            scope.launch {
                                val ok = runCatching { onSaveUrl(target) }.getOrDefault(false)
                                saving = false
                                if (ok) {
                                    savedUrl = target
                                    Toast.makeText(ctx, "Saved to articles.", Toast.LENGTH_SHORT).show()
                                } else {
                                    Toast.makeText(ctx, Reads.FAILED, Toast.LENGTH_SHORT).show()
                                }
                            }
                        }
                        .padding(vertical = 6.dp),
                )
                Text(
                    "copy url",
                    color = Paper,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier
                        .semantics { contentDescription = "copy url" }
                        .clickable {
                            copyUrlToClipboard(ctx, currentUrl)
                            Toast.makeText(ctx, "Copied URL.", Toast.LENGTH_SHORT).show()
                        }
                        .padding(vertical = 6.dp),
                )
            }
            if (loadProgress in 1..99) {
                LinearProgressIndicator(
                    progress = { loadProgress / 100f },
                    color = Accent,
                    trackColor = Line,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(2.dp),
                )
            } else {
                HorizontalDivider(color = Line, thickness = 1.dp)
            }
            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { viewCtx ->
                        WebView(viewCtx).apply {
                            settings.javaScriptEnabled = true
                            settings.domStorageEnabled = true
                            settings.allowFileAccess = false
                            settings.allowContentAccess = false
                            settings.setSupportZoom(true)
                            settings.builtInZoomControls = true
                            settings.displayZoomControls = false
                            webChromeClient = object : WebChromeClient() {
                                override fun onProgressChanged(view: WebView?, newProgress: Int) {
                                    loadProgress = newProgress
                                }

                                override fun onReceivedTitle(view: WebView?, title: String?) {
                                    if (!title.isNullOrBlank()) currentTitle = title
                                }
                            }
                            webViewClient = object : WebViewClient() {
                                override fun shouldOverrideUrlLoading(
                                    view: WebView?,
                                    request: WebResourceRequest?,
                                ): Boolean {
                                    val next = request?.url?.toString().orEmpty()
                                    if (Reads.publicUri(next) == null) return true
                                    return false
                                }

                                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                                    if (!url.isNullOrBlank() && Reads.publicUri(url) != null) {
                                        currentUrl = url
                                    }
                                    canGoBack = view?.canGoBack() == true
                                }

                                override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                                    if (!url.isNullOrBlank() && Reads.publicUri(url) != null) {
                                        currentUrl = url
                                    }
                                    canGoBack = view?.canGoBack() == true
                                }

                                override fun onPageFinished(view: WebView?, url: String?) {
                                    if (!url.isNullOrBlank() && Reads.publicUri(url) != null) {
                                        currentUrl = url
                                    }
                                    if (!view?.title.isNullOrBlank()) currentTitle = view?.title.orEmpty()
                                    canGoBack = view?.canGoBack() == true
                                    loadProgress = 100
                                }
                            }
                            webViewRef = this
                            if (Reads.publicUri(initialUrl) != null) {
                                loadUrl(initialUrl)
                            }
                        }
                    },
                )
            }
        }
    }
}

private fun copyUrlToClipboard(ctx: Context, url: String) {
    val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    cm.setPrimaryClip(ClipData.newPlainText("Article URL", url))
}
