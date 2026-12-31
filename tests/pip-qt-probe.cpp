// Real QtWebEngine probe for the live captureStream() PiP mirror contract.
//
// Usage: pip-qt-probe <path/to/ui/pip.js> <path/to/page.html>
// Prints one line `PIP_QT_RESULT {...}` with measurements from a real QWebEngineView
// under QT_QUICK_BACKEND=software:
//   - creates a brand-new QWebEngineView inside a second frameless always-on-top window
//     via QWebEnginePage::createWindow() (matching src/main.rs PipKind::Mirror)
//   - runs window.__hlPipMirrorOpen() in ApplicationWorld
//   - verifies real rendered colorful pixels in the PiP window (both visible and when
//     the source tab is switched to the background!)
//   - verifies the source HTML page is completely untouched and still scrollable
//   - verifies play/pause control and clean close without reloading the source video

#include <QApplication>
#include <QEventLoop>
#include <QFile>
#include <QImage>
#include <QJsonDocument>
#include <QJsonObject>
#include <QPointer>
#include <QStackedWidget>
#include <QTimer>
#include <QUrl>
#include <QVBoxLayout>
#include <QWebEnginePage>
#include <QWebEngineProfile>
#include <QWebEngineScript>
#include <QWebEngineSettings>
#include <QWebEngineView>
#include <QWidget>
#include <cstdio>

static QVariant runJs(QWebEnginePage *p, const QString &js, quint32 world = QWebEngineScript::ApplicationWorld, int ms = 5000) {
    QEventLoop loop;
    QVariant res;
    QTimer t;
    t.setSingleShot(true);
    QObject::connect(&t, &QTimer::timeout, &loop, &QEventLoop::quit);
    p->runJavaScript(js, world, [&](const QVariant &v) {
        res = v;
        loop.quit();
    });
    t.start(ms);
    loop.exec();
    return res;
}

static void pump(int ms) {
    QEventLoop loop;
    QTimer::singleShot(ms, &loop, &QEventLoop::quit);
    loop.exec();
}

static int countColorfulPixels(const QImage &img) {
    int n = 0;
    for (int y = 0; y < img.height(); y += 4) {
        for (int x = 0; x < img.width(); x += 4) {
            QRgb c = img.pixel(x, y);
            int r = qRed(c), g = qGreen(c), b = qBlue(c);
            if (qAbs(r - g) > 25 || qAbs(g - b) > 25 || qAbs(r - b) > 25) n++;
        }
    }
    return n;
}

class PipMirrorPage final : public QWebEnginePage {
public:
    QWebEnginePage *pendingPip = nullptr;
    using QWebEnginePage::QWebEnginePage;
protected:
    QWebEnginePage *createWindow(WebWindowType) override {
        if (pendingPip) {
            auto *p = pendingPip;
            pendingPip = nullptr;
            return p;
        }
        return nullptr;
    }
};

static QJsonObject srcMetrics(QWebEnginePage *page) {
    const QString js = QStringLiteral(R"JS(
        JSON.stringify((function(){
          const host = document.getElementById('host');
          const sr = host ? host.shadowRoot : null;
          const wrap = sr ? sr.querySelector('#w') : null;
          const sib = sr ? sr.querySelector('#sib') : null;
          const v = sr ? sr.querySelector('#v') : null;
          return {
            docId: document.documentElement.getAttribute('data-doc-id') || '',
            sy: Math.round(window.scrollY),
            keepText: (document.getElementById('keep') || {}).textContent || '',
            htmlStyle: document.documentElement.getAttribute('style'),
            bodyStyle: document.body.getAttribute('style'),
            sibVis: sib ? getComputedStyle(sib).visibility : '',
            hostTransform: host ? getComputedStyle(host).transform : '',
            wrapTransform: wrap ? getComputedStyle(wrap).transform : '',
            controls: v ? !!v.controls : false,
            paused: v ? !!v.paused : true,
            time: v ? (v.currentTime || 0) : 0,
            ready: v ? (v.readyState || 0) : 0,
            vw: v ? (v.videoWidth || 0) : 0,
            loadstarts: Number(document.documentElement.getAttribute('data-ls') || '0'),
            emptied: Number(document.documentElement.getAttribute('data-em') || '0'),
            attached: !!window.__hlPipAttached,
            frames: window.__pipFrames || 0,
            phExists: !!document.getElementById('hl-pip-placeholder'),
            phDisplay: (function(){ const p = document.getElementById('hl-pip-placeholder'); return p ? p.style.display : ''; })(),
            phRect: (function(){ const p = document.getElementById('hl-pip-placeholder'); if (!p) return null; const r = p.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; })(),
            vRect: (function(){ if (!v) return null; const r = v.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; })(),
          };
        })())
    )JS");
    return QJsonDocument::fromJson(runJs(page, js, QWebEngineScript::ApplicationWorld).toString().toUtf8()).object();
}

static QJsonObject pipMetrics(QWebEnginePage *page) {
    const QString js = QStringLiteral(R"JS(
        JSON.stringify((function(){
          const pv = document.getElementById('pip-video');
          const r = pv ? pv.getBoundingClientRect() : null;
          return {
            iw: window.innerWidth,
            ih: window.innerHeight,
            sx: Math.round(window.scrollX),
            sy: Math.round(window.scrollY),
            hasVideo: !!pv,
            hasStream: !!(pv && pv.srcObject),
            hasUi: !!document.getElementById('hl-pip-ui'),
            rect: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null,
          };
        })())
    )JS");
    return QJsonDocument::fromJson(runJs(page, js, QWebEngineScript::MainWorld).toString().toUtf8()).object();
}

int main(int argc, char **argv) {
    if (argc < 3) {
        std::fprintf(stderr, "usage: %s pip.js page.html\n", argv[0]);
        return 2;
    }
    QCoreApplication::setAttribute(Qt::AA_ShareOpenGLContexts);
    QApplication app(argc, argv);

    QFile pf(QString::fromLocal8Bit(argv[1]));
    if (!pf.open(QIODevice::ReadOnly)) {
        std::fprintf(stderr, "cannot read pip.js\n");
        return 2;
    }
    const QString pipJs = QString::fromUtf8(pf.readAll());
    const QUrl pageUrl = QUrl::fromLocalFile(QString::fromLocal8Bit(argv[2]));

    auto *prof = new QWebEngineProfile(&app);

    QWidget mainWin;
    mainWin.resize(900, 700);
    auto *lay = new QVBoxLayout(&mainWin);
    auto *stack = new QStackedWidget(&mainWin);
    lay->addWidget(stack);

    auto *mainView = new QWebEngineView(prof);
    auto *mainPage = new PipMirrorPage(prof, mainView);
    mainView->setPage(mainPage);
    mainPage->settings()->setAttribute(QWebEngineSettings::JavascriptCanOpenWindows, true);
    mainPage->settings()->setAttribute(QWebEngineSettings::PlaybackRequiresUserGesture, false);

    auto *otherTab = new QWidget();
    stack->addWidget(mainView);
    stack->addWidget(otherTab);
    stack->setCurrentWidget(mainView);
    mainWin.show();

    QEventLoop loadLoop;
    QObject::connect(mainView, &QWebEngineView::loadFinished, &loadLoop, &QEventLoop::quit);
    mainView->load(pageUrl);
    loadLoop.exec();

    // Wait for real video to start playing.
    for (int i = 0; i < 40; ++i) {
        if (runJs(mainPage, "window.__v && window.__v.readyState>=2 && window.__v.currentTime>0.15", QWebEngineScript::MainWorld).toBool()) break;
        pump(100);
    }
    // Pre-scroll source page.
    runJs(mainPage, "window.scrollTo(0, 240)", QWebEngineScript::ApplicationWorld);
    pump(150);
    QJsonObject pre = srcMetrics(mainPage);

    // Create the frameless always-on-top PiP window with a fresh QWebEngineView.
    auto *pipWin = new QWidget(nullptr, Qt::Window | Qt::FramelessWindowHint | Qt::WindowStaysOnTopHint);
    pipWin->resize(480, 270);
    auto *pipView = new QWebEngineView(prof, pipWin);
    auto *pipPage = new QWebEnginePage(prof, pipView);
    pipView->setPage(pipPage);
    pipPage->settings()->setAttribute(QWebEngineSettings::PlaybackRequiresUserGesture, false);
    pipView->setGeometry(0, 0, 480, 270);
    pipView->show();
    pipWin->show();
    mainPage->pendingPip = pipPage;

    const QString openJs = pipJs +
        QStringLiteral("\n;window.__hlPipMirrorOpen({labels:{back:'B',close:'C',play:'P',pause:'Q'}, width:480, height:270});"
                       "if(window.__hlPipMirror&&window.__hlPipMirror.pv){"
                       "  window.__pipFrames=0;"
                       "  const pv=window.__hlPipMirror.pv;"
                       "  if(pv.requestVideoFrameCallback){const t=()=>{window.__pipFrames++;if(!window.__hlPipMirror||!window.__hlPipMirror.closed)pv.requestVideoFrameCallback(t);};pv.requestVideoFrameCallback(t);}"
                       "}");
    runJs(mainPage, openJs, QWebEngineScript::ApplicationWorld, 6000);
    pump(700);

    QJsonObject srcAfterOpen = srcMetrics(mainPage);
    QJsonObject pipAfterOpen = pipMetrics(pipPage);
    int pxVis = countColorfulPixels(pipWin->grab().toImage());

    // Resize PiP window to 420x300.
    pipWin->resize(420, 300);
    pipView->setGeometry(0, 0, 420, 300);
    pump(250);
    QJsonObject pipAfterResize = pipMetrics(pipPage);

    // Scroll source video off-screen (verifies source page stays scrollable!).
    runJs(mainPage, "window.scrollTo(0, 1800)", QWebEngineScript::ApplicationWorld);
    pump(500);
    QJsonObject srcAfterScroll = srcMetrics(mainPage);

    // Switch to another tab (background tab!).
    stack->setCurrentWidget(otherTab);
    pump(800);
    QJsonObject srcBg1 = srcMetrics(mainPage);
    pump(800);
    QJsonObject srcBg2 = srcMetrics(mainPage);
    int pxBg = countColorfulPixels(pipWin->grab().toImage());

    // Toggle play/pause via PiP toolbar button.
    runJs(mainPage, "window.__hlPipMirror.pop.document.getElementById('pip-play').click()", QWebEngineScript::ApplicationWorld);
    pump(150);
    QJsonObject srcPaused = srcMetrics(mainPage);
    runJs(mainPage, "window.__hlPipMirror.pop.document.getElementById('pip-play').click()", QWebEngineScript::ApplicationWorld);
    pump(150);
    QJsonObject srcResumed = srcMetrics(mainPage);

    // Toggle placeholder off live and verify it disappears without stopping video.
    runJs(mainPage, "window.__hlPipSetPlaceholder(false)", QWebEngineScript::ApplicationWorld);
    pump(150);
    QJsonObject srcPhOff = srcMetrics(mainPage);

    // Close mirror cleanly.
    runJs(mainPage, "window.__hlPipMirrorClose()", QWebEngineScript::ApplicationWorld);
    pump(200);
    QJsonObject srcAfterClose = srcMetrics(mainPage);

    stack->setCurrentWidget(mainView);
    delete pipWin;

    QJsonObject result;
    result.insert("pre", pre);
    result.insert("srcAfterOpen", srcAfterOpen);
    result.insert("pipAfterOpen", pipAfterOpen);
    result.insert("pipAfterResize", pipAfterResize);
    result.insert("srcAfterScroll", srcAfterScroll);
    result.insert("srcBg1", srcBg1);
    result.insert("srcBg2", srcBg2);
    result.insert("srcPaused", srcPaused);
    result.insert("srcResumed", srcResumed);
    result.insert("srcPhOff", srcPhOff);
    result.insert("srcAfterClose", srcAfterClose);
    result.insert("pxVis", pxVis);
    result.insert("pxBg", pxBg);

    const QByteArray out = QJsonDocument(result).toJson(QJsonDocument::Compact);
    std::printf("PIP_QT_RESULT %s\n", out.constData());
    return 0;
}
