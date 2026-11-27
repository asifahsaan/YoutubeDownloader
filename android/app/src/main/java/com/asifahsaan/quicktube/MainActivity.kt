package com.asifahsaan.quicktube

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors

/**
 * QuickTube for Android, by Asif Ahsaan.
 *
 * The UI is a local web page (assets/index.html). All downloading happens on
 * the phone itself through youtubedl-android (yt-dlp + Python + ffmpeg +
 * QuickJS), so no server or PC is needed.
 */
class MainActivity : Activity() {

    private lateinit var webView: WebView
    private val main = Handler(Looper.getMainLooper())

    // One worker thread: engine setup runs first, then info/download jobs
    // queue behind it, so nothing runs before yt-dlp is ready.
    private val worker = Executors.newSingleThreadExecutor()

    @Volatile private var pageReady = false
    @Volatile private var engineState = "starting"
    @Volatile private var engineMessage = "Preparing download engine…"
    @Volatile private var currentProcessId: String? = null
    private var pendingSharedUrl: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this)
        webView.setBackgroundColor(0xFF0F1115.toInt())
        setContentView(webView)

        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
                pageReady = true
                pushEngineStatus()
                pendingSharedUrl?.let {
                    deliverSharedUrl(it)
                    pendingSharedUrl = null
                }
            }

            // Links in the page (e.g. GitHub) open in the real browser.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val scheme = request.url.scheme
                if (scheme == "http" || scheme == "https") {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, request.url))
                    } catch (ignored: ActivityNotFoundException) {
                    }
                    return true
                }
                return false
            }
        }
        webView.addJavascriptInterface(Bridge(), "QuickTubeApp")
        webView.loadUrl("file:///android_asset/index.html")

        handleShareIntent(intent)
        worker.execute { initEngine() }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleShareIntent(intent)
    }

    override fun onDestroy() {
        currentProcessId?.let { YoutubeDL.getInstance().destroyProcessById(it) }
        worker.shutdownNow()
        webView.destroy()
        super.onDestroy()
    }

    // ---------- Engine setup ----------

    private fun initEngine() {
        try {
            setEngine("starting", "Preparing download engine…")
            YoutubeDL.getInstance().init(applicationContext)
            FFmpeg.getInstance().init(applicationContext)

            // YouTube changes often and old yt-dlp versions get 403s, so pull
            // the latest stable yt-dlp on every launch. If this fails (offline,
            // GitHub rate limit) we keep the version we already have.
            setEngine("updating", "Updating download engine…")
            try {
                YoutubeDL.getInstance().updateYoutubeDL(applicationContext, YoutubeDL.UpdateChannel.STABLE)
            } catch (ignored: Exception) {
            }

            val version = YoutubeDL.getInstance().version(applicationContext)
            setEngine("ready", if (version.isNullOrBlank()) "Ready" else "Ready · yt-dlp $version")
        } catch (e: Exception) {
            setEngine("error", "Download engine failed to start: ${e.message ?: e.javaClass.simpleName}")
        }
    }

    private fun setEngine(state: String, message: String) {
        engineState = state
        engineMessage = message
        pushEngineStatus()
    }

    private fun pushEngineStatus() {
        if (pageReady) js("window.qt && qt.onEngine(${q(engineState)}, ${q(engineMessage)})")
    }

    // ---------- Share-to-app ----------

    private fun handleShareIntent(intent: Intent?) {
        if (intent?.action != Intent.ACTION_SEND || intent.type != "text/plain") return
        val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
        val url = Regex("https?://\\S+").find(text)?.value ?: return
        if (pageReady) deliverSharedUrl(url) else pendingSharedUrl = url
    }

    private fun deliverSharedUrl(url: String) {
        js("window.qt && qt.onShared(${q(url)})")
    }

    // ---------- Jobs (run on the worker thread) ----------

    private fun fetchInfo(url: String) {
        try {
            val request = YoutubeDLRequest(url)
            request.addOption("--dump-json")
            request.addOption("--no-playlist")
            val response = YoutubeDL.getInstance().execute(request, null, false, null)

            val jsonLine = response.out.lineSequence().firstOrNull { it.trimStart().startsWith("{") }
                ?: throw IllegalStateException("No video info returned.")
            val info = JSONObject(jsonLine)

            // Use the heights this video actually offers (Shorts are vertical,
            // so they report 1920/1280/... instead of 1080/720/...).
            val heights = java.util.TreeSet<Int>(Comparator.reverseOrder())
            val formats = info.optJSONArray("formats") ?: JSONArray()
            for (i in 0 until formats.length()) {
                val f = formats.optJSONObject(i) ?: continue
                val height = f.optInt("height", 0)
                val vcodec = f.optString("vcodec", "none")
                if (height > 0 && vcodec != "none") heights.add(height)
            }

            val result = JSONObject()
                .put("title", info.optString("title", "Untitled"))
                .put("thumbnail", info.optString("thumbnail", ""))
                .put("duration", info.optDouble("duration", 0.0))
                .put("uploader", info.optString("uploader", ""))
                .put("resolutions", JSONArray(heights.toList()))
            js("qt.onInfo($result)")
        } catch (e: Exception) {
            js("qt.onError(${q(friendlyError(e))})")
        }
    }

    private fun download(url: String, mode: String, height: Int) {
        val isAudio = mode == "audio"
        val workDir = File(cacheDir, "downloads/" + UUID.randomUUID()).apply { mkdirs() }
        val processId = UUID.randomUUID().toString()
        currentProcessId = processId
        main.post { window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }

        try {
            val request = YoutubeDLRequest(url)
            request.addOption("--no-playlist")
            request.addOption("--no-mtime")
            request.addOption("-o", workDir.absolutePath + "/%(title).100B.%(ext)s")
            if (isAudio) {
                request.addOption("-f", "bestaudio")
                request.addOption("-x")
                request.addOption("--audio-format", "mp3")
                request.addOption("--audio-quality", "0")
            } else {
                val h = if (height > 0) height else 1080
                request.addOption("-f", "bestvideo[height<=$h]+bestaudio/best[height<=$h]")
                request.addOption("--merge-output-format", "mp4")
            }

            var lastSent = -10f
            YoutubeDL.getInstance().execute(request, processId, false) { progress, _, line ->
                if (line.contains("[Merger]") || line.contains("[ExtractAudio]") || line.contains("[VideoConvertor]")) {
                    js("qt.onStage(${q("Finishing up…")})")
                } else if (progress >= 0f && (progress - lastSent >= 0.5f || progress >= 100f)) {
                    lastSent = progress
                    js("qt.onProgress($progress)")
                }
            }

            val file = workDir.listFiles()
                ?.filter { it.isFile && !it.name.endsWith(".part") && !it.name.endsWith(".ytdl") }
                ?.maxByOrNull { it.length() }
                ?: throw IllegalStateException("Download finished but no file was produced.")

            js("qt.onStage(${q("Saving to Downloads…")})")
            val uri = saveToDownloads(file, isAudio)
            js("qt.onDone(${q(file.name)}, ${q(uri.toString())})")
        } catch (e: YoutubeDL.CanceledException) {
            js("qt.onError(${q("Download cancelled.")})")
        } catch (e: Exception) {
            js("qt.onError(${q(friendlyError(e))})")
        } finally {
            currentProcessId = null
            workDir.deleteRecursively()
            main.post { window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
        }
    }

    /** Copies the finished file into the public Downloads/QuickTube folder. */
    private fun saveToDownloads(file: File, isAudio: Boolean): Uri {
        val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase())
            ?: if (isAudio) "audio/mpeg" else "video/mp4"
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, file.name)
            put(MediaStore.Downloads.MIME_TYPE, mime)
            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/QuickTube")
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val resolver = contentResolver
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw IllegalStateException("Couldn't create the file in Downloads.")
        try {
            resolver.openOutputStream(uri)?.use { out ->
                file.inputStream().use { input -> input.copyTo(out) }
            } ?: throw IllegalStateException("Couldn't write to Downloads.")
            values.clear()
            values.put(MediaStore.Downloads.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
            return uri
        } catch (e: Exception) {
            resolver.delete(uri, null, null)
            throw e
        }
    }

    private fun friendlyError(e: Exception): String {
        val msg = e.message ?: e.javaClass.simpleName
        return when {
            msg.contains("HTTP Error 403") -> "YouTube blocked this download (403). Wait a moment and try again."
            msg.contains("Unsupported URL") || msg.contains("is not a valid URL") ->
                "That doesn't look like a YouTube video link."
            msg.contains("Video unavailable") || msg.contains("Private video") -> "This video is unavailable or private."
            msg.contains("Unable to download webpage") || msg.contains("Failed to resolve") ||
                msg.contains("Temporary failure in name resolution") -> "No internet connection. Check your network and try again."
            else -> msg.lineSequence().lastOrNull { it.startsWith("ERROR") }?.removePrefix("ERROR: ")?.take(220)
                ?: msg.lineSequence().lastOrNull { it.isNotBlank() }?.take(220)
                ?: "Something went wrong."
        }
    }

    // ---------- JS helpers ----------

    private fun js(code: String) {
        main.post { if (!isDestroyed) webView.evaluateJavascript(code, null) }
    }

    private fun q(s: String): String = JSONObject.quote(s)

    /** Methods the web page calls through window.QuickTubeApp. */
    inner class Bridge {
        @JavascriptInterface
        fun getInfo(url: String) {
            worker.execute { fetchInfo(url) }
        }

        @JavascriptInterface
        fun download(url: String, mode: String, height: Int) {
            worker.execute { download(url, mode, height) }
        }

        @JavascriptInterface
        fun cancel() {
            currentProcessId?.let { YoutubeDL.getInstance().destroyProcessById(it) }
        }

        @JavascriptInterface
        fun openFile(uriString: String) {
            main.post {
                val uri = Uri.parse(uriString)
                val intent = Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, contentResolver.getType(uri))
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                try {
                    startActivity(intent)
                } catch (ignored: ActivityNotFoundException) {
                    Toast.makeText(this@MainActivity, "No app found to open this file.", Toast.LENGTH_SHORT).show()
                } catch (ignored: SecurityException) {
                    Toast.makeText(this@MainActivity, "This file is no longer available.", Toast.LENGTH_SHORT).show()
                }
            }
        }

        @JavascriptInterface
        fun appVersion(): String = packageManager.getPackageInfo(packageName, 0).versionName ?: ""
    }
}
