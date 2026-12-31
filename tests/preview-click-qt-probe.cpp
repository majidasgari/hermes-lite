// Real QtWebEngine probe for the trusted (QTest) click API in Hermes Browser.
//
// Usage: preview-click-qt-probe <trusted|control> <zoom> <page-url>
//
// Uses the real app API (hq_app_init -> hq_profile_create -> hq_wv_create ->
// hq_wv_set_callbacks -> host/win -> hq_wv_load_url) and exercises `hq_wv_mouse_click`
// (trusted scenario) against a page whose `#row` only accepts `isTrusted === true`
// clicks (like WhatsApp Web). The control scenario drives a synthetic `el.click()` and
// verifies the page's trusted-only handler never fires. Prints one line:
//   PREVIEW_CLICK_RESULT {json}   with {scenario, zoom, out}
#include "hermes_qt.h"

#include <QApplication>
#include <QEventLoop>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTest>
#include <QTimer>
#include <QWebEngineView>
#include <QWidget>

#include <cstdio>
#include <cstring>

static QString g_scenario;
static double g_zoom = 1.0;
static QString g_out;
static bool g_finished = false;
static HqWebView *g_wv = nullptr;
static QEventLoop *g_loop = nullptr;

static void finish();

// hq_wv_eval_cb returns a JS string as the inside of a compact JSON array.
static QString evalString(const char *s) {
    if (!s) return QString();
    const QJsonDocument d = QJsonDocument::fromJson(QByteArray("[") + s + "]");
    if (d.isArray() && !d.array().isEmpty()) return d.array().at(0).toString();
    return QString::fromUtf8(s);
}

static void readOutAndFinish() {
    if (g_finished || !g_wv) return;
    hq_wv_eval_cb(g_wv,
        "document.getElementById('out') ? document.getElementById('out').textContent : ''",
        [](const char *s, void *) {
            g_out = evalString(s);
            finish();
        }, nullptr);
}

static void clickRowTrusted() {
    if (g_finished || !g_wv) return;
    hq_wv_eval_cb(g_wv,
        "(function(){var e=document.getElementById('row'); if(!e) return null;"
        "var r=e.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2};})()",
        [](const char *s, void *) {
            if (!s || !g_wv || g_finished) return;
            const QJsonDocument doc = QJsonDocument::fromJson(QByteArray(s));
            if (!doc.isObject()) { finish(); return; }
            const QJsonObject o = doc.object();
            const double x = o.value(QStringLiteral("x")).toDouble(-1);
            const double y = o.value(QStringLiteral("y")).toDouble(-1);
            if (x < 0 || y < 0) { finish(); return; }
            const int ok = hq_wv_mouse_click(g_wv, x, y, 0);
            (void)ok;
            QTimer::singleShot(400, []() { readOutAndFinish(); });
        }, nullptr);
}

static void controlClick() {
    if (g_finished || !g_wv) return;
    hq_wv_eval_cb(g_wv,
        "(function(){var e=document.getElementById('row'); if(e) e.click(); return 'clicked';})()",
        [](const char *, void *) {
            QTimer::singleShot(400, []() { readOutAndFinish(); });
        }, nullptr);
}

static void onLoadCb(int phase, const char *, void *) {
    if (phase == 2) {
        if (g_zoom != 1.0) hq_wv_set_zoom(g_wv, g_zoom);
        QTimer::singleShot(300, []() {
            if (g_scenario == QStringLiteral("trusted")) clickRowTrusted();
            else controlClick();
        });
    }
}

static void finish() {
    if (g_finished) return;
    g_finished = true;
    QJsonObject o;
    o.insert(QStringLiteral("scenario"), g_scenario);
    o.insert(QStringLiteral("zoom"), g_zoom);
    o.insert(QStringLiteral("out"), g_out);
    const QByteArray line = QJsonDocument(o).toJson(QJsonDocument::Compact);
    std::fprintf(stdout, "PREVIEW_CLICK_RESULT %s\n", line.constData());
    std::fflush(stdout);
    if (g_loop) g_loop->quit();
}

int main(int argc, char **argv) {
    if (argc < 4) {
        std::fprintf(stderr, "usage: %s <trusted|control> <zoom> <page-url>\n", argv[0]);
        return 2;
    }
    g_scenario = QString::fromLocal8Bit(argv[1]);
    g_zoom = QString::fromLocal8Bit(argv[2]).toDouble();
    if (g_zoom <= 0.0) g_zoom = 1.0;
    const QByteArray url = QByteArray(argv[3]);

    hq_app_init("ac.najm.previewclicktest", nullptr, nullptr, 1);
    if (!qobject_cast<QApplication *>(QCoreApplication::instance())) {
        std::fprintf(stderr, "hq_app_init did not create a QApplication\n");
        return 2;
    }

    HqProfile *prof = hq_profile_create("previewclick-test", nullptr, nullptr, 1);
    if (!prof) { std::fprintf(stderr, "hq_profile_create failed\n"); return 2; }
    HqWebView *wv = hq_wv_create(prof, 0, 1, nullptr, nullptr);
    if (!wv) { std::fprintf(stderr, "hq_wv_create failed\n"); return 2; }
    g_wv = wv;

    HqWebCallbacks cbs{};
    cbs.on_load = onLoadCb;
    hq_wv_set_callbacks(wv, &cbs, nullptr);

    HqWin *win = hq_win_create("PreviewClickProbe", 900, 700, 1, 0, nullptr, nullptr, 0);
    HqHost *host = hq_host_create(win);
    hq_host_add_webview(host, wv);
    hq_host_set_rect(host, 0, 0, 900, 700);
    hq_host_set_visible(host, 1);
    hq_win_show(win);

    QEventLoop loop;
    g_loop = &loop;
    hq_wv_load_url(wv, url.constData());
    QTimer::singleShot(45000, []() { finish(); });
    loop.exec();
    return 0;
}
