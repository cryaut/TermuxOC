package dev.termuxoc.countercheck;

import android.app.Activity;
import android.graphics.Insets;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.WindowInsets;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

public final class CounterCheck extends Activity {
    private static final String TAG = "TermuxOCCounter";
    private static final String ORIGIN = "https://prueba.termuxoc.invalid/";
    private WebView browser;
    private TextView result;
    private String html;
    private int stage;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        result = new TextView(this);
        result.setTextSize(18);
        result.setPadding(32, 24, 32, 24);
        result.setText("Probando la app creada por OpenCode…");
        layout.addView(result);
        browser = new WebView(this);
        layout.addView(browser, new LinearLayout.LayoutParams(-1, 0, 1));
        if (Build.VERSION.SDK_INT >= 30) {
            layout.setOnApplyWindowInsetsListener((view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(WindowInsets.Type.systemBars());
                view.setPadding(0, bars.top, 0, bars.bottom);
                return windowInsets;
            });
        }
        setContentView(layout);
        browser.getSettings().setJavaScriptEnabled(true);
        browser.getSettings().setDomStorageEnabled(true);
        browser.getSettings().setAllowFileAccess(false);
        browser.getSettings().setAllowContentAccess(false);
        browser.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                if (ORIGIN.equals(url)) verifyPage();
            }
        });
        try (InputStream file = getAssets().open("contador.html")) {
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            for (int size; (size = file.read(chunk)) >= 0;) data.write(chunk, 0, size);
            html = new String(data.toByteArray(), StandardCharsets.UTF_8);
            loadCounter();
        } catch (Exception error) {
            finishCheck(false, "No se pudo cargar el HTML");
        }
    }

    private void loadCounter() {
        browser.loadDataWithBaseURL(ORIGIN, html, "text/html", "UTF-8", null);
    }

    private void verifyPage() {
        if (stage == 0) {
            stage = 1;
            browser.evaluateJavascript(
                "(function(){const n=()=>document.getElementById('total').textContent;" +
                "const click=(id)=>document.getElementById(id).click();" +
                "const inicio=n(); click('sumar'); click('sumar'); const suma=n();" +
                "click('restar'); return [inicio,suma,n()];})()",
                values -> {
                    if (!"[\"0\",\"2\",\"1\"]".equals(values)) {
                        finishCheck(false, "Inicio, suma o resta: " + values);
                        return;
                    }
                    stage = 2;
                    loadCounter();
                });
        } else if (stage == 2) {
            stage = 3;
            browser.evaluateJavascript(
                "(function(){const n=()=>document.getElementById('total').textContent;" +
                "const persistido=n(); document.getElementById('reiniciar').click();" +
                "return [persistido,n()];})()",
                values -> finishCheck("[\"1\",\"0\"]".equals(values), "persistencia y reinicio: " + values));
        }
    }

    private void finishCheck(boolean passed, String detail) {
        stage = 4;
        if (passed) {
            result.setText("5 de 5 comprobaciones aprobadas\nInicio 0 · Suma 2 · Resta 1 · Recarga 1 · Reinicio 0");
            Log.i(TAG, "PASS 5/5 inicio=0 suma=2 resta=1 recarga=1 reinicio=0");
        } else {
            result.setText("Prueba fallida\n" + detail);
            Log.e(TAG, "FAIL " + detail);
        }
    }
}
