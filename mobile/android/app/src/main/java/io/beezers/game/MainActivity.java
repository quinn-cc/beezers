package io.beezers.game;

import android.annotation.SuppressLint;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.DisplayCutout;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;

/** The WebView owns a single app origin. Every executable resource is in
 * the package, and there is no JavaScript bridge to the device. */
public final class MainActivity extends ComponentActivity {
    private static final String DOMAIN = "app.beezers.io";
    private static final String HOME = "https://" + DOMAIN + "/index.html";
    private static final int AUDIO = 31;
    private static String mimeType(String extension) {
        return switch (extension) {
            case "html" -> "text/html";
            case "js" -> "text/javascript";
            case "css" -> "text/css";
            case "svg" -> "image/svg+xml";
            case "wav" -> "audio/wav";
            case "webp" -> "image/webp";
            case "png" -> "image/png";
            case "woff" -> "font/woff";
            case "woff2" -> "font/woff2";
            case "bin" -> "application/octet-stream";
            case "txt" -> "text/plain";
            default -> null;
        };
    }
    private WebView arena;
    private ValueCallback<Uri[]> pending;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() { back(); }
        });
        launch();
    }

    @SuppressWarnings("deprecation")
    private void fullscreen() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                c.hide(WindowInsets.Type.systemBars());
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION);
        }
    }

    @Override public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) fullscreen();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void launch() {
        FrameLayout container = new FrameLayout(this);
        container.setBackgroundColor(Color.rgb(10, 25, 36));
        container.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets pad = insets.getInsets(WindowInsets.Type.displayCutout()
                    | WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                view.setPadding(pad.left, pad.top, pad.right, pad.bottom);
            } else {
                DisplayCutout cut = insets.getDisplayCutout();
                if (cut != null) view.setPadding(cut.getSafeInsetLeft(), cut.getSafeInsetTop(),
                    cut.getSafeInsetRight(), cut.getSafeInsetBottom());
            }
            return insets;
        });
        arena = new WebView(this);
        container.addView(arena, new FrameLayout.LayoutParams(-1, -1));
        setContentView(container);
        fullscreen();
        WebSettings settings = arena.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        arena.setOverScrollMode(View.OVER_SCROLL_NEVER);
        arena.setBackgroundColor(Color.rgb(16, 39, 52));
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        arena.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return !HOME.equals(req.getUrl().toString());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                String path = u.getEncodedPath();
                if (!"https".equals(u.getScheme()) || !"GET".equals(req.getMethod()) || path == null)
                    return missing();
                if ("beezers.io".equals(u.getAuthority()) &&
                        path.matches("/api/(rooms(/[a-zA-Z0-9-]+)?|mods(/[a-f0-9]{64})?)"))
                    return null;
                if (!DOMAIN.equals(u.getAuthority()) || !path.matches("/[a-zA-Z0-9_./-]+")
                        || path.contains("..") || path.contains("//")) return missing();
                String mime = mimeType(path.substring(path.lastIndexOf('.') + 1));
                if (mime == null) return missing();
                try {
                    return new WebResourceResponse(mime, mime.startsWith("text/") ? "UTF-8" : null,
                        getAssets().open(path.substring(1)));
                } catch (IOException e) {
                    return missing();
                }
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                teardown();
                if (!isFinishing()) new AlertDialog.Builder(MainActivity.this)
                    .setMessage("The graphics process stopped. Reopen Beezers?")
                    .setPositiveButton("Reopen", (d, n) -> launch())
                    .setNegativeButton("Exit", (d, n) -> finish()).setCancelable(false).show();
                return true;
            }
            @Override public void onPageFinished(WebView v, String url) {
                if (BuildConfig.DEBUG && HOME.equals(url) && getIntent().getBooleanExtra("smoke",false))
                    probe(v, 0);
            }
        });
        arena.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> reply, FileChooserParams params) {
                if (pending != null) pending.onReceiveValue(null);
                pending = reply;
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("audio/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,
                        params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try {
                    startActivityForResult(pick, AUDIO);
                } catch (android.content.ActivityNotFoundException e) {
                    pending = null;
                    reply.onReceiveValue(null);
                }
                return true;
            }
        });
        arena.loadUrl(HOME);
    }

    private static WebResourceResponse missing() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
            Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private void probe(WebView web, int attempt) {
        if (!BuildConfig.DEBUG || web != arena) return;
        web.evaluateJavascript("(() => { const b=document.querySelector('.home .go');"
            + "if(b&&!window.__started){window.__started=true;b.click()}"
            + "const pad=document.querySelector('.touch-play .stick');"
            + "const time=document.querySelector('.field-timer strong')?.textContent;"
            + "if(!window.__entered&&pad?.getBoundingClientRect().width&&document.querySelector('#world')?.width>1){"
            + "window.__entered=performance.now();window.__time=time;"
            + "requestAnimationFrame(()=>requestAnimationFrame(()=>{window.__painted=true}))}"
            + "if(window.__painted&&time&&time!==window.__time&&!document.querySelector('[role=dialog]')"
            + "&&!document.querySelector('.field-timer .late')) return 'ARENA';"
            + "return [document.visibilityState,time,window.__time,!!window.__painted,"
            + "!!pad?.getBoundingClientRect().width,!!document.querySelector('.field-timer .late'),"
            + "document.body.innerText.slice(-165)].join(' ') })()", value -> {
            if ("\"ARENA\"".equals(value)) Log.i("BeezersTest", "ARENA_READY");
            else if (attempt < 120) {
                if (attempt % 10 == 0) Log.i("BeezersTest", "Loading " + value);
                web.postDelayed(() -> probe(web,attempt+1),500);
            } else Log.e("BeezersTest", "BOOT_FAILED " + value);
        });
    }

    @Override protected void onActivityResult(int request, int status, Intent data) {
        super.onActivityResult(request, status, data);
        if (request != AUDIO || pending == null) return;
        Uri[] selected = null;
        if (status == RESULT_OK && data != null) {
            if (data.getClipData() == null) selected = new Uri[]{data.getData()};
            else {
                selected = new Uri[data.getClipData().getItemCount()];
                for (int i=0; i<selected.length; i++) selected[i] = data.getClipData().getItemAt(i).getUri();
            }
            for (Uri u : selected) if (u == null || !"content".equals(u.getScheme())) selected = null;
        }
        pending.onReceiveValue(selected);
        pending = null;
    }

    private void back() {
        if (arena == null) { finish(); return; }
        arena.evaluateJavascript("(() => {if(document.querySelector('.home .go')&&!document.querySelector('.scrim'))return false;"
            + "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true}));return true})()",
            handled -> { if (!"true".equals(handled)) moveTaskToBack(true); });
    }
    @Override protected void onPause() {
        if (arena != null) {
            arena.evaluateJavascript("window.dispatchEvent(new Event('blur'))", null);
            arena.onPause();
        }
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        if (arena != null) arena.onResume();
    }
    private void teardown() {
        if (pending != null) { pending.onReceiveValue(null); pending = null; }
        if (arena != null) {
            ((FrameLayout)arena.getParent()).removeView(arena);
            arena.destroy();
            arena = null;
        }
    }
    @Override protected void onDestroy() {
        teardown();
        super.onDestroy();
    }
}
