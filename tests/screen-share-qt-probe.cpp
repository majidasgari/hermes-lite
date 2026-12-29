// Real QtWebEngine probe for screen sharing (getDisplayMedia) in Hermes Browser.
//
// Usage: screen-share-qt-probe <accept|reject|deny|parent_close> <page-url>
//
// Uses the real app API (hq_app_init -> hq_profile_create -> hq_wv_create ->
// hq_wv_set_callbacks -> host/win -> hq_wv_load_url), clicks the page button with a real
// QTest mouse click, drives the native HqDeskReq source picker dialog, and prints one line
// `SCREEN_SHARE_RESULT {json}` with {attr, host, kind, dialog_seen, out}.
#include "hermes_qt.h"

#include <QAbstractButton>
#include <QApplication>
#include <QDialog>
#include <QDialogButtonBox>
#include <QEventLoop>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QListWidget>
#include <QTest>
#include <QTimer>
#include <QWebEnginePage>
#include <QWebEngineSettings>
#include <QWebEngineView>
#include <QWidget>

#include <cstdio>
#include <cstring>

static QString g_scenario;
static QString g_host;
static QString g_kind;
static QString g_out;
static bool g_dialogSeen = false;
static bool g_finished = false;
static bool g_attr = false;
static int g_outPolls = 0;
static HqWebView *g_wv = nullptr;
static QWebEngineView *g_view = nullptr;
static HqWin *g_win = nullptr;
static QEventLoop *g_loop = nullptr;

static void finish();

static void pollOut();

// hq_wv_eval_cb returns a JS string as the inside of a compact JSON array.
static QString evalString(const char *s) {
    if (!s) return QString();
    const QJsonDocument d = QJsonDocument::fromJson(QByteArray("[") + s + "]");
    if (d.isArray() && !d.array().isEmpty()) return d.array().at(0).toString();
    return QString::fromUtf8(s);
}

static void outCb(const char *s, void *) {
    const QString text = evalString(s);
    if (text.startsWith(QStringLiteral("OK ")) || text.startsWith(QStringLiteral("ERR ")) || ++g_outPolls > 120) {
        g_out = text;
        finish();
        return;
    }
    QTimer::singleShot(200, []() { pollOut(); });
}

static void pollOut() {
    if (g_finished || !g_wv) return;
    hq_wv_eval_cb(g_wv,
        "document.getElementById('out') ? document.getElementById('out').textContent : ''",
        outCb, nullptr);
}

static void driveDialog() {
    if (g_finished) return;
    for (QWidget *w : QApplication::topLevelWidgets()) {
        auto *dlg = qobject_cast<QDialog *>(w);
        if (!dlg || !dlg->isVisible()) continue;
        auto *list = dlg->findChild<QListWidget *>();
        auto *bb = dlg->findChild<QDialogButtonBox *>();
        if (!list || !bb) continue;
        g_dialogSeen = true;
        if (g_scenario == QStringLiteral("parent_close")) {
            QTimer::singleShot(200, []() {
                if (g_win) {
                    HqWin *w = g_win;
                    g_win = nullptr;
                    g_view = nullptr;
                    g_wv = nullptr;
                    hq_win_destroy(w);
                }
                QTimer::singleShot(500, []() { finish(); });
            });
            return;
        }
        if (g_scenario == QStringLiteral("reject")) {
            for (QAbstractButton *b : bb->buttons()) {
                if (bb->buttonRole(b) == QDialogButtonBox::RejectRole) {
                    b->click();
                    return;
                }
            }
        }
        QListWidgetItem *pick = nullptr;
        for (int i = 0; i < list->count(); ++i) {
            QListWidgetItem *it = list->item(i);
            if (it && it->data(Qt::UserRole).isValid() && it->data(Qt::UserRole + 1).isValid()) {
                pick = it;
                break;
            }
        }
        if (!pick) continue;
        list->setCurrentItem(pick);
        for (QAbstractButton *b : bb->buttons()) {
            if (bb->buttonRole(b) == QDialogButtonBox::AcceptRole) {
                b->click();
                return;
            }
        }
        return;
    }
    QTimer::singleShot(50, []() { driveDialog(); });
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
    if (g_scenario != QStringLiteral("parent_close")) QTimer::singleShot(150, []() { pollOut(); });
    // Safety net if the page never settles its promise.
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

static void permCb(const char *host, const char *kind, HqPermReq *req, void *) {
    if (g_host.isEmpty()) g_host = QString::fromUtf8(host ? host : "");
    g_kind = QString::fromUtf8(kind ? kind : "");
    hq_perm_reply(req, 1);
}

static void dmCb(const char *host, HqDeskReq *req, void *) {
    g_host = QString::fromUtf8(host ? host : "");
    if (g_scenario == QStringLiteral("deny")) {
        hq_deskreq_cancel(req);
        return;
    }
    hq_deskreq_pick(req, "Share screen", "Screens", "Windows", "Share", "Cancel", 0);
    QTimer::singleShot(150, []() { driveDialog(); });
}

static void finish() {
    if (g_finished) return;
    g_finished = true;
    QJsonObject o;
    o.insert(QStringLiteral("attr"), g_attr);
    o.insert(QStringLiteral("host"), g_host);
    o.insert(QStringLiteral("kind"), g_kind);
    o.insert(QStringLiteral("dialog_seen"), g_dialogSeen);
    o.insert(QStringLiteral("out"), g_out);
    const QByteArray line = QJsonDocument(o).toJson(QJsonDocument::Compact);
    std::fprintf(stdout, "SCREEN_SHARE_RESULT %s\n", line.constData());
    std::fflush(stdout);
    if (g_loop) g_loop->quit();
}

int main(int argc, char **argv) {
    if (argc < 3) {
        std::fprintf(stderr, "usage: %s <accept|reject|deny> <page-url>\n", argv[0]);
        return 2;
    }
    g_scenario = QString::fromLocal8Bit(argv[1]);
    const QByteArray url = QByteArray(argv[2]);

    hq_app_init("ac.najm.screensharetest", nullptr, nullptr, 1);
    if (!qobject_cast<QApplication *>(QCoreApplication::instance())) {
        std::fprintf(stderr, "hq_app_init did not create a QApplication\n");
        return 2;
    }

    HqProfile *prof = hq_profile_create("screenshare-test", nullptr, nullptr, 1);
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
    cbs.on_permission = permCb;
    cbs.on_desktop_media = dmCb;
    hq_wv_set_callbacks(wv, &cbs, nullptr);

    HqWin *win = hq_win_create("ScreenShareProbe", 900, 700, 1, 0, nullptr, nullptr, 0);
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
    g_attr = g_view->settings()->testAttribute(QWebEngineSettings::ScreenCaptureEnabled);
    g_win = win;

    QEventLoop loop;
    g_loop = &loop;
    hq_wv_load_url(wv, url.constData());
    QTimer::singleShot(45000, []() { finish(); });
    loop.exec();
    return 0;
}
