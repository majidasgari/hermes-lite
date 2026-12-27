// Real QtWebEngine probe for the PiP page-attach contract.
//
// Usage: pip-qt-probe <path/to/ui/pip.js> <path/to/page.html>
// Prints one line `PIP_QT_RESULT {...}` with measurements from a real QWebEngineView:
//   - pre-attach page state (scrolled)
//   - after window.__hlPipPageAttach
//   - after JS scrollTo / scrollTop attempts
//   - after real QWheelEvent + PageDown
//   - after resizing the host window/view
//   - after re-parenting the live QWebEngineView into a second top-level window
//   - after window.__hlPipPageDetach (styles/scroll/controls restored)
//   - after the temporary restore timers, a scrollTo works again
//   - after reloading the live view and re-running attach on load-finished (new document
//     has no toolbar/attached state until the app's on_load handler runs it)
//
// The page used by tests/pip-qt.js lives inside an open shadow root with transformed
// ancestors and a scrolling document, i.e. the combination that broke before the fix.
#include <QApplication>
#include <QCoreApplication>
#include <QEventLoop>
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QKeyEvent>
#include <QScreen>
#include <QTimer>
#include <QUrl>
#include <QVBoxLayout>
#include <QWebEnginePage>
#include <QWebEngineSettings>
#include <QWebEngineView>
#include <QWidget>
#include <QWheelEvent>

#include <cstdio>

static void waitMs(int ms) {
    QEventLoop loop;
    QTimer::singleShot(ms, &loop, &QEventLoop::quit);
    loop.exec();
}

static QString runJs(QWebEngineView *view, const QString &code, int timeoutMs = 8000) {
    QString out;
    bool done = false;
    QEventLoop loop;
    view->page()->runJavaScript(code, [&](const QVariant &v) {
        if (v.isNull() || !v.isValid()) out = QStringLiteral("null");
        else out = v.toString();
        done = true;
        loop.quit();
    });
    QTimer::singleShot(timeoutMs, &loop, [&]() { if (!done) loop.quit(); });
    if (!done) loop.exec();
    return out;
}

static bool waitForJsTrue(QWebEngineView *view, const QString &expr, int timeoutMs) {
    for (int elapsed = 0; elapsed < timeoutMs; elapsed += 100) {
        if (runJs(view, expr, 1000) == QStringLiteral("true")) return true;
        waitMs(100);
    }
    return false;
}

static QJsonObject metrics(QWebEngineView *view) {
    const QString code = QStringLiteral(R"JS((function(){
      var v = window.__v;
      if (!v) return JSON.stringify({ missing: true });
      var r = v.getBoundingClientRect();
      var style = function(el) { return el ? getComputedStyle(el) : null; };
      return JSON.stringify({
        iw: innerWidth, ih: innerHeight,
        rect: { x: r.x, y: r.y, w: r.width, h: r.height },
        sx: scrollX, sy: scrollY,
        dt: document.documentElement.scrollTop,
        bt: document.body ? document.body.scrollTop : 0,
        htmlO: getComputedStyle(document.documentElement).overflowY,
        bodyO: document.body ? getComputedStyle(document.body).overflowY : null,
        vPos: getComputedStyle(v).position,
        vStyle: v.getAttribute('style'),
        htmlStyle: document.documentElement.getAttribute('style'),
        bodyStyle: document.body ? document.body.getAttribute('style') : null,
        wrapStyle: window.__wrap ? window.__wrap.getAttribute('style') : null,
        hostStyle: window.__host ? window.__host.getAttribute('style') : null,
        wrapTransform: window.__wrap ? getComputedStyle(window.__wrap).transform : null,
        hostTransform: window.__host ? getComputedStyle(window.__host).transform : null,
        sibVis: window.__sib ? getComputedStyle(window.__sib).visibility : null,
        sibOpacity: window.__sib ? getComputedStyle(window.__sib).opacity : null,
        controls: v.controls,
        attached: !!window.__hlPipAttached,
        time: v.currentTime, paused: v.paused, ready: v.readyState,
        vw: v.videoWidth, vh: v.videoHeight,
        loadstarts: window.__loadstarts || 0,
        emptied: window.__emptied || 0,
        docId: window.__docId || '',
        sameVideo: window.__v0 === v,
        ui: !!document.getElementById('hl-pip-ui'),
        styleTag: !!document.getElementById('hl-pip-style'),
        activeAttr: v.getAttribute('data-hl-pip-active'),
        wrapAnc: window.__wrap ? window.__wrap.getAttribute('data-hl-pip-anc') : null,
        hostAnc: window.__host ? window.__host.getAttribute('data-hl-pip-anc') : null,
        ancCount: document.querySelectorAll('[data-hl-pip-anc]').length,
        othersHidden: window.__sib ? getComputedStyle(window.__sib).visibility : '',
      });
    })())JS");
    const QString raw = runJs(view, code);
    QJsonDocument doc = QJsonDocument::fromJson(raw.toUtf8());
    return doc.isObject() ? doc.object() : QJsonObject{{QStringLiteral("parseError"), raw}};
}

int main(int argc, char **argv) {
    QCoreApplication::setAttribute(Qt::AA_ShareOpenGLContexts);
    QApplication app(argc, argv);
    if (argc < 3) {
        std::fprintf(stderr, "usage: %s pip.js page.html\n", argv[0]);
        return 2;
    }
    const QString pipPath = QString::fromLocal8Bit(argv[1]);
    const QString pagePath = QString::fromLocal8Bit(argv[2]);
    QFile pf(pipPath);
    if (!pf.open(QIODevice::ReadOnly)) {
        std::fprintf(stderr, "cannot read %s\n", argv[1]);
        return 2;
    }
    const QString pipJs = QString::fromUtf8(pf.readAll());

    QWidget winA;
    winA.resize(900, 600);
    auto *layout = new QVBoxLayout(&winA);
    layout->setContentsMargins(0, 0, 0, 0);
    auto *view = new QWebEngineView(&winA);
    view->settings()->setAttribute(QWebEngineSettings::JavascriptEnabled, true);
    view->settings()->setAttribute(QWebEngineSettings::PlaybackRequiresUserGesture, false);
    layout->addWidget(view);
    winA.show();

    view->load(QUrl::fromLocalFile(pagePath));
    waitForJsTrue(view, QStringLiteral("document.readyState === 'complete' && !!window.__v"), 15000);
    waitMs(1200);

    // Start scrolled so Detach's scroll restoration is observable.
    runJs(view, QStringLiteral("window.scrollTo(0, 240); 'ok'"));
    waitMs(200);

    QJsonObject result;
    result.insert(QStringLiteral("pre"), metrics(view));

    const QString attach = pipJs +
        QStringLiteral("\n;window.__hlPipPageAttach({labels:{back:'B',close:'C',play:'P',pause:'Q'}, "
                       "src:(window.__v.currentSrc || window.__v.src)}); true");
    runJs(view, attach, 10000);
    result.insert(QStringLiteral("attachReturned"), QJsonValue(true));
    const bool attached = waitForJsTrue(view, QStringLiteral("!!window.__hlPipAttached"), 6000);
    result.insert(QStringLiteral("attached"), attached);
    waitMs(500);
    result.insert(QStringLiteral("afterAttach"), metrics(view));

    // 1) programmatic scroll attempts
    runJs(view, QStringLiteral(
        "window.scrollTo(0, 800);"
        "document.documentElement.scrollTop = 600;"
        "document.body.scrollTop = 600;"
        "window.scrollBy(0, 400); 'ok'"), 3000);
    waitMs(250);
    result.insert(QStringLiteral("afterScrollJs"), metrics(view));

    // 2) real wheel event delivered through Qt to the web engine
    {
        const QPointF pos(view->width() / 2.0, view->height() / 2.0);
        const QPointF global = view->mapToGlobal(pos.toPoint());
        QWheelEvent wheel(pos, global, QPoint(0, 0), QPoint(0, -720),
                          Qt::NoButton, Qt::NoModifier, Qt::NoScrollPhase, false);
        QCoreApplication::sendEvent(view, &wheel);
    }
    waitMs(300);
    result.insert(QStringLiteral("afterWheel"), metrics(view));

    // 3) real keyboard scroll key
    view->setFocus();
    {
        QKeyEvent press(QEvent::KeyPress, Qt::Key_PageDown, Qt::NoModifier);
        QCoreApplication::sendEvent(view, &press);
        QKeyEvent release(QEvent::KeyRelease, Qt::Key_PageDown, Qt::NoModifier);
        QCoreApplication::sendEvent(view, &release);
    }
    waitMs(300);
    result.insert(QStringLiteral("afterKey"), metrics(view));

    // 4) resize the host window/view
    winA.resize(760, 520);
    waitMs(700);
    result.insert(QStringLiteral("afterResize"), metrics(view));

    // 5) move the live view into a second top-level window like hq_wv_reparent_to_win
    auto *winB = new QWidget(nullptr, Qt::FramelessWindowHint | Qt::WindowStaysOnTopHint);
    winB->resize(480, 270);
    winB->move(40, 40);
    winB->show();
    waitMs(150);
    layout->removeWidget(view);
    view->setParent(winB);
    view->setGeometry(0, 0, winB->width(), winB->height());
    view->show();
    winB->show();
    waitMs(1100);
    result.insert(QStringLiteral("afterReparent"), metrics(view));
    // Resize the PiP window: HqWindowWidget does the same for its base webview, and the
    // page-attach isolation must keep filling the new viewport without scrolling.
    winB->resize(420, 300);
    view->setGeometry(0, 0, 420, 300);
    waitMs(600);
    result.insert(QStringLiteral("afterReparentResize"), metrics(view));

    // 6) detach: styles, controls and scroll must come back
    runJs(view, QStringLiteral("window.__hlPipPageDetach(); true"), 5000);
    waitMs(500);
    result.insert(QStringLiteral("afterDetach"), metrics(view));

    // 7) once the temporary restore timers have expired the page is scrollable again
    waitMs(1200);
    runJs(view, QStringLiteral("window.scrollTo(0, 320); 'ok'"), 3000);
    waitMs(250);
    result.insert(QStringLiteral("afterDetachScroll"), metrics(view));

    // 8) reload the live view (as a navigation inside PiP does): the fresh document has no
    // attached state/toolbar until the app's on_load handler re-runs the attach.
    runJs(view, attach, 10000);
    waitForJsTrue(view, QStringLiteral("!!window.__hlPipAttached"), 5000);
    waitMs(300);
    {
        QEventLoop loadLoop;
        QObject::connect(view, &QWebEngineView::loadFinished, &loadLoop, [&](bool) { loadLoop.quit(); });
        view->reload();
        QTimer::singleShot(15000, &loadLoop, &QEventLoop::quit);
        loadLoop.exec();
    }
    waitMs(600);
    result.insert(QStringLiteral("afterReloadBeforeAttach"), metrics(view));
    runJs(view, attach, 10000);
    waitForJsTrue(view, QStringLiteral("!!window.__hlPipAttached"), 6000);
    waitMs(400);
    result.insert(QStringLiteral("afterReloadReattach"), metrics(view));

    const QByteArray out = QJsonDocument(result).toJson(QJsonDocument::Compact);
    std::printf("PIP_QT_RESULT %s\n", out.constData());
    std::fflush(stdout);

    winB->hide();
    view->setParent(nullptr);
    view->deleteLater();
    delete winB;
    QTimer::singleShot(150, &app, &QCoreApplication::quit);
    return app.exec();
}
