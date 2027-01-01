// Real QtWebEngine probe for web protocol-handler registration (registerProtocolHandler).
//
// Usage: protocol-handler-qt-probe <accept|reject> <page-url>
//
// Uses the real app API (hq_app_init -> hq_profile_create -> hq_wv_create ->
// hq_wv_set_callbacks -> host/win -> hq_wv_load_url), clicks the page button with a real
// QTest mouse click, answers the on_protocol_handler callback with hq_protoreq_reply, and
// prints one line `PROTOCOL_HANDLER_RESULT {json}` with
// {called, count, host, scheme, accept, message_box_seen, out}.
#include "hermes_qt.h"

#include <QApplication>
#include <QEventLoop>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QMessageBox>
#include <QTest>
#include <QTimer>
#include <QWebEngineView>
#include <QWidget>

#include <cstdio>
#include <cstring>

static QString g_scenario;
static QString g_host;
static QString g_scheme;
static QString g_out;
static int g_count = 0;
static bool g_messageBoxSeen = false;
static bool g_finished = false;
static int g_outPolls = 0;
static int g_settlePolls = 0;
static HqWebView *g_wv = nullptr;
static QWebEngineView *g_view = nullptr;
static QEventLoop *g_loop = nullptr;

static void finish();
static void pollOut();

static QString evalString(const char *s) {
    if (!s) return QString();
    const QJsonDocument d = QJsonDocument::fromJson(QByteArray("[") + s + "]");
    if (d.isArray() && !d.array().isEmpty()) return d.array().at(0).toString();
    return QString::fromUtf8(s);
}

static void scanMessageBoxes() {
    for (QWidget *w : QApplication::topLevelWidgets()) {
        if (qobject_cast<QMessageBox *>(w)) g_messageBoxSeen = true;
    }
}

static void outCb(const char *s, void *) {
    const QString text = evalString(s);
    scanMessageBoxes();
    if (text.startsWith(QStringLiteral("ok")) || text.startsWith(QStringLiteral("error")) || ++g_outPolls > 120) {
        g_out = text;
        // Let any duplicate callback / late dialog surface before finishing.
        QTimer::singleShot(900, []() { scanMessageBoxes(); finish(); });
        return;
    }
    QTimer::singleShot(200, []() { pollOut(); });
}

static void pollOut() {
    if (g_finished || !g_wv) return;
    scanMessageBoxes();
    hq_wv_eval_cb(g_wv,
        "document.getElementById('out') ? document.getElementById('out').textContent : ''",
        outCb, nullptr);
}

static void centerCb(const char *s, void *) {
    if (!s || !g_view) return;
    const QJsonDocument doc = QJsonDocument::fromJson(QByteArray(s));
    if (!doc.isObject()) return;
    const QJsonObject o = doc.object();
    const double x = o.value(QStringLiteral("x")).toDouble(-1);
    const double y = o.value(QStringLiteral("y")).toDouble(-1);
    if (x < 0 || y < 0) return;
    const QPoint pt(qRound(x), qRound(y));
    QWidget *fp = g_view->focusProxy();
    if (fp) {
        QTest::mouseClick(fp, Qt::LeftButton, Qt::NoModifier, fp->mapFrom(g_view, pt));
    } else {
        QTest::mouseClick(g_view, Qt::LeftButton, Qt::NoModifier, pt);
    }
    QTimer::singleShot(150, []() { pollOut(); });
    QTimer::singleShot(25000, []() { finish(); });
}

static void clickButton() {
    if (g_finished || !g_wv) return;
    hq_wv_eval_cb(g_wv,
        "(function(){var e=document.getElementById('b'); if(!e) return null;"
        "var r=e.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2};})()",
        centerCb, nullptr);
}

static void onLoadCb(int phase, const char *, void *) {
    if (phase == 2) QTimer::singleShot(300, []() { clickButton(); });
}

static void protoCb(const char *host, const char *scheme, HqProtoReq *req, void *) {
    g_count++;
    if (g_host.isEmpty()) g_host = QString::fromUtf8(host ? host : "");
    if (g_scheme.isEmpty()) g_scheme = QString::fromUtf8(scheme ? scheme : "");
    if (g_scenario == QStringLiteral("accept")) hq_protoreq_reply(req, 1);
    else hq_protoreq_reply(req, 0);
}

static void finish() {
    if (g_finished) return;
    g_finished = true;
    scanMessageBoxes();
    QJsonObject o;
    o.insert(QStringLiteral("called"), g_count > 0);
    o.insert(QStringLiteral("count"), g_count);
    o.insert(QStringLiteral("host"), g_host);
    o.insert(QStringLiteral("scheme"), g_scheme);
    o.insert(QStringLiteral("accept"), g_scenario == QStringLiteral("accept"));
    o.insert(QStringLiteral("message_box_seen"), g_messageBoxSeen);
    o.insert(QStringLiteral("out"), g_out);
    const QByteArray line = QJsonDocument(o).toJson(QJsonDocument::Compact);
    std::fprintf(stdout, "PROTOCOL_HANDLER_RESULT %s\n", line.constData());
    std::fflush(stdout);
    if (g_loop) g_loop->quit();
}

int main(int argc, char **argv) {
    if (argc < 3) {
        std::fprintf(stderr, "usage: %s <accept|reject> <page-url>\n", argv[0]);
        return 2;
    }
    g_scenario = QString::fromLocal8Bit(argv[1]);
    const QByteArray url = QByteArray(argv[2]);

    hq_app_init("ac.najm.protocolhandlertest", nullptr, nullptr, 1);
    if (!qobject_cast<QApplication *>(QCoreApplication::instance())) {
        std::fprintf(stderr, "hq_app_init did not create a QApplication\n");
        return 2;
    }

    HqProfile *prof = hq_profile_create("protocol-handler-test", nullptr, nullptr, 1);
    if (!prof) {
        std::fprintf(stderr, "hq_profile_create failed\n");
        return 2;
    }
    HqWebView *wv = hq_wv_create(prof, 0, 1, nullptr, nullptr);
    if (!wv) {
        std::fprintf(stderr, "hq_wv_create failed\n");
        return 2;
    }
    g_wv = wv;

    HqWebCallbacks cbs{};
    cbs.on_load = onLoadCb;
    cbs.on_protocol_handler = protoCb;
    hq_wv_set_callbacks(wv, &cbs, nullptr);

    HqWin *win = hq_win_create("ProtocolHandlerProbe", 900, 700, 1, 0, nullptr, nullptr, 0);
    HqHost *host = hq_host_create(win);
    hq_host_add_webview(host, wv);
    hq_host_set_rect(host, 0, 0, 900, 700);
    hq_host_set_visible(host, 1);
    hq_win_show(win);

    for (QWidget *w : QApplication::topLevelWidgets()) {
        if (QWebEngineView *v = w->findChild<QWebEngineView *>()) {
            g_view = v;
            break;
        }
    }
    if (!g_view) {
        std::fprintf(stderr, "no QWebEngineView found in the app window\n");
        return 2;
    }

    QEventLoop loop;
    g_loop = &loop;
    hq_wv_load_url(wv, url.constData());
    QTimer::singleShot(45000, []() { finish(); });
    loop.exec();
    return 0;
}
