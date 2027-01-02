#include "hermes_qt.h"

#include <QApplication>
#include <QAuthenticator>
#include <QBuffer>
#include <QByteArray>
#include <QCheckBox>
#include <QClipboard>
#include <QColor>
#include <QCryptographicHash>
#include <QContextMenuEvent>
#include <QCoreApplication>
#include <QCursor>
#include <QDateTime>
#include <QDialog>
#include <QDialogButtonBox>
#include <QDir>
#include <QEvent>
#include <QFile>
#include <QFileDialog>
#include <QFontMetrics>
#include <QFormLayout>
#include <QFrame>
#include <QGuiApplication>
#include <QHBoxLayout>
#include <QHoverEvent>
#include <QIcon>
#include <QImage>
#include <QInputDialog>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QKeyEvent>
#include <QLabel>
#include <QLineEdit>
#include <QListWidget>
#include <QMediaCaptureSession>
#include <QMenu>
#include <QMessageBox>
#include <QMimeData>
#include <QMouseEvent>
#include <QNetworkCookie>
#include <QNetworkProxy>
#include <QPainter>
#include <QPainterPath>
#include <QPalette>
#include <QPointer>
#include <QPageLayout>
#include <QPageSize>
#include <QPrintDialog>
#include <QPrinter>
#include <QProxyStyle>
#include <QPushButton>
#include <QRegularExpression>
#include <QScreen>
#include <QScreenCapture>
#include <QShowEvent>
#include <QSslCertificate>
#include <QSslCertificateExtension>
#include <QTest>
#include <QSslCipher>
#include <QSslConfiguration>
#include <QSslError>
#include <QSslKey>
#include <QSslSocket>
#include <QStackedWidget>
#include <QStyleHints>
#include <QStyleOptionMenuItem>
#include <QStringList>
#include <QTextOption>
#include <QTimeZone>
#include <QTimer>
#include <QUrl>
#include <QVBoxLayout>
#include <QWheelEvent>
#include <QWindow>

#include <QtWaylandClient/private/qwaylandwindow_p.h>
#include <QtWaylandClient/private/qwaylandshellsurface_p.h>

#include <QWebChannel>
#include <QWebEngineCertificateError>
#include <QWebEngineContextMenuRequest>
#include <QWebEngineCookieStore>
#include <QWebEngineDownloadRequest>
#include <QVideoFrame>
#include <QVideoSink>
#include <QWebEngineDesktopMediaRequest>
#include <QWebEngineFindTextResult>
#include <QWebEngineFullScreenRequest>
#include <QWebEngineHistory>
#include <QWebEngineLoadingInfo>
#include <QWebEngineNotification>
#include <QWebEnginePage>
#include <QWebEnginePermission>
#include <QWebEngineRegisterProtocolHandlerRequest>
#include <QWebEngineWebAuthUxRequest>
#include <QWebEngineProfile>
#include <QWebEngineProfileBuilder>
#include <QWebEngineScript>
#include <QWebEngineScriptCollection>
#include <QWebEngineSettings>
#include <QWebEngineUrlRequestInfo>
#include <QWebEngineUrlRequestInterceptor>
#include <QWebEngineUrlRequestJob>
#include <QWebEngineUrlScheme>
#include <QWebEngineUrlSchemeHandler>
#include <QWebEngineView>

#include <atomic>
#include <cstring>
#include <memory>
#include <mutex>
#include <shared_mutex>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace {

QApplication *g_app = nullptr;
std::mutex g_ui_mutex;
std::unordered_map<std::string, QByteArray> g_ui_html;
std::mutex g_timer_mutex;
std::unordered_map<uint64_t, QPointer<QTimer>> g_timers;
uint64_t g_next_timer_id = 1;
QString g_qwebchannel_js;

std::atomic<bool> g_adblock_enabled{true};
std::atomic<uint64_t> g_adblock_blocked{0};
std::atomic<uint64_t> g_adblock_rule_count{0};
std::shared_mutex g_adblock_mutex;
std::unordered_set<std::string> g_adblock_domains;
std::unordered_set<std::string> g_adblock_exceptions;
std::unordered_set<std::string> g_adblock_allowlist;
std::unordered_map<std::string, uint64_t> g_adblock_host_counts;
std::vector<QRegularExpression> g_adblock_regexes;
QString g_adblock_cosmetic_css;

static std::shared_mutex g_identity_mutex;
static QJsonObject g_identity_cfg;
static QString g_widevine_path;
static QString g_extra_chromium_flags;

static QString detect_widevine_path() {
    const QByteArray env = qgetenv("HERMES_WIDEVINE_PATH");
    if (!env.isEmpty()) {
        const QString p = QString::fromUtf8(env);
        if (QFile::exists(p)) return p;
    }
    const QString home = QDir::homePath();
    const QStringList candidates = {
        home + QStringLiteral("/.local/share/hermes-lite/WidevineCdm/libwidevinecdm.so"),
        QStringLiteral("/opt/google/chrome/WidevineCdm/_platform_specific/linux_x64/libwidevinecdm.so"),
        QStringLiteral("/opt/microsoft/msedge/WidevineCdm/_platform_specific/linux_x64/libwidevinecdm.so"),
        QStringLiteral("/usr/lib/chromium/WidevineCdm/_platform_specific/linux_x64/libwidevinecdm.so"),
        QStringLiteral("/usr/lib/qt6/plugins/ppapi/libwidevinecdm.so"),
    };
    for (const QString &p : candidates) {
        if (QFile::exists(p)) return p;
    }
    return QString();
}

static std::mutex g_custom_ca_mutex;
static QList<QSslCertificate> g_custom_cas;
static std::once_flag g_sys_ca_once;
static QList<QSslCertificate> g_system_cas;

static QList<QSslCertificate> system_ca_certs() {
    std::call_once(g_sys_ca_once, []() {
        g_system_cas = QSslConfiguration::systemCaCertificates();
    });
    return g_system_cas;
}

static QString colon_hex(const QByteArray &raw) {
    QByteArray hex = raw.toHex().toUpper();
    QString out;
    out.reserve(hex.size() + hex.size() / 2);
    for (int i = 0; i < hex.size(); i += 2) {
        if (!out.isEmpty()) out.append(QLatin1Char(':'));
        out.append(QLatin1Char(hex.at(i)));
        if (i + 1 < hex.size()) out.append(QLatin1Char(hex.at(i + 1)));
    }
    return out;
}

static QString format_variant_value(const QVariant &v, int depth = 0) {
    if (depth > 4 || !v.isValid() || v.isNull()) return QString();
    switch (v.typeId()) {
        case QMetaType::QByteArray: {
            const QByteArray ba = v.toByteArray();
            return colon_hex(ba);
        }
        case QMetaType::QString:
            return v.toString();
        case QMetaType::Bool:
            return v.toBool() ? QStringLiteral("true") : QStringLiteral("false");
        case QMetaType::QVariantList: {
            QStringList parts;
            for (const QVariant &it : v.toList()) {
                QString s = format_variant_value(it, depth + 1);
                if (!s.isEmpty()) parts.append(s);
            }
            return parts.join(QStringLiteral("\n"));
        }
        case QMetaType::QStringList:
            return v.toStringList().join(QStringLiteral("\n"));
        case QMetaType::QVariantMap: {
            QStringList lines;
            const QVariantMap m = v.toMap();
            for (auto it = m.cbegin(); it != m.cend(); ++it) {
                lines.append(QStringLiteral("%1: %2").arg(it.key(), format_variant_value(it.value(), depth + 1)));
            }
            return lines.join(QStringLiteral("\n"));
        }
        default:
            return v.toString();
    }
}

static QString ssl_protocol_name(QSsl::SslProtocol p) {
    switch (p) {
        case QSsl::TlsV1_3: return QStringLiteral("TLS 1.3");
        case QSsl::TlsV1_2: return QStringLiteral("TLS 1.2");
        case QSsl::TlsV1_1: return QStringLiteral("TLS 1.1");
        case QSsl::TlsV1_0: return QStringLiteral("TLS 1.0");
        case QSsl::DtlsV1_2: return QStringLiteral("DTLS 1.2");
        case QSsl::DtlsV1_0: return QStringLiteral("DTLS 1.0");
        case QSsl::TlsV1_3OrLater: return QStringLiteral("TLS 1.3+");
        case QSsl::TlsV1_2OrLater: return QStringLiteral("TLS 1.2+");
        case QSsl::SecureProtocols: return QStringLiteral("TLS");
        default: return QStringLiteral("Unknown");
    }
}

static QString ssl_key_algo_name(QSsl::KeyAlgorithm a) {
    switch (a) {
        case QSsl::Rsa: return QStringLiteral("RSA");
        case QSsl::Dsa: return QStringLiteral("DSA");
        case QSsl::Ec: return QStringLiteral("EC (Elliptic Curve)");
        case QSsl::Dh: return QStringLiteral("DH");
        default: return QStringLiteral("Opaque");
    }
}

static QJsonObject cert_info_obj(const QSslCertificate &c, bool is_subject) {
    auto get = [&](QSslCertificate::SubjectInfo f) -> QString {
        return (is_subject ? c.subjectInfo(f) : c.issuerInfo(f)).join(QStringLiteral(", "));
    };
    QJsonObject o;
    const QString cn = get(QSslCertificate::CommonName);
    const QString org = get(QSslCertificate::Organization);
    const QString ou = get(QSslCertificate::OrganizationalUnitName);
    const QString l = get(QSslCertificate::LocalityName);
    const QString st = get(QSslCertificate::StateOrProvinceName);
    const QString country = get(QSslCertificate::CountryName);
    const QString email = get(QSslCertificate::EmailAddress);
    o.insert(QStringLiteral("cn"), cn);
    o.insert(QStringLiteral("o"), org);
    o.insert(QStringLiteral("ou"), ou);
    o.insert(QStringLiteral("l"), l);
    o.insert(QStringLiteral("st"), st);
    o.insert(QStringLiteral("c"), country);
    o.insert(QStringLiteral("email"), email);
    o.insert(QStringLiteral("displayName"), is_subject ? c.subjectDisplayName() : c.issuerDisplayName());
    QStringList dn;
    if (!cn.isEmpty()) dn << QStringLiteral("CN=%1").arg(cn);
    if (!ou.isEmpty()) dn << QStringLiteral("OU=%1").arg(ou);
    if (!org.isEmpty()) dn << QStringLiteral("O=%1").arg(org);
    if (!l.isEmpty()) dn << QStringLiteral("L=%1").arg(l);
    if (!st.isEmpty()) dn << QStringLiteral("ST=%1").arg(st);
    if (!country.isEmpty()) dn << QStringLiteral("C=%1").arg(country);
    if (!email.isEmpty()) dn << QStringLiteral("E=%1").arg(email);
    o.insert(QStringLiteral("dn"), dn.join(QStringLiteral(", ")));
    return o;
}

static QJsonObject cert_to_json(const QSslCertificate &c) {
    QJsonObject obj;
    if (c.isNull()) return obj;
    obj.insert(QStringLiteral("subject"), cert_info_obj(c, true));
    obj.insert(QStringLiteral("issuer"), cert_info_obj(c, false));
    obj.insert(QStringLiteral("version"), QString::fromUtf8(c.version()));
    obj.insert(QStringLiteral("serialNumber"), QString::fromUtf8(c.serialNumber()).toUpper());
    const QDateTime nb = c.effectiveDate().toUTC();
    const QDateTime na = c.expiryDate().toUTC();
    obj.insert(QStringLiteral("notBefore"), nb.toString(Qt::ISODate));
    obj.insert(QStringLiteral("notAfter"), na.toString(Qt::ISODate));
    obj.insert(QStringLiteral("notBeforeTs"), static_cast<qint64>(nb.toSecsSinceEpoch()));
    obj.insert(QStringLiteral("notAfterTs"), static_cast<qint64>(na.toSecsSinceEpoch()));
    obj.insert(QStringLiteral("isSelfSigned"), c.isSelfSigned());
    obj.insert(QStringLiteral("isBlacklisted"), c.isBlacklisted());
    obj.insert(QStringLiteral("sha256"), colon_hex(c.digest(QCryptographicHash::Sha256)));
    obj.insert(QStringLiteral("sha1"), colon_hex(c.digest(QCryptographicHash::Sha1)));

    const QSslKey pk = c.publicKey();
    QJsonObject pkObj;
    pkObj.insert(QStringLiteral("algorithm"), ssl_key_algo_name(pk.algorithm()));
    pkObj.insert(QStringLiteral("bits"), pk.length());
    pkObj.insert(QStringLiteral("pem"), QString::fromUtf8(pk.toPem()));
    obj.insert(QStringLiteral("publicKey"), pkObj);

    QJsonArray sans;
    const auto altNames = c.subjectAlternativeNames();
    for (auto it = altNames.cbegin(); it != altNames.cend(); ++it) {
        QJsonObject s;
        QString t;
        switch (it.key()) {
            case QSsl::DnsEntry: t = QStringLiteral("DNS"); break;
            case QSsl::EmailEntry: t = QStringLiteral("Email"); break;
            case QSsl::IpAddressEntry: t = QStringLiteral("IP"); break;
            default: t = QStringLiteral("Other"); break;
        }
        s.insert(QStringLiteral("type"), t);
        s.insert(QStringLiteral("value"), it.value());
        sans.append(s);
    }
    obj.insert(QStringLiteral("san"), sans);

    QJsonArray exts;
    for (const QSslCertificateExtension &ext : c.extensions()) {
        QJsonObject e;
        e.insert(QStringLiteral("name"), ext.name());
        e.insert(QStringLiteral("oid"), ext.oid());
        e.insert(QStringLiteral("critical"), ext.isCritical());
        e.insert(QStringLiteral("value"), format_variant_value(ext.value()));
        exts.append(e);
    }
    obj.insert(QStringLiteral("extensions"), exts);
    obj.insert(QStringLiteral("pem"), QString::fromUtf8(c.toPem()));
    obj.insert(QStringLiteral("text"), c.toText());
    return obj;
}

static QJsonArray cert_chain_to_json(const QList<QSslCertificate> &chain) {
    QJsonArray arr;
    for (const QSslCertificate &c : chain) {
        if (!c.isNull()) arr.append(cert_to_json(c));
    }
    return arr;
}

static void copy_str_to_buf(const QString &s, char *buf, size_t cap) {
    if (!buf || cap == 0) return;
    QByteArray utf8 = s.toUtf8();
    size_t n = static_cast<size_t>(utf8.size());
    if (n >= cap) n = cap - 1;
    memcpy(buf, utf8.constData(), n);
    buf[n] = '\0';
}

static QString js_string_literal(const QString &s) {
    QJsonArray arr;
    arr.append(s);
    const QByteArray b = QJsonDocument(arr).toJson(QJsonDocument::Compact);
    return QString::fromUtf8(b.mid(1, b.size() - 2));
}

static uint32_t qt_mods_to_hq(Qt::KeyboardModifiers m) {
    uint32_t out = 0;
    if (m & Qt::ControlModifier) out |= HQ_MOD_CTRL;
    if (m & Qt::ShiftModifier) out |= HQ_MOD_SHIFT;
    if (m & Qt::AltModifier) out |= HQ_MOD_ALT;
    if (m & Qt::MetaModifier) out |= HQ_MOD_SUPER;
    return out;
}

static bool host_in_set(const std::unordered_set<std::string> &set, const QString &host_in) {
    if (set.empty()) return false;
    std::string host = host_in.toLower().toStdString();
    if (host.empty()) return false;
    if (set.find(host) != set.end()) return true;
    size_t pos = 0;
    while ((pos = host.find('.', pos)) != std::string::npos) {
        pos += 1;
        if (pos >= host.size()) break;
        if (set.find(host.substr(pos)) != set.end()) {
            return true;
        }
    }
    return false;
}

static bool host_matches_adblock(const QString &host_in) {
    return host_in_set(g_adblock_domains, host_in);
}

static QString adblock_normalize_host(QString h) {
    h = h.trimmed().toLower();
    if (h.startsWith(QLatin1Char('['))) {
        const int end = h.indexOf(QLatin1Char(']'));
        if (end > 1) h = h.mid(1, end - 1);
    } else {
        const int first = h.indexOf(QLatin1Char(':'));
        if (first >= 0 && h.indexOf(QLatin1Char(':'), first + 1) < 0) {
            h = h.left(first);
        }
    }
    return h;
}

static bool adblock_is_loopback_host(const QString &host) {
    if (host == QLatin1String("localhost") || host.endsWith(QLatin1String(".localhost"))) return true;
    if (host == QLatin1String("::1") || host == QLatin1String("[::1]")) return true;
    if (host == QLatin1String("0.0.0.0")) return true;
    const QStringList parts = host.split(QLatin1Char('.'));
    if (parts.size() == 4 && parts[0] == QLatin1String("127")) {
        bool all_numeric = true;
        for (int i = 1; i < 4; ++i) {
            if (parts[i].isEmpty()) {
                all_numeric = false;
                break;
            }
            for (const QChar c : parts[i]) {
                if (!c.isDigit()) {
                    all_numeric = false;
                    break;
                }
            }
            if (!all_numeric) break;
        }
        if (all_numeric) return true;
    }
    return false;
}

// No internal locking: callers hold g_adblock_mutex (or are single-threaded tests).
static bool adblock_request_would_block(const QString &reqUrlStr, const QString &reqHostIn, const QString &fpHostIn) {
    const QString reqHost = adblock_normalize_host(reqHostIn);
    const QString fpHost = adblock_normalize_host(fpHostIn);
    if (adblock_is_loopback_host(reqHost)) return false;
    if (!fpHost.isEmpty()) {
        if (reqHost == fpHost || reqHost.endsWith(QLatin1Char('.') + fpHost) || fpHost.endsWith(QLatin1Char('.') + reqHost)) {
            return false;
        }
    }
    if (host_in_set(g_adblock_exceptions, reqHost)) return false;
    if (host_matches_adblock(reqHost)) return true;
    for (const auto &re : g_adblock_regexes) {
        if (re.match(reqUrlStr).hasMatch()) return true;
    }
    return false;
}

static QByteArray image_to_png_bytes(const QImage &img) {
    QByteArray bytes;
    QBuffer buf(&bytes);
    buf.open(QIODevice::WriteOnly);
    img.save(&buf, "PNG");
    return bytes;
}

static QString load_qwebchannel_js() {
    if (!g_qwebchannel_js.isEmpty()) return g_qwebchannel_js;
    QFile f(QStringLiteral(":/qtwebchannel/qwebchannel.js"));
    if (f.open(QIODevice::ReadOnly)) {
        g_qwebchannel_js = QString::fromUtf8(f.readAll());
    }
    return g_qwebchannel_js;
}

/* ---- Custom URL Scheme Handler: hermes-ui://<host>/ ---- */
class HqUiSchemeHandler : public QWebEngineUrlSchemeHandler {
    Q_OBJECT
public:
    explicit HqUiSchemeHandler(QObject *parent = nullptr) : QWebEngineUrlSchemeHandler(parent) {}
    void requestStarted(QWebEngineUrlRequestJob *job) override {
        QUrl url = job->requestUrl();
        std::string host = url.host().toLower().toStdString();
        QByteArray data;
        {
            std::lock_guard<std::mutex> lk(g_ui_mutex);
            auto it = g_ui_html.find(host);
            if (it != g_ui_html.end()) {
                data = it->second;
            }
        }
        if (data.isEmpty()) {
            job->fail(QWebEngineUrlRequestJob::UrlNotFound);
            return;
        }
        auto *buf = new QBuffer(job);
        buf->setData(data);
        buf->open(QIODevice::ReadOnly);
        job->reply(QByteArrayLiteral("text/html;charset=utf-8"), buf);
    }
};

/* ---- Identity spoofing: rewrite request headers + host decision ---- */
static QString identity_norm_host(QString h) {
    h = h.trimmed().toLower();
    if (h.startsWith(QLatin1Char('['))) {
        const int end = h.indexOf(QLatin1Char(']'));
        if (end > 0) h = h.mid(1, end - 1);
    } else {
        const int first = h.indexOf(QLatin1Char(':'));
        if (first >= 0 && first == h.lastIndexOf(QLatin1Char(':'))) {
            const QString port = h.mid(first + 1);
            bool digits = !port.isEmpty();
            for (const QChar c : port) {
                if (!c.isDigit()) { digits = false; break; }
            }
            if (digits) h = h.left(first);
        }
    }
    while (h.size() > 1 && h.endsWith(QLatin1Char('.'))) h.chop(1);
    return h;
}

static bool identity_ipv4(const QString &s, int out[4]) {
    const QStringList parts = s.split(QLatin1Char('.'));
    if (parts.size() != 4) return false;
    for (int i = 0; i < 4; ++i) {
        const QString &p = parts.at(i);
        if (p.isEmpty() || p.size() > 3) return false;
        for (const QChar c : p) {
            if (!c.isDigit()) return false;
        }
        bool ok = false;
        const int n = p.toInt(&ok);
        if (!ok || n < 0 || n > 255) return false;
        out[i] = n;
    }
    return true;
}

static bool identity_host_is_direct(const QJsonObject &cfg, const QString &host_raw) {
    const QString host = identity_norm_host(host_raw);
    if (host.isEmpty()) return true;
    if (host == QLatin1String("localhost") || host.endsWith(QLatin1String(".localhost"))) return true;
    if (host == QLatin1String("::1")) return true;
    if (host.endsWith(QLatin1String(".local"))) return true;
    int ip[4];
    if (identity_ipv4(host, ip)) {
        if (ip[0] == 127 || ip[0] == 10
            || (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31)
            || (ip[0] == 192 && ip[1] == 168)) {
            return true;
        }
    }
    const QString direct = cfg.value(QStringLiteral("proxyDirect")).toString();
    const QStringList lines = direct.split(QRegularExpression(QStringLiteral("[\\r\\n]")));
    for (const QString &raw : lines) {
        const QString t = raw.trimmed();
        if (t.isEmpty() || t.startsWith(QLatin1Char('#')) || t.startsWith(QLatin1String("//"))) continue;
        if (t.startsWith(QLatin1String("regexp:"))
            || t.startsWith(QLatin1String("geosite:"))
            || t.startsWith(QLatin1String("geoip:"))) {
            continue;
        }
        if (t.startsWith(QLatin1String("domain:"))) {
            const QString r = t.mid(7).trimmed().toLower();
            if (!r.isEmpty() && (host == r || host.endsWith(QLatin1Char('.') + r))) return true;
            continue;
        }
        if (t.startsWith(QLatin1String("full:"))) {
            const QString r = t.mid(5).trimmed().toLower();
            if (!r.isEmpty() && host == r) return true;
            continue;
        }
        if (t.startsWith(QLatin1String("keyword:"))) {
            const QString r = t.mid(8).trimmed().toLower();
            if (!r.isEmpty() && host.contains(r)) return true;
            continue;
        }
        if (t.contains(QLatin1Char('/')) || t.contains(QLatin1Char(':'))) continue;
        const QString token = t.toLower();
        bool only_digits_dots = !token.isEmpty();
        for (const QChar c : token) {
            if (!c.isDigit() && c != QLatin1Char('.')) {
                only_digits_dots = false;
                break;
            }
        }
        if (only_digits_dots) {
            int tmp[4];
            if (identity_ipv4(token, tmp) && host == token) return true;
        } else if (host == token || host.endsWith(QLatin1Char('.') + token)) {
            return true;
        }
    }
    const bool iran = cfg.contains(QStringLiteral("proxyIran"))
        ? cfg.value(QStringLiteral("proxyIran")).toBool()
        : true;
    if (iran && (host == QLatin1String("ir") || host.endsWith(QLatin1String(".ir")))) return true;
    return false;
}

static QString identity_brand_header(const QJsonArray &brands) {
    QStringList parts;
    for (const QJsonValue &v : brands) {
        const QJsonArray b = v.toArray();
        if (b.size() < 2) continue;
        QString name = b.at(0).toString();
        name.replace(QLatin1Char('"'), QStringLiteral("\\\""));
        parts << QStringLiteral("\"%1\";v=\"%2\"").arg(name, b.at(1).toString());
    }
    return parts.join(QStringLiteral(", "));
}

static QByteArray identity_quoted(const QString &s) {
    QString q = s;
    q.replace(QLatin1Char('"'), QStringLiteral("\\\""));
    return QStringLiteral("\"%1\"").arg(q).toUtf8();
}

static void identity_rewrite_headers(QWebEngineUrlRequestInfo &info) {
    QJsonObject cfg;
    {
        std::shared_lock<std::shared_mutex> lk(g_identity_mutex);
        cfg = g_identity_cfg;
    }
    if (cfg.isEmpty() || !cfg.value(QStringLiteral("on")).toBool()) return;

    const bool applies_all = cfg.value(QStringLiteral("scope")).toString() == QLatin1String("all");
    QString host = info.firstPartyUrl().host();
    if (host.isEmpty()) host = info.requestUrl().host();
    host = identity_norm_host(host);
    if (!applies_all) {
        if (!cfg.value(QStringLiteral("proxyActive")).toBool()) return;
        if (identity_host_is_direct(cfg, host)) return;
    }

    const QString ua = cfg.value(QStringLiteral("ua")).toString();
    if (!ua.isEmpty()) info.setHttpHeader("User-Agent", ua.toUtf8());

    const QJsonValue ua_data = cfg.value(QStringLiteral("uaData"));
    if (!ua_data.isObject()) {
        // Qt cannot delete a header: empty values make Chromium drop the default ones.
        static const char *const names[] = {
            "Sec-CH-UA", "Sec-CH-UA-Mobile", "Sec-CH-UA-Platform",
            "Sec-CH-UA-Platform-Version", "Sec-CH-UA-Full-Version-List",
            "Sec-CH-UA-Arch", "Sec-CH-UA-Bitness", "Sec-CH-UA-Model",
        };
        for (const char *n : names) info.setHttpHeader(n, QByteArray());
        return;
    }

    const QJsonObject ui = ua_data.toObject();
    const QJsonObject hi = ui.value(QStringLiteral("hi")).toObject();
    info.setHttpHeader(
        "Sec-CH-UA",
        identity_brand_header(ui.value(QStringLiteral("brands")).toArray()).toUtf8());
    info.setHttpHeader(
        "Sec-CH-UA-Mobile",
        ui.value(QStringLiteral("mobile")).toBool() ? QByteArrayLiteral("?1") : QByteArrayLiteral("?0"));
    info.setHttpHeader(
        "Sec-CH-UA-Platform",
        identity_quoted(ui.value(QStringLiteral("platform")).toString()));
    info.setHttpHeader(
        "Sec-CH-UA-Platform-Version",
        identity_quoted(hi.value(QStringLiteral("platformVersion")).toString()));
    info.setHttpHeader(
        "Sec-CH-UA-Full-Version-List",
        identity_brand_header(hi.value(QStringLiteral("fullVersionList")).toArray()).toUtf8());
    info.setHttpHeader(
        "Sec-CH-UA-Arch",
        identity_quoted(hi.value(QStringLiteral("architecture")).toString()));
    info.setHttpHeader(
        "Sec-CH-UA-Bitness",
        identity_quoted(hi.value(QStringLiteral("bitness")).toString()));
    info.setHttpHeader(
        "Sec-CH-UA-Model",
        identity_quoted(hi.value(QStringLiteral("model")).toString()));
}

/* ---- Native IO-thread Adblock Request Interceptor ---- */
class HqAdblockInterceptor : public QWebEngineUrlRequestInterceptor {
    Q_OBJECT
public:
    explicit HqAdblockInterceptor(QObject *parent = nullptr) : QWebEngineUrlRequestInterceptor(parent) {}
    void interceptRequest(QWebEngineUrlRequestInfo &info) override {
        const QUrl reqUrl = info.requestUrl();
        const QString scheme = reqUrl.scheme();
        if (scheme != QLatin1String("http") && scheme != QLatin1String("https")) return;
        identity_rewrite_headers(info);
        if (!g_adblock_enabled.load(std::memory_order_relaxed)) return;

        const QUrl firstParty = info.firstPartyUrl();
        const QString reqHost = reqUrl.host().toLower();
        const QString fpHost = firstParty.host().toLower();

        bool blocked = false;
        {
            std::shared_lock<std::shared_mutex> lk(g_adblock_mutex);
            if (!fpHost.isEmpty() && host_in_set(g_adblock_allowlist, fpHost)) {
                return;
            }
            blocked = adblock_request_would_block(reqUrl.toString(), reqHost, fpHost);
        }
        if (blocked) {
            g_adblock_blocked.fetch_add(1, std::memory_order_relaxed);
            if (!fpHost.isEmpty()) {
                std::unique_lock<std::shared_mutex> wlk(g_adblock_mutex);
                g_adblock_host_counts[fpHost.toStdString()] += 1;
            }
            info.block(true);
        }
    }
};

/* ---- IPC Bridge exposed through QWebChannel ---- */
class HqIpcBridge : public QObject {
    Q_OBJECT
public:
    HqIpcCb cb = nullptr;
    void *ud = nullptr;
    explicit HqIpcBridge(QObject *parent = nullptr) : QObject(parent) {}

public slots:
    void post(const QString &body) {
        if (cb) {
            QByteArray utf8 = body.toUtf8();
            cb(utf8.constData(), ud);
        }
    }
};

static QString make_ipc_shim_script() {
    QString qwc = load_qwebchannel_js();
    // Synchronous queue before QWebChannel connects so boot/early send() calls never drop.
    return qwc + QStringLiteral(R"JS(
;(function(){
  if (window.__hqIpcInit) return;
  window.__hqIpcInit = true;
  var queue = [];
  var bridge = null;
  window.ipc = window.ipc || {
    postMessage: function(msg) {
      var s = typeof msg === 'string' ? msg : JSON.stringify(msg);
      if (bridge) {
        try { bridge.post(s); } catch (e) {}
      } else {
        queue.push(s);
      }
    }
  };
  if (typeof QWebChannel === 'function' && window.qt && window.qt.webChannelTransport) {
    try {
      new QWebChannel(window.qt.webChannelTransport, function(channel) {
        bridge = channel.objects.hlBridge;
        if (!bridge) return;
        var pending = queue.splice(0, queue.length);
        for (var i = 0; i < pending.length; i++) {
          try { bridge.post(pending[i]); } catch (e) {}
        }
      });
    } catch (e) {}
  }
})();
)JS");
}

static QString make_screen_share_main_script() {
    // Runs in MainWorld with NO access to window.ipc. Wraps getDisplayMedia and relays
    // start/stop requests via CustomEvents to the isolated ApplicationWorld relay script.
    return QStringLiteral(R"JS(
;(function(){
  if (window.__hlScreenShareInstalled) return;
  window.__hlScreenShareInstalled = true;
  var st = { pending: null, active: false, canvas: null, ctx: null, drawing: false, pendingFrame: null, timeout: 0, track: null };
  function req(action) {
    try { window.dispatchEvent(new CustomEvent('__hl_ss_req', { detail: { action: action } })); } catch (e) {}
  }
  function fail(msg) {
    var p = st.pending;
    st.pending = null;
    if (st.timeout) { clearTimeout(st.timeout); st.timeout = 0; }
    if (st.active) { st.active = false; req('stop'); }
    if (p) { p.reject(new DOMException(String(msg || 'Screen sharing failed'), 'NotAllowedError')); }
  }
  function drawFrame(dataUrl) {
    if (!st.active || !st.ctx) return;
    if (st.drawing) { st.pendingFrame = dataUrl; return; }
    st.drawing = true;
    var img = new Image();
    img.onload = function() {
      try { if (st.active) st.ctx.drawImage(img, 0, 0, st.canvas.width, st.canvas.height); if (st.track && st.track.requestFrame) st.track.requestFrame(); } catch (e) {}
      st.drawing = false;
      if (st.pendingFrame) { var f = st.pendingFrame; st.pendingFrame = null; drawFrame(f); }
    };
    img.onerror = function() {
      st.drawing = false;
      if (st.pendingFrame) { var f = st.pendingFrame; st.pendingFrame = null; drawFrame(f); }
    };
    img.src = dataUrl;
  }
  function onReady(meta) {
    meta = meta || {};
    var sw = Math.max(1, Math.round(meta.width || 1280));
    var sh = Math.max(1, Math.round(meta.height || 720));
    var sc = Math.min(1, 1280 / sw);
    var w = Math.max(1, Math.round(sw * sc));
    var h = Math.max(1, Math.round(sh * sc));
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    st.canvas = c;
    st.ctx = c.getContext('2d');
    try { st.ctx.fillStyle = '#000'; st.ctx.fillRect(0, 0, w, h); } catch (e) {}
    var stream = c.captureStream(0);
    var track = stream.getVideoTracks()[0];
    st.track = track;
    st.active = true;
    try { Object.defineProperty(track, 'label', { value: 'screen', configurable: true }); } catch (e) {}
    try {
      Object.defineProperty(track, 'getSettings', { value: function() {
        return { width: w, height: h, frameRate: 10, displaySurface: 'monitor' };
      }, configurable: true });
      Object.defineProperty(track, 'getCapabilities', { value: function() {
        return { width: { max: 4096 }, height: { max: 4096 }, frameRate: { max: 30 } };
      }, configurable: true });
    } catch (e) {}
    function stopShare() {
      if (st.active) {
        st.active = false;
        req('stop');
      }
    }
    var origStop = track.stop ? track.stop.bind(track) : null;
    try {
      Object.defineProperty(track, 'stop', { value: function() {
        try { if (origStop) origStop(); } catch (e) {}
        stopShare();
      }, configurable: true });
    } catch (e) {
      try { track.stop = function() { try { if (origStop) origStop(); } catch (e) {} stopShare(); }; } catch (e2) {}
    }
    var p = st.pending;
    st.pending = null;
    if (st.timeout) { clearTimeout(st.timeout); st.timeout = 0; }
    if (p) {
      p.resolve(new MediaStream([track]));
    } else {
      stopShare();
    }
    if (st.pendingFrame) { var f = st.pendingFrame; st.pendingFrame = null; drawFrame(f); }
  }
  window.addEventListener('__hl_ss_resp', function(ev) {
    var d = ev && ev.detail;
    if (!d) return;
    if (d.type === 'ready') onReady(d.meta);
    else if (d.type === 'frame' && typeof d.dataUrl === 'string') drawFrame(d.dataUrl);
    else if (d.type === 'fail') fail(d.msg);
  });
  if (navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) {
    navigator.mediaDevices.getDisplayMedia = function(constraints) {
      if (st.pending) return Promise.reject(new DOMException('A screen share request is already pending', 'InvalidStateError'));
      return new Promise(function(resolve, reject) {
        st.pending = { resolve: resolve, reject: reject };
        req('start');
        st.timeout = setTimeout(function() {
          if (st.pending) {
            st.pending = null;
            st.timeout = 0;
            req('stop');
            reject(new DOMException('Screen sharing request timed out', 'AbortError'));
          }
        }, 45000);
      });
    };
  }
  window.addEventListener('pagehide', function() {
    if (st.active) { st.active = false; req('stop'); }
    if (st.pending) fail('Screen sharing cancelled');
  });
})();
)JS");
}

static QString make_screen_share_relay_script() {
    // Runs in ApplicationWorld (isolated from page JS) where window.ipc lives.
    return QStringLiteral(R"JS(
;(function(){
  if (window.__hlScreenShareRelay) return;
  window.__hlScreenShareRelay = true;
  function post(obj) { try { window.ipc && window.ipc.postMessage(JSON.stringify(obj)); } catch (e) {} }
  function emit(detail) {
    try { window.dispatchEvent(new CustomEvent('__hl_ss_resp', { detail: detail })); } catch (e) {}
  }
  window.addEventListener('__hl_ss_req', function(ev) {
    var d = ev && ev.detail;
    if (!d) return;
    if (d.action === 'start') post({ cmd: 'screen_share_start' });
    else if (d.action === 'stop') post({ cmd: 'screen_share_stop' });
  });
  window.__hlScreenShareReady = function(meta) { emit({ type: 'ready', meta: meta || {} }); };
  window.__hlScreenShareFrame = function(dataUrl) { emit({ type: 'frame', dataUrl: dataUrl }); };
  window.__hlScreenShareFail = function(msg) { emit({ type: 'fail', msg: msg }); };
})();
)JS");
}

static QString make_cosmetic_adblock_script() {
    std::shared_lock<std::shared_mutex> lk(g_adblock_mutex);
    if (!g_adblock_enabled.load(std::memory_order_relaxed) || g_adblock_cosmetic_css.isEmpty()) {
        return QString();
    }
    QByteArray cssJson = QJsonDocument(QJsonArray{g_adblock_cosmetic_css}).toJson(QJsonDocument::Compact);
    return QStringLiteral(
        "(function(){try{var s=document.getElementById('__hl_adblock_css');"
        "if(!s){s=document.createElement('style');s.id='__hl_adblock_css';"
        "s.textContent=(") + QString::fromUtf8(cssJson) + QStringLiteral(
        ")[0];(document.head||document.documentElement).appendChild(s);}}catch(e){}})();");
}

class RtlMenuStyle final : public QProxyStyle {
public:
    using QProxyStyle::QProxyStyle;

    QSize sizeFromContents(
        ContentsType type,
        const QStyleOption *option,
        const QSize &size,
        const QWidget *widget
    ) const override {
        QSize res = QProxyStyle::sizeFromContents(type, option, size, widget);
        if (type == CT_MenuItem) {
            if (const auto *mi = qstyleoption_cast<const QStyleOptionMenuItem *>(option)) {
                if (mi->direction == Qt::RightToLeft && mi->text.contains(QLatin1Char('\t'))) {
                    res.setWidth(res.width() + 18);
                }
            }
        }
        return res;
    }

    void drawControl(
        ControlElement element,
        const QStyleOption *option,
        QPainter *painter,
        const QWidget *widget
    ) const override {
        if (element == CE_MenuItem) {
            if (const auto *mi = qstyleoption_cast<const QStyleOptionMenuItem *>(option)) {
                const int tab = mi->text.indexOf(QLatin1Char('\t'));
                if (mi->direction == Qt::RightToLeft && tab >= 0) {
                    QStyleOptionMenuItem copy(*mi);
                    copy.text = mi->text.left(tab);
                    QProxyStyle::drawControl(element, &copy, painter, widget);

                    const QString kbd = mi->text.mid(tab + 1);
                    if (!kbd.isEmpty()) {
                        painter->save();
                        const bool enabled = mi->state.testFlag(QStyle::State_Enabled);
                        const bool selected = enabled && mi->state.testFlag(QStyle::State_Selected);
                        const QPalette::ColorGroup cg = enabled ? QPalette::Normal : QPalette::Disabled;
                        const QString baseName = baseStyle() ? baseStyle()->objectName() : QString();
                        const bool useHl = selected && !baseName.contains(QLatin1String("breeze"), Qt::CaseInsensitive);
                        const QPalette::ColorRole role = useHl ? QPalette::HighlightedText : QPalette::WindowText;
                        QColor col = mi->palette.color(cg, role);
                        col.setAlphaF(col.alphaF() * (selected ? 0.80 : 0.65));
                        painter->setPen(col);
                        painter->setFont(mi->font);
                        const QRect r = mi->rect.adjusted(14, 0, -14, 0);
                        QTextOption textOpt(Qt::AlignLeft | Qt::AlignVCenter);
                        textOpt.setTextDirection(Qt::LeftToRight);
                        painter->drawText(QRectF(r), kbd, textOpt);
                        painter->restore();
                    }
                    return;
                }
            }
        }
        QProxyStyle::drawControl(element, option, painter, widget);
    }
};

} // namespace

/* ---- Opaque C struct definitions ---- */
struct HqPermReq {
    QWebEnginePermission perm;
    explicit HqPermReq(const QWebEnginePermission &p) : perm(p) {}
};

struct HqProtoReq {
    QWebEngineRegisterProtocolHandlerRequest request;
    QPointer<QWebEnginePage> page;
    bool done = false;
    HqProtoReq(const QWebEngineRegisterProtocolHandlerRequest &r, QWebEnginePage *p)
        : request(r), page(p) {}
};

struct HqDeskReq {
    QWebEngineDesktopMediaRequest request;  // copyable (QExplicitlySharedDataPointer)
    QPointer<QWidget> parent;
    bool done = false;
};

struct HqDownload {
    QPointer<QWebEngineDownloadRequest> req;
    explicit HqDownload(QWebEngineDownloadRequest *r) : req(r) {}
};

struct HqProfile {
    QWebEngineProfile *profile = nullptr;
    HqAdblockInterceptor *interceptor = nullptr;
    HqUiSchemeHandler *ui_handler = nullptr;
    bool ephemeral = false;
    std::shared_ptr<std::atomic<bool>> block_3p_cookies;
    bool cookie_filter_installed = false;
};

class HqWebPage;

struct HqWebViewImpl;

class HqQWebEngineView : public QWebEngineView {
    Q_OBJECT
public:
    HqWebViewImpl *owner = nullptr;
    explicit HqQWebEngineView(QWebEngineProfile *profile, QWidget *parent = nullptr)
        : QWebEngineView(profile, parent) {}

protected:
    void contextMenuEvent(QContextMenuEvent *ev) override;
    void wheelEvent(QWheelEvent *ev) override;
};

class HqWebPage : public QWebEnginePage {
    Q_OBJECT
public:
    HqWebViewImpl *owner = nullptr;
    explicit HqWebPage(QWebEngineProfile *profile, QObject *parent = nullptr)
        : QWebEnginePage(profile, parent) {}

protected:
    QWebEnginePage *createWindow(WebWindowType type) override;
    bool acceptNavigationRequest(const QUrl &url, NavigationType type, bool isMainFrame) override;
    void javaScriptAlert(const QUrl &securityOrigin, const QString &msg) override;
    bool javaScriptConfirm(const QUrl &securityOrigin, const QString &msg) override;
    bool javaScriptPrompt(const QUrl &securityOrigin, const QString &msg, const QString &defaultValue, QString *result) override;
};

struct HqWebViewImpl {
    HqQWebEngineView *view = nullptr;
    HqWebPage *page = nullptr;
    QWebChannel *channel = nullptr;
    HqIpcBridge *bridge = nullptr;
    HqWebCallbacks cbs{};
    void *cb_ud = nullptr;
    bool is_web_tab = false;
    bool owned_by_layout = false;
    bool last_load_failed = false;
    std::shared_ptr<bool> alive = std::make_shared<bool>(true);
    uint64_t load_gen = 0;
    bool pending_http_err = false;
    uint64_t http_err_gen = 0;
    QUrl pending_http_url;
    int pending_http_code = 0;
    QString pending_http_msg;
    QPointer<QWidget> devtools_win;
    QPointer<QWebEngineView> devtools_view;
    QPointer<QObject> pointer_filter;
    bool desk_media_connected = false;
    QPointer<QMediaCaptureSession> screen_session;
    QPointer<QScreenCapture> screen_capture;
    QPointer<QVideoSink> screen_sink;
    qint64 screen_last_ms = 0;
    bool screen_ready = false;
    int js_dialog_count = 0;
    bool js_dialogs_suppressed = false;
    QString last_dialog_origin;
};

struct HqWebView {
    HqWebViewImpl impl;
};

class HqPointerDownFilter : public QObject {
public:
    explicit HqPointerDownFilter(HqWebViewImpl *owner) : m_owner(owner) {}
    bool eventFilter(QObject *obj, QEvent *ev) override {
        if (m_owner && ev->type() == QEvent::MouseButtonPress && m_owner->cbs.on_pointer_down) {
            m_owner->cbs.on_pointer_down(m_owner->cb_ud);
        }
        return QObject::eventFilter(obj, ev);
    }
private:
    HqWebViewImpl *m_owner;
};

static QString perm_type_key(QWebEnginePermission::PermissionType t) {
    switch (t) {
        case QWebEnginePermission::PermissionType::MediaAudioCapture: return QStringLiteral("mic");
        case QWebEnginePermission::PermissionType::MediaVideoCapture: return QStringLiteral("camera");
        case QWebEnginePermission::PermissionType::MediaAudioVideoCapture: return QStringLiteral("media_av");
        case QWebEnginePermission::PermissionType::DesktopVideoCapture: return QStringLiteral("screen");
        case QWebEnginePermission::PermissionType::DesktopAudioVideoCapture: return QStringLiteral("screen");
        case QWebEnginePermission::PermissionType::Geolocation: return QStringLiteral("geolocation");
        case QWebEnginePermission::PermissionType::Notifications: return QStringLiteral("notifications");
        case QWebEnginePermission::PermissionType::MouseLock: return QStringLiteral("pointer_lock");
        case QWebEnginePermission::PermissionType::ClipboardReadWrite: return QStringLiteral("clipboard");
        case QWebEnginePermission::PermissionType::LocalFontsAccess: return QStringLiteral("local_fonts");
        default: return QString();
    }
}

static QList<QWebEnginePermission::PermissionType> perm_types_for_key(const QString &kind) {
    if (kind == QLatin1String("mic")) return {QWebEnginePermission::PermissionType::MediaAudioCapture};
    if (kind == QLatin1String("camera")) return {QWebEnginePermission::PermissionType::MediaVideoCapture};
    if (kind == QLatin1String("media_av")) return {QWebEnginePermission::PermissionType::MediaAudioVideoCapture};
    if (kind == QLatin1String("screen")) return {
        QWebEnginePermission::PermissionType::DesktopVideoCapture,
        QWebEnginePermission::PermissionType::DesktopAudioVideoCapture
    };
    if (kind == QLatin1String("geolocation")) return {QWebEnginePermission::PermissionType::Geolocation};
    if (kind == QLatin1String("notifications")) return {QWebEnginePermission::PermissionType::Notifications};
    if (kind == QLatin1String("pointer_lock")) return {QWebEnginePermission::PermissionType::MouseLock};
    if (kind == QLatin1String("clipboard")) return {QWebEnginePermission::PermissionType::ClipboardReadWrite};
    if (kind == QLatin1String("local_fonts")) return {QWebEnginePermission::PermissionType::LocalFontsAccess};
    return {};
}

void HqQWebEngineView::contextMenuEvent(QContextMenuEvent *ev) {
    if (!owner || !owner->cbs.on_context_menu) {
        QWebEngineView::contextMenuEvent(ev);
        return;
    }
    QWebEngineContextMenuRequest *req = lastContextMenuRequest();
    if (!owner->is_web_tab) {
        const QUrl lu = req ? req->linkUrl() : QUrl();
        const QString sch = lu.scheme().toLower();
        if (!lu.isValid() || (sch != QLatin1String("http") && sch != QLatin1String("https"))) {
            QWebEngineView::contextMenuEvent(ev);
            return;
        }
    }
    QByteArray linkUtf8 = req ? req->linkUrl().toString().toUtf8() : QByteArray();
    QByteArray mediaUtf8 = req ? req->mediaUrl().toString().toUtf8() : QByteArray();
    int mtype = 0;
    if (req) {
        switch (req->mediaType()) {
            case QWebEngineContextMenuRequest::MediaTypeImage: mtype = 1; break;
            case QWebEngineContextMenuRequest::MediaTypeVideo: mtype = 2; break;
            case QWebEngineContextMenuRequest::MediaTypeAudio: mtype = 3; break;
            default: mtype = 0; break;
        }
    }
    int is_edit = (req && req->isContentEditable()) ? 1 : 0;
    int has_sel = (req && !req->selectedText().isEmpty()) ? 1 : 0;
    QPoint localPos = req ? req->position() : ev->pos();
    QWidget *top = window();
    QPoint wp = top ? mapTo(top, localPos) : localPos;
    owner->cbs.on_context_menu(
        wp.x(), wp.y(),
        linkUtf8.constData(),
        mediaUtf8.constData(),
        mtype, is_edit, has_sel,
        owner->cb_ud
    );
    if (req) req->setAccepted(true);
    ev->accept();
}

void HqQWebEngineView::wheelEvent(QWheelEvent *ev) {
    if (owner && owner->is_web_tab && owner->cbs.on_wheel_zoom && (ev->modifiers() & Qt::ControlModifier)) {
        int dy = ev->angleDelta().y();
        if (dy != 0) {
            owner->cbs.on_wheel_zoom(dy > 0 ? 1 : -1, owner->cb_ud);
            ev->accept();
            return;
        }
    }
    QWebEngineView::wheelEvent(ev);
}

class HqPopupCatcherPage final : public QWebEnginePage {
public:
    QPointer<HqWebPage> parent_page;
    int bg = 0;
    std::shared_ptr<bool> handled;

    HqPopupCatcherPage(
        QWebEngineProfile *profile,
        HqWebPage *parent,
        int background,
        std::shared_ptr<bool> guard
    )
        : QWebEnginePage(profile, parent),
          parent_page(parent),
          bg(background),
          handled(std::move(guard)) {}

    bool dispatch(const QUrl &url) {
        if (!handled || *handled || url.isEmpty() || url.scheme() == QLatin1String("about")) {
            return false;
        }
        *handled = true;
        if (parent_page && parent_page->owner && parent_page->owner->cbs.on_new_window) {
            QByteArray u = url.toString().toUtf8();
            parent_page->owner->cbs.on_new_window(u.constData(), bg, parent_page->owner->cb_ud);
        }
        deleteLater();
        return true;
    }

protected:
    bool acceptNavigationRequest(const QUrl &url, NavigationType type, bool isMainFrame) override {
        if (isMainFrame && dispatch(url)) {
            return false;
        }
        return QWebEnginePage::acceptNavigationRequest(url, type, isMainFrame);
    }
};

QWebEnginePage *HqWebPage::createWindow(WebWindowType type) {
    if (owner && owner->cbs.on_create_window) {
        int wt = 0;
        switch (type) {
            case QWebEnginePage::WebBrowserTab: wt = 0; break;
            case QWebEnginePage::WebBrowserBackgroundTab: wt = 1; break;
            case QWebEnginePage::WebBrowserWindow: wt = 2; break;
            case QWebEnginePage::WebDialog: wt = 3; break;
            default: wt = 0; break;
        }
        HqWebView *child = owner->cbs.on_create_window(wt, owner->cb_ud);
        if (child && child->impl.page) {
            return child->impl.page;
        }
        return nullptr;
    }
    if (!owner || !owner->cbs.on_new_window) {
        return nullptr;
    }
    int bg = (type == QWebEnginePage::WebBrowserBackgroundTab) ? 1 : 0;
    // Catch the requested URL on a short-lived dummy page and immediately discard it.
    auto handled = std::make_shared<bool>(false);
    auto *tmp = new HqPopupCatcherPage(profile(), this, bg, handled);
    QPointer<HqPopupCatcherPage> tmpPtr(tmp);
    connect(tmp, &QWebEnginePage::urlChanged, this, [tmpPtr](const QUrl &url) {
        if (tmpPtr) tmpPtr->dispatch(url);
    });
    QTimer::singleShot(5000, tmp, [tmpPtr]() {
        if (tmpPtr) tmpPtr->deleteLater();
    });
    return tmp;
}

bool HqWebPage::acceptNavigationRequest(const QUrl &url, NavigationType type, bool isMainFrame) {
    Q_UNUSED(type);
    if (owner && owner->cbs.on_nav_request) {
        QByteArray u = url.toString().toUtf8();
        if (!owner->cbs.on_nav_request(u.constData(), isMainFrame ? 1 : 0, owner->cb_ud)) {
            return false;
        }
    }
    return QWebEnginePage::acceptNavigationRequest(url, type, isMainFrame);
}

static QString js_dialog_title(const QUrl &origin) {
    const QString host = origin.host();
    if (!host.isEmpty()) return host;
    return QStringLiteral("Hermes Browser");
}

void HqWebPage::javaScriptAlert(const QUrl &securityOrigin, const QString &msg) {
    const QString key = securityOrigin.host() + securityOrigin.path();
    if (owner && owner->last_dialog_origin != key) {
        owner->last_dialog_origin = key;
        owner->js_dialog_count = 0;
        owner->js_dialogs_suppressed = false;
    }
    if (owner && owner->js_dialogs_suppressed) return;
    QWidget *parent = (owner && owner->view) ? owner->view->window() : nullptr;
    QMessageBox mb(QMessageBox::Information, js_dialog_title(securityOrigin), msg, QMessageBox::Ok, parent);
    QCheckBox *cb = nullptr;
    if (owner && ++owner->js_dialog_count >= 2) {
        cb = new QCheckBox(QStringLiteral("Prevent this page from creating additional dialogs"), &mb);
        mb.setCheckBox(cb);
    }
    mb.exec();
    if (owner && cb && cb->isChecked()) owner->js_dialogs_suppressed = true;
}

bool HqWebPage::javaScriptConfirm(const QUrl &securityOrigin, const QString &msg) {
    const QString key = securityOrigin.host() + securityOrigin.path();
    if (owner && owner->last_dialog_origin != key) {
        owner->last_dialog_origin = key;
        owner->js_dialog_count = 0;
        owner->js_dialogs_suppressed = false;
    }
    if (owner && owner->js_dialogs_suppressed) return false;
    QWidget *parent = (owner && owner->view) ? owner->view->window() : nullptr;
    QMessageBox mb(QMessageBox::Question, js_dialog_title(securityOrigin), msg, QMessageBox::Ok | QMessageBox::Cancel, parent);
    mb.setDefaultButton(QMessageBox::Cancel);
    QCheckBox *cb = nullptr;
    if (owner && ++owner->js_dialog_count >= 2) {
        cb = new QCheckBox(QStringLiteral("Prevent this page from creating additional dialogs"), &mb);
        mb.setCheckBox(cb);
    }
    int res = mb.exec();
    if (owner && cb && cb->isChecked()) owner->js_dialogs_suppressed = true;
    return res == QMessageBox::Ok;
}

bool HqWebPage::javaScriptPrompt(const QUrl &securityOrigin, const QString &msg, const QString &defaultValue, QString *result) {
    const QString key = securityOrigin.host() + securityOrigin.path();
    if (owner && owner->last_dialog_origin != key) {
        owner->last_dialog_origin = key;
        owner->js_dialog_count = 0;
        owner->js_dialogs_suppressed = false;
    }
    if (owner && owner->js_dialogs_suppressed) return false;
    QWidget *parent = (owner && owner->view) ? owner->view->window() : nullptr;
    QDialog dlg(parent);
    dlg.setWindowTitle(js_dialog_title(securityOrigin));
    dlg.setMinimumWidth(360);
    auto *lay = new QVBoxLayout(&dlg);
    auto *lbl = new QLabel(msg, &dlg);
    lbl->setWordWrap(true);
    lay->addWidget(lbl);
    auto *edit = new QLineEdit(defaultValue, &dlg);
    lay->addWidget(edit);
    QCheckBox *cb = nullptr;
    if (owner && ++owner->js_dialog_count >= 2) {
        cb = new QCheckBox(QStringLiteral("Prevent this page from creating additional dialogs"), &dlg);
        lay->addWidget(cb);
    }
    auto *bb = new QDialogButtonBox(QDialogButtonBox::Ok | QDialogButtonBox::Cancel, &dlg);
    lay->addWidget(bb);
    QObject::connect(bb, &QDialogButtonBox::accepted, &dlg, &QDialog::accept);
    QObject::connect(bb, &QDialogButtonBox::rejected, &dlg, &QDialog::reject);
    bool ok = (dlg.exec() == QDialog::Accepted);
    if (owner && cb && cb->isChecked()) owner->js_dialogs_suppressed = true;
    if (ok && result) *result = edit->text();
    return ok;
}

static bool prompt_http_auth(QWidget *parent, const QString &title, const QString &heading, QAuthenticator *auth) {
    if (!auth) return false;
    QDialog dlg(parent);
    dlg.setWindowTitle(title);
    dlg.setMinimumWidth(360);
    auto *lay = new QVBoxLayout(&dlg);
    auto *lbl = new QLabel(heading, &dlg);
    lbl->setWordWrap(true);
    lay->addWidget(lbl);
    auto *form = new QFormLayout();
    auto *userEdit = new QLineEdit(&dlg);
    userEdit->setText(auth->user());
    auto *passEdit = new QLineEdit(&dlg);
    passEdit->setEchoMode(QLineEdit::Password);
    form->addRow(QStringLiteral("Username:"), userEdit);
    form->addRow(QStringLiteral("Password:"), passEdit);
    lay->addLayout(form);
    auto *bb = new QDialogButtonBox(QDialogButtonBox::Ok | QDialogButtonBox::Cancel, &dlg);
    lay->addWidget(bb);
    QObject::connect(bb, &QDialogButtonBox::accepted, &dlg, &QDialog::accept);
    QObject::connect(bb, &QDialogButtonBox::rejected, &dlg, &QDialog::reject);
    if (dlg.exec() == QDialog::Accepted) {
        auth->setUser(userEdit->text());
        auth->setPassword(passEdit->text());
        return true;
    }
    return false;
}

static void show_webauth_dialog(QWidget *parent, QWebEngineWebAuthUxRequest *req) {
    if (!req) return;
    auto *dlg = new QDialog(parent);
    dlg->setAttribute(Qt::WA_DeleteOnClose);
    dlg->setWindowTitle(QStringLiteral("Passkey / Security Key — %1").arg(req->relyingPartyId()));
    dlg->setMinimumWidth(380);
    auto *lay = new QVBoxLayout(dlg);
    auto *statusLbl = new QLabel(dlg);
    statusLbl->setWordWrap(true);
    lay->addWidget(statusLbl);

    auto *acctList = new QListWidget(dlg);
    acctList->hide();
    lay->addWidget(acctList);

    auto *pinEdit = new QLineEdit(dlg);
    pinEdit->setEchoMode(QLineEdit::Password);
    pinEdit->setPlaceholderText(QStringLiteral("Enter PIN"));
    pinEdit->hide();
    lay->addWidget(pinEdit);

    auto *bb = new QDialogButtonBox(dlg);
    auto *okBtn = bb->addButton(QDialogButtonBox::Ok);
    auto *retryBtn = bb->addButton(QStringLiteral("Retry"), QDialogButtonBox::ActionRole);
    auto *cancelBtn = bb->addButton(QDialogButtonBox::Cancel);
    retryBtn->hide();
    okBtn->hide();
    lay->addWidget(bb);

    auto updateUi = [=]() {
        const auto st = req->state();
        acctList->hide();
        pinEdit->hide();
        okBtn->hide();
        retryBtn->hide();
        switch (st) {
            case QWebEngineWebAuthUxRequest::WebAuthUxState::SelectAccount:
                statusLbl->setText(QStringLiteral("Choose an account for %1:").arg(req->relyingPartyId()));
                acctList->clear();
                for (const QString &name : req->userNames()) acctList->addItem(name);
                if (acctList->count() > 0) acctList->setCurrentRow(0);
                acctList->show();
                okBtn->setText(QStringLiteral("Continue"));
                okBtn->show();
                break;
            case QWebEngineWebAuthUxRequest::WebAuthUxState::CollectPin: {
                const auto p = req->pinRequest();
                QString msg = QStringLiteral("Enter PIN for your security key (%1).").arg(req->relyingPartyId());
                if (p.error == QWebEngineWebAuthUxRequest::PinEntryError::WrongPin) {
                    msg = QStringLiteral("Wrong PIN. %1 attempt(s) remaining.").arg(p.remainingAttempts);
                } else if (p.error == QWebEngineWebAuthUxRequest::PinEntryError::TooShort) {
                    msg = QStringLiteral("PIN too short (minimum %1 characters).").arg(p.minPinLength);
                }
                statusLbl->setText(msg);
                pinEdit->clear();
                pinEdit->show();
                pinEdit->setFocus();
                okBtn->setText(QStringLiteral("Submit"));
                okBtn->show();
                break;
            }
            case QWebEngineWebAuthUxRequest::WebAuthUxState::FinishTokenCollection:
                statusLbl->setText(QStringLiteral("Touch or verify your security key / passkey for %1…").arg(req->relyingPartyId()));
                break;
            case QWebEngineWebAuthUxRequest::WebAuthUxState::RequestFailed:
                statusLbl->setText(QStringLiteral("Passkey / security key verification failed for %1.").arg(req->relyingPartyId()));
                retryBtn->show();
                break;
            case QWebEngineWebAuthUxRequest::WebAuthUxState::Completed:
            case QWebEngineWebAuthUxRequest::WebAuthUxState::Cancelled:
                dlg->close();
                return;
            default:
                statusLbl->setText(QStringLiteral("Waiting for passkey / security key…"));
                break;
        }
    };

    QObject::connect(okBtn, &QPushButton::clicked, dlg, [req, acctList, pinEdit]() {
        if (req->state() == QWebEngineWebAuthUxRequest::WebAuthUxState::SelectAccount) {
            if (auto *it = acctList->currentItem()) req->setSelectedAccount(it->text());
        } else if (req->state() == QWebEngineWebAuthUxRequest::WebAuthUxState::CollectPin) {
            req->setPin(pinEdit->text());
        }
    });
    QObject::connect(retryBtn, &QPushButton::clicked, dlg, [req]() { req->retry(); });
    QObject::connect(cancelBtn, &QPushButton::clicked, dlg, [req, dlg]() {
        req->cancel();
        dlg->close();
    });
    QObject::connect(req, &QWebEngineWebAuthUxRequest::stateChanged, dlg, [updateUi](auto) { updateUi(); });
    updateUi();
    dlg->open();
}

struct ScopedDesktopId {
    QString prev;
    bool changed = false;
    explicit ScopedDesktopId(const QString &id) {
        if (!id.isEmpty()) {
            prev = QGuiApplication::desktopFileName();
            if (prev != id) {
                QGuiApplication::setDesktopFileName(id);
                changed = true;
            }
        }
    }
    ~ScopedDesktopId() {
        if (changed) QGuiApplication::setDesktopFileName(prev);
    }
};

class HqWindowWidget;
static void apply_wayland_app_id(HqWindowWidget *w);

/* ---- Frameless window widget with backdrop & edge resize handles ---- */
class HqWindowWidget : public QWidget {
    Q_OBJECT
public:
    HqCloseCb close_cb = nullptr;
    void *close_ud = nullptr;
    HqResizeCb resize_cb = nullptr;
    void *resize_ud = nullptr;
    HqStateCb state_cb = nullptr;
    void *state_ud = nullptr;
    HqKeyCb key_cb = nullptr;
    void *key_ud = nullptr;

    QString desktop_id;
    QPointer<QWidget> base_wv;
    QPointer<QWidget> toast_box;
    QList<QWidget *> resize_handles;
    bool backdrop_enabled = false;
    QColor backdrop_color = QColor(245, 245, 245);
    bool frameless = false;
    bool last_max = false;
    bool last_fs = false;
    bool resize_cursor_active = false;
    Qt::CursorShape resize_cursor_shape = Qt::ArrowCursor;

    explicit HqWindowWidget(bool is_frameless, bool transparent, bool keep_above)
        : QWidget(nullptr), frameless(is_frameless) {
        Qt::WindowFlags flags = Qt::Window;
        if (is_frameless) flags |= Qt::FramelessWindowHint;
        if (keep_above) flags |= Qt::WindowStaysOnTopHint;
        setWindowFlags(flags);
        if (transparent) {
            setAttribute(Qt::WA_TranslucentBackground, true);
        }
    }

    ~HqWindowWidget() override {
        clear_resize_cursor();
    }

    void clear_resize_cursor() {
        if (resize_cursor_active) {
            QGuiApplication::restoreOverrideCursor();
            resize_cursor_active = false;
        }
    }

    void set_resize_cursor(Qt::CursorShape shape) {
        if (!resize_cursor_active) {
            QGuiApplication::setOverrideCursor(QCursor(shape));
            resize_cursor_active = true;
            resize_cursor_shape = shape;
        } else if (resize_cursor_shape != shape) {
            QGuiApplication::changeOverrideCursor(QCursor(shape));
            resize_cursor_shape = shape;
        }
    }

    Qt::Edges resize_edges_at(const QPoint &pos) const {
        if (!rect().contains(pos)) return {};
        const int w = width();
        const int h = height();
        const int e = 6;
        const int c = 12;
        const bool on_l = pos.x() < e;
        const bool on_r = pos.x() >= w - e;
        const bool on_t = pos.y() < e;
        const bool on_b = pos.y() >= h - e;
        if (!on_l && !on_r && !on_t && !on_b) return {};
        Qt::Edges edges;
        if (on_l || ((on_t || on_b) && pos.x() < c)) edges |= Qt::LeftEdge;
        if (on_r || ((on_t || on_b) && pos.x() >= w - c)) edges |= Qt::RightEdge;
        if (on_t || ((on_l || on_r) && pos.y() < c)) edges |= Qt::TopEdge;
        if (on_b || ((on_l || on_r) && pos.y() >= h - c)) edges |= Qt::BottomEdge;
        return edges;
    }

    static Qt::CursorShape cursor_for_edges(Qt::Edges edges) {
        const bool l = edges.testFlag(Qt::LeftEdge);
        const bool r = edges.testFlag(Qt::RightEdge);
        const bool t = edges.testFlag(Qt::TopEdge);
        const bool b = edges.testFlag(Qt::BottomEdge);
        if ((t && l) || (b && r)) return Qt::SizeFDiagCursor;
        if ((t && r) || (b && l)) return Qt::SizeBDiagCursor;
        if (l || r) return Qt::SizeHorCursor;
        return Qt::SizeVerCursor;
    }

    void update_resize_handles_geometry() {
        if (resize_handles.size() != 8) return;
        const int w = width();
        const int h = height();
        const int e = 5;
        const int c = 10;
        bool hide_handles = isMaximized() || isFullScreen();
        for (auto *hw : resize_handles) hw->setVisible(!hide_handles);
        if (hide_handles) return;
        resize_handles[0]->setGeometry(c, 0, qMax(1, w - 2 * c), e);         // n
        resize_handles[1]->setGeometry(c, h - e, qMax(1, w - 2 * c), e);     // s
        resize_handles[2]->setGeometry(0, c, e, qMax(1, h - 2 * c));         // w
        resize_handles[3]->setGeometry(w - e, c, e, qMax(1, h - 2 * c));     // e
        resize_handles[4]->setGeometry(0, 0, c, c);                          // nw
        resize_handles[5]->setGeometry(w - c, 0, c, c);                      // ne
        resize_handles[6]->setGeometry(0, h - c, c, c);                      // sw
        resize_handles[7]->setGeometry(w - c, h - c, c, c);                  // se
        for (auto *hw : resize_handles) hw->raise();
    }

    bool eventFilter(QObject *obj, QEvent *ev) override {
        if (ev->type() == QEvent::KeyPress && key_cb) {
            auto *w = qobject_cast<QWidget *>(obj);
            if (w && (w == this || this->isAncestorOf(w))) {
                auto *ke = static_cast<QKeyEvent *>(ev);
                uint32_t mods = qt_mods_to_hq(ke->modifiers());
                if (key_cb(static_cast<uint32_t>(ke->key()), static_cast<uint32_t>(ke->nativeScanCode()), mods, key_ud)) {
                    return true;
                }
            }
        }
        if (frameless && !isMaximized() && !isFullScreen() && !resize_handles.isEmpty()) {
            const auto t = ev->type();
            if (obj == this && (t == QEvent::Leave || t == QEvent::WindowDeactivate || t == QEvent::Hide)) {
                clear_resize_cursor();
            } else if (t == QEvent::MouseButtonPress) {
                auto *w = qobject_cast<QWidget *>(obj);
                if (w && w->window() == this) {
                    auto *me = static_cast<QMouseEvent *>(ev);
                    if (me->button() == Qt::LeftButton) {
                        const QPoint pos = this->mapFromGlobal(me->globalPosition().toPoint());
                        const Qt::Edges edges = resize_edges_at(pos);
                        if (edges && this->windowHandle()) {
                            clear_resize_cursor();
                            this->windowHandle()->startSystemResize(edges);
                            return true;
                        }
                    }
                }
            } else if (t == QEvent::MouseMove) {
                auto *w = qobject_cast<QWidget *>(obj);
                if (w && w->window() == this) {
                    auto *me = static_cast<QMouseEvent *>(ev);
                    if (me->buttons() == Qt::NoButton) {
                        const QPoint pos = this->mapFromGlobal(me->globalPosition().toPoint());
                        if (const Qt::Edges edges = resize_edges_at(pos)) {
                            set_resize_cursor(cursor_for_edges(edges));
                        } else {
                            clear_resize_cursor();
                        }
                    }
                }
            } else if (t == QEvent::HoverMove) {
                auto *w = qobject_cast<QWidget *>(obj);
                if (w && w->window() == this) {
                    auto *he = static_cast<QHoverEvent *>(ev);
                    const QPoint pos = this->mapFromGlobal(w->mapToGlobal(he->position().toPoint()));
                    if (const Qt::Edges edges = resize_edges_at(pos)) {
                        set_resize_cursor(cursor_for_edges(edges));
                    } else {
                        clear_resize_cursor();
                    }
                }
            }
        } else if (resize_cursor_active) {
            clear_resize_cursor();
        }
        return QWidget::eventFilter(obj, ev);
    }

protected:
    void paintEvent(QPaintEvent *ev) override {
        if (backdrop_enabled) {
            QPainter p(this);
            p.setRenderHint(QPainter::Antialiasing, true);
            p.setPen(Qt::NoPen);
            p.setBrush(backdrop_color);
            if (!frameless || isMaximized() || isFullScreen()) {
                p.drawRect(rect());
            } else {
                p.drawRoundedRect(rect(), 12, 12);
            }
        }
        QWidget::paintEvent(ev);
    }

    void resizeEvent(QResizeEvent *ev) override {
        QWidget::resizeEvent(ev);
        if (base_wv) {
            base_wv->setGeometry(0, 0, width(), height());
        }
        update_resize_handles_geometry();
        update_toast_geometry();
        if (resize_cb) {
            resize_cb(width(), height(), resize_ud);
        }
    }

public:
    void update_toast_geometry() {
        if (!toast_box || !toast_box->isVisible()) return;
        const int pw = width();
        const int ph = height();
        const QSize sz = toast_box->sizeHint();
        const int bw = qMin(sz.width(), qMax(160, pw - 32));
        const int bh = qMax(36, sz.height());
        const int x = qMax(16, (pw - bw) / 2);
        const int y = qMax(16, ph - bh - 24);
        toast_box->setGeometry(x, y, bw, bh);
        toast_box->raise();
    }

protected:

    void changeEvent(QEvent *ev) override {
        QWidget::changeEvent(ev);
        if (ev->type() == QEvent::WindowStateChange) {
            bool mx = isMaximized();
            bool fs = isFullScreen();
            if (mx != last_max || fs != last_fs) {
                last_max = mx;
                last_fs = fs;
                update_resize_handles_geometry();
                if (state_cb) {
                    state_cb(mx ? 1 : 0, fs ? 1 : 0, state_ud);
                }
                update();
            }
        }
    }

    void showEvent(QShowEvent *ev) override {
        ScopedDesktopId guard(desktop_id);
        QWidget::showEvent(ev);
        apply_wayland_app_id(this);
        QPointer<HqWindowWidget> self(this);
        QTimer::singleShot(0, this, [self]() {
            if (self) apply_wayland_app_id(self);
        });
    }

    void closeEvent(QCloseEvent *ev) override {
        if (close_cb) {
            if (!close_cb(close_ud)) {
                ev->ignore();
                return;
            }
        }
        ev->accept();
    }
};

class HqResizeHandle : public QWidget {
    Q_OBJECT
public:
    Qt::Edges edges;
    HqWindowWidget *win;
    HqResizeHandle(Qt::Edges e, Qt::CursorShape cur, HqWindowWidget *parent)
        : QWidget(parent), edges(e), win(parent) {
        setCursor(cur);
        setAttribute(Qt::WA_NoSystemBackground, true);
        setAttribute(Qt::WA_TranslucentBackground, true);
        setMouseTracking(true);
    }
protected:
    void mousePressEvent(QMouseEvent *ev) override {
        if (ev->button() == Qt::LeftButton && win && win->windowHandle()) {
            win->windowHandle()->startSystemResize(edges);
            ev->accept();
            return;
        }
        QWidget::mousePressEvent(ev);
    }
};

struct HqWin {
    HqWindowWidget *w = nullptr;
    QPointer<QWidget> status_pill;
    QPointer<QWidget> split_chip;
    QPointer<QWidget> split_frame;
    QPointer<QWidget> split_hint;
    QPointer<QWidget> find_bar;
    QPointer<QWidget> host_widget;
    QString desktop_id;
};

struct HqHost {
    QWidget *wrap = nullptr;
    QStackedWidget *stack = nullptr;
};

struct HqStatusPill {
    QWidget *box = nullptr;
    QLabel *label = nullptr;
    HqVoidCb click_cb = nullptr;
    void *click_ud = nullptr;
    QPointer<QObject> click_filter;
};

struct HqFindBar {
    QWidget *box = nullptr;
    QLineEdit *entry = nullptr;
    QPushButton *case_btn = nullptr;
    QLabel *count = nullptr;
    QPushButton *prev = nullptr;
    QPushButton *next = nullptr;
    QPushButton *close_btn = nullptr;
};

struct HqSplitFrame {
    QWidget *w = nullptr;
};

struct HqSplitHint {
    QWidget *w = nullptr;
};

class HqSplitFrameWidget : public QWidget {
public:
    explicit HqSplitFrameWidget(QWidget *parent) : QWidget(parent) {
        setAttribute(Qt::WA_TransparentForMouseEvents, true);
        setAttribute(Qt::WA_TranslucentBackground, true);
        setAttribute(Qt::WA_NoSystemBackground, true);
    }
    void set_frame_color(int r, int g, int b) {
        m_color = QColor(r, g, b);
        update();
    }
protected:
    void paintEvent(QPaintEvent *) override {
        QPainter p(this);
        p.setRenderHint(QPainter::Antialiasing, true);
        QPen pen(m_color, 2);
        pen.setJoinStyle(Qt::MiterJoin);
        p.setPen(pen);
        p.setBrush(Qt::NoBrush);
        p.drawRect(QRectF(1, 1, qMax(0, width() - 2), qMax(0, height() - 2)));
    }
private:
    QColor m_color = QColor(59, 130, 246);
};

class HqSplitHintWidget : public QWidget {
public:
    explicit HqSplitHintWidget(QWidget *parent) : QWidget(parent) {
        setAttribute(Qt::WA_TransparentForMouseEvents, true);
        setAttribute(Qt::WA_TranslucentBackground, true);
        setAttribute(Qt::WA_NoSystemBackground, true);
    }
    void set_hint(const QString &label, bool dark) {
        m_label = label;
        m_dark = dark;
        update();
    }
protected:
    void paintEvent(QPaintEvent *) override {
        QPainter p(this);
        p.setRenderHint(QPainter::Antialiasing, true);
        p.fillRect(rect(), QColor(0, 0, 0, m_dark ? 90 : 40));
        QPen pen(QColor(59, 130, 246), 2, Qt::DashLine);
        pen.setJoinStyle(Qt::MiterJoin);
        p.setPen(pen);
        p.setBrush(Qt::NoBrush);
        p.drawRect(QRectF(1, 1, qMax(0, width() - 2), qMax(0, height() - 2)));
        QFont f = font();
        f.setPixelSize(13);
        p.setFont(f);
        QFontMetrics fm(f);
        QString text = fm.elidedText(QStringLiteral("+  ") + m_label, Qt::ElideRight, qMax(24, width() - 40));
        const int tw = fm.horizontalAdvance(text);
        const int padX = 12;
        const int pillH = 28;
        const int pillW = tw + padX * 2;
        const QRect pill((width() - pillW) / 2, (height() - pillH) / 2, pillW, pillH);
        p.setPen(Qt::NoPen);
        p.setBrush(m_dark ? QColor(36, 36, 40) : QColor(255, 255, 255));
        p.drawRoundedRect(pill, 14, 14);
        p.setPen(m_dark ? QColor(232, 232, 236) : QColor(31, 35, 40));
        p.drawText(pill, Qt::AlignCenter, text);
    }
private:
    QString m_label;
    bool m_dark = false;
};

class HqPillClickFilter : public QObject {
public:
    explicit HqPillClickFilter(HqStatusPill *pill) : m_pill(pill) {}
    bool eventFilter(QObject *obj, QEvent *ev) override {
        if (m_pill && ev->type() == QEvent::MouseButtonPress) {
            auto *me = static_cast<QMouseEvent *>(ev);
            if (me->button() == Qt::LeftButton && m_pill->click_cb) {
                m_pill->click_cb(m_pill->click_ud);
                return true;
            }
        }
        return QObject::eventFilter(obj, ev);
    }
private:
    HqStatusPill *m_pill;
};

static void apply_wayland_app_id(HqWindowWidget *w) {
    if (!w || w->desktop_id.isEmpty()) return;
    if (!QGuiApplication::platformName().contains(QStringLiteral("wayland"), Qt::CaseInsensitive)) return;
    QWindow *qwin = w->windowHandle();
    if (!qwin) return;
    auto *ww = dynamic_cast<QtWaylandClient::QWaylandWindow *>(qwin->handle());
    if (!ww) return;
    if (auto *ss = ww->shellSurface()) {
        ss->setAppId(w->desktop_id);
        if (!w->windowIcon().isNull()) {
            ss->setIcon(w->windowIcon());
        }
    }
}

/* ================================================================ */
/*                          C API Implementation                    */
/* ================================================================ */

static char g_dummy_arg0[] = "hermes-lite";
static char *g_dummy_argv[] = { g_dummy_arg0, nullptr };
static int g_dummy_argc = 1;

extern "C" {

void hq_app_set_extra_flags(const char *flags_utf8) {
    if (!flags_utf8 || flags_utf8[0] == '\0') {
        g_extra_chromium_flags.clear();
        return;
    }
    g_extra_chromium_flags = QString::fromUtf8(flags_utf8).trimmed();
}

void hq_app_init(const char *app_id, const char *proxy_url, const char *proxy_bypass, int disable_gpu) {
    if (g_app) return;

    // Register custom UI scheme BEFORE constructing QApplication.
    QWebEngineUrlScheme uiScheme("hermes-ui");
    uiScheme.setSyntax(QWebEngineUrlScheme::Syntax::Host);
    uiScheme.setFlags(
        QWebEngineUrlScheme::SecureScheme |
        QWebEngineUrlScheme::LocalAccessAllowed |
        QWebEngineUrlScheme::ContentSecurityPolicyIgnored |
        QWebEngineUrlScheme::FetchApiAllowed |
        QWebEngineUrlScheme::CorsEnabled
    );
    QWebEngineUrlScheme::registerScheme(uiScheme);

    g_widevine_path = detect_widevine_path();
    if (qEnvironmentVariableIsEmpty("QTWEBENGINE_CHROMIUM_FLAGS")) {
        QStringList flags;
        if (proxy_bypass && proxy_bypass[0] != '\0') {
            flags << QStringLiteral("--proxy-bypass-list=%1").arg(QString::fromUtf8(proxy_bypass));
        }
        flags << QStringLiteral("--enable-quic");
        flags << QStringLiteral("--enable-smooth-scrolling");
        if (disable_gpu) {
            flags << QStringLiteral("--disable-gpu");
        } else {
            flags << QStringLiteral("--enable-gpu-rasterization");
            flags << QStringLiteral("--ignore-gpu-blocklist");
        }
        if (!g_widevine_path.isEmpty()) {
            flags << QStringLiteral("--widevine-path=%1").arg(g_widevine_path);
        }
        if (!g_extra_chromium_flags.isEmpty()) {
            flags << g_extra_chromium_flags;
        }
        qputenv("QTWEBENGINE_CHROMIUM_FLAGS", flags.join(' ').toUtf8());
    }

    if (qEnvironmentVariableIsEmpty("QTWEBENGINE_DICTIONARIES_PATH")) {
        const QStringList dictDirs = {
            QDir::homePath() + QStringLiteral("/.local/share/hermes-lite/dictionaries"),
            QStringLiteral("/usr/share/hunspell-bdic"),
            QStringLiteral("/usr/share/qt6/qtwebengine_dictionaries"),
        };
        for (const QString &dir : dictDirs) {
            QDir d(dir);
            if (d.exists() && !d.entryList(QStringList{QStringLiteral("*.bdic")}, QDir::Files).isEmpty()) {
                qputenv("QTWEBENGINE_DICTIONARIES_PATH", dir.toUtf8());
                break;
            }
        }
    }

    QCoreApplication::setAttribute(Qt::AA_ShareOpenGLContexts);
    g_app = new QApplication(g_dummy_argc, g_dummy_argv);
    if (app_id && app_id[0] != '\0') {
        QGuiApplication::setDesktopFileName(QString::fromUtf8(app_id));
    }
    QCoreApplication::setApplicationName(QStringLiteral("hermes-lite"));
    QApplication::setQuitOnLastWindowClosed(false);
    if (proxy_url && proxy_url[0] != '\0') {
        const QUrl pu(QString::fromUtf8(proxy_url));
        if (!pu.host().isEmpty() && pu.port() > 0) {
            hq_set_proxy(pu.host().toUtf8().constData(), pu.port());
        }
    }
}

void hq_set_proxy(const char *host, int port) {
    if (host && host[0] != '\0' && port > 0 && port <= 65535) {
        QNetworkProxy proxy(QNetworkProxy::HttpProxy, QString::fromUtf8(host), static_cast<quint16>(port));
        QNetworkProxy::setApplicationProxy(proxy);
    } else {
        QNetworkProxy::setApplicationProxy(QNetworkProxy(QNetworkProxy::NoProxy));
    }
}

void hq_register_ui_html(const char *host, const char *html_utf8, size_t len) {
    if (!host || !html_utf8) return;
    std::lock_guard<std::mutex> lk(g_ui_mutex);
    g_ui_html[QString::fromUtf8(host).toLower().toStdString()] = QByteArray(html_utf8, static_cast<qsizetype>(len));
}

int hq_app_run(void) {
    if (!g_app) return 1;
    return g_app->exec();
}

void hq_app_quit(void) {
    if (g_app) {
        QMetaObject::invokeMethod(g_app, []() { g_app->exit(0); }, Qt::QueuedConnection);
    }
}

void hq_set_dark_theme(int dark) {
    if (!g_app) return;
    QGuiApplication::styleHints()->setColorScheme(dark ? Qt::ColorScheme::Dark : Qt::ColorScheme::Light);
}

void hq_post_idle(HqVoidCb cb, void *ud) {
    if (!cb || !g_app) return;
    QTimer::singleShot(0, g_app, [cb, ud]() { cb(ud); });
}

uint64_t hq_post_timer(uint32_t ms, int repeat, HqTimerCb cb, void *ud) {
    if (!cb || !g_app) return 0;
    uint64_t id;
    auto *t = new QTimer(g_app);
    t->setInterval(static_cast<int>(ms));
    t->setSingleShot(!repeat);
    {
        std::lock_guard<std::mutex> lk(g_timer_mutex);
        id = g_next_timer_id++;
        g_timers[id] = t;
    }
    QObject::connect(t, &QTimer::timeout, g_app, [id, repeat, cb, ud]() {
        int cont = cb(ud);
        if (!repeat || !cont) {
            QPointer<QTimer> tp;
            {
                std::lock_guard<std::mutex> lk(g_timer_mutex);
                auto it = g_timers.find(id);
                if (it != g_timers.end()) {
                    tp = it->second;
                    g_timers.erase(it);
                }
            }
            if (tp) {
                tp->stop();
                tp->deleteLater();
            }
        }
    });
    t->start();
    return id;
}

void hq_cancel_timer(uint64_t id) {
    QPointer<QTimer> tp;
    {
        std::lock_guard<std::mutex> lk(g_timer_mutex);
        auto it = g_timers.find(id);
        if (it != g_timers.end()) {
            tp = it->second;
            g_timers.erase(it);
        }
    }
    if (tp) {
        tp->stop();
        tp->deleteLater();
    }
}

void hq_get_versions(char *qt_buf, size_t qt_cap, char *chromium_buf, size_t ch_cap) {
    copy_str_to_buf(QString::fromLatin1(qVersion()), qt_buf, qt_cap);
    copy_str_to_buf(QString::fromLatin1(qWebEngineChromiumVersion()), chromium_buf, ch_cap);
}

void hq_get_widevine_path(char *buf, size_t cap) {
    copy_str_to_buf(g_widevine_path, buf, cap);
}

void hq_monitor_workarea(int *x, int *y, int *w, int *h) {
    QScreen *scr = QGuiApplication::primaryScreen();
    QRect r = scr ? scr->availableGeometry() : QRect(0, 0, 1920, 1080);
    if (x) *x = r.x();
    if (y) *y = r.y();
    if (w) *w = r.width();
    if (h) *h = r.height();
}

void hq_adblock_set_rules(const char *json_utf8, size_t len) {
    if (!json_utf8) return;
    QJsonParseError err{};
    QJsonDocument doc = QJsonDocument::fromJson(QByteArray(json_utf8, static_cast<qsizetype>(len)), &err);
    if (err.error != QJsonParseError::NoError || !doc.isArray()) return;

    std::unordered_set<std::string> domains;
    std::vector<QRegularExpression> regexes;
    QStringList selectors;

    // Fast extractor for ^https?://([a-z0-9-]+\.)*domain\.tld/$
    static const QRegularExpression simpleDomRe(
        QStringLiteral("^\\^https\\?://\\(\\[a-z0-9-\\]\\+\\\\\\.\\)\\*([a-z0-9\\\\.-]+)/$"));

    const QJsonArray arr = doc.array();
    for (const auto &v : arr) {
        if (!v.isObject()) continue;
        const QJsonObject obj = v.toObject();
        const QJsonObject action = obj.value(QLatin1String("action")).toObject();
        const QString atype = action.value(QLatin1String("type")).toString();
        if (atype == QLatin1String("css-display-none")) {
            const QString sel = action.value(QLatin1String("selector")).toString().trimmed();
            if (!sel.isEmpty()) selectors << sel;
            continue;
        }
        if (atype != QLatin1String("block")) continue;
        const QString uf = obj.value(QLatin1String("trigger")).toObject().value(QLatin1String("url-filter")).toString();
        if (uf.isEmpty()) continue;

        auto m = simpleDomRe.match(uf);
        if (m.hasMatch()) {
            QString dom = m.captured(1);
            dom.replace(QStringLiteral("\\."), QStringLiteral("."));
            dom = dom.toLower();
            if (!dom.isEmpty() && !dom.endsWith(QLatin1Char('.'))) {
                domains.insert(dom.toStdString());
                continue;
            }
        }
        QRegularExpression re(uf, QRegularExpression::CaseInsensitiveOption);
        if (re.isValid()) {
            regexes.push_back(re);
        }
    }

    QString css;
    if (!selectors.isEmpty()) {
        css = selectors.join(QLatin1String(", ")) + QStringLiteral(" { display: none !important; }");
    }

    std::unique_lock<std::shared_mutex> lk(g_adblock_mutex);
    g_adblock_domains = std::move(domains);
    g_adblock_exceptions.clear();
    g_adblock_regexes = std::move(regexes);
    g_adblock_cosmetic_css = css;
    g_adblock_rule_count.store(
        static_cast<uint64_t>(g_adblock_domains.size() + g_adblock_regexes.size() + selectors.size()),
        std::memory_order_relaxed);
}

static bool looks_like_domain_token(const QString &s) {
    if (s.isEmpty() || s.size() > 253 || !s.contains(QLatin1Char('.'))) return false;
    if (s.startsWith(QLatin1Char('.')) || s.endsWith(QLatin1Char('.'))) return false;
    for (const QChar c : s) {
        if (!(c.isLetterOrNumber() || c == QLatin1Char('.') || c == QLatin1Char('-'))) return false;
    }
    return true;
}

void hq_adblock_set_filter_text(const char *text_utf8, size_t len) {
    if (!text_utf8 || len == 0) return;
    std::unordered_set<std::string> domains;
    std::unordered_set<std::string> exceptions;
    QStringList selectors;

    const QString all = QString::fromUtf8(text_utf8, static_cast<qsizetype>(len));
    const QStringList lines = all.split(QLatin1Char('\n'));
    for (const QString &raw : lines) {
        QString line = raw.trimmed();
        if (line.isEmpty() || line.startsWith(QLatin1Char('!')) || line.startsWith(QLatin1Char('#'))) {
            if (line.startsWith(QLatin1String("##")) && !line.startsWith(QLatin1String("#@#")) && !line.startsWith(QLatin1String("#?#"))) {
                const QString sel = line.mid(2).trimmed();
                if (!sel.isEmpty() && selectors.size() < 2000) selectors << sel;
            }
            continue;
        }
        if (line.startsWith(QLatin1Char('['))) continue; // [Adblock Plus 2.0] header

        // hosts-file syntax: 0.0.0.0 domain.tld / 127.0.0.1 domain.tld
        if (line.startsWith(QLatin1String("0.0.0.0 ")) || line.startsWith(QLatin1String("127.0.0.1 "))) {
            const QStringList parts = line.split(QRegularExpression(QStringLiteral("\\s+")), Qt::SkipEmptyParts);
            if (parts.size() >= 2) {
                QString dom = parts[1].toLower();
                if (dom != QLatin1String("localhost") && looks_like_domain_token(dom)) {
                    domains.insert(dom.toStdString());
                }
            }
            continue;
        }

        // Skip scriptlet / procedural cosmetic filters for now
        if (line.contains(QLatin1String("#+#")) || line.contains(QLatin1String("#$#")) || line.contains(QLatin1String("##"))) {
            continue;
        }

        // ABP exception rule: @@||domain.tld^
        bool is_exc = false;
        if (line.startsWith(QLatin1String("@@"))) {
            is_exc = true;
            line = line.mid(2);
        }
        if (!line.startsWith(QLatin1String("||"))) continue;
        line = line.mid(2);
        const int dollar = line.indexOf(QLatin1Char('$'));
        QString opts;
        if (dollar >= 0) {
            opts = line.mid(dollar + 1);
            line = line.left(dollar);
        }
        bool opts_allowed = true;
        if (!opts.isEmpty()) {
            const QStringList tokens = opts.split(QLatin1Char(','), Qt::SkipEmptyParts);
            for (const QString &rawToken : tokens) {
                const QString tok = rawToken.trimmed().toLower();
                if (tok.isEmpty()) continue;
                if (tok == QLatin1String("third-party") || tok == QLatin1String("3p")) continue;
                if (!is_exc &&
                    (tok == QLatin1String("script") || tok == QLatin1String("image") ||
                     tok == QLatin1String("stylesheet") || tok == QLatin1String("css") ||
                     tok == QLatin1String("xmlhttprequest") || tok == QLatin1String("xhr") ||
                     tok == QLatin1String("subdocument") || tok == QLatin1String("frame") ||
                     tok == QLatin1String("media") || tok == QLatin1String("font") ||
                     tok == QLatin1String("object") || tok == QLatin1String("other") ||
                     tok == QLatin1String("ping") || tok == QLatin1String("websocket"))) {
                    continue;
                }
                opts_allowed = false;
                break;
            }
        }
        if (!opts_allowed) continue;
        if (line.endsWith(QLatin1Char('^'))) {
            line.chop(1);
        }
        if (line.endsWith(QLatin1Char('/'))) {
            line.chop(1);
        }
        if (line.contains(QLatin1Char('/')) || line.contains(QLatin1Char('*'))) {
            continue;
        }
        const QString dom = line.toLower();
        if (looks_like_domain_token(dom)) {
            if (is_exc) exceptions.insert(dom.toStdString());
            else domains.insert(dom.toStdString());
        }
    }

    std::unique_lock<std::shared_mutex> lk(g_adblock_mutex);
    for (const auto &d : domains) g_adblock_domains.insert(d);
    for (const auto &e : exceptions) g_adblock_exceptions.insert(e);
    if (!selectors.isEmpty()) {
        const QString extra = selectors.join(QLatin1String(", ")) + QStringLiteral(" { display: none !important; }");
        if (g_adblock_cosmetic_css.isEmpty()) g_adblock_cosmetic_css = extra;
        else g_adblock_cosmetic_css += QLatin1Char('\n') + extra;
    }
    g_adblock_rule_count.store(
        static_cast<uint64_t>(g_adblock_domains.size() + g_adblock_exceptions.size() + g_adblock_regexes.size() + selectors.size()),
        std::memory_order_relaxed);
}

void hq_adblock_set_allowlist(const char *hosts_newline_utf8, size_t len) {
    std::unordered_set<std::string> set;
    if (hosts_newline_utf8 && len > 0) {
        const QString s = QString::fromUtf8(hosts_newline_utf8, static_cast<qsizetype>(len));
        for (const QString &line : s.split(QLatin1Char('\n'))) {
            QString h = line.trimmed().toLower();
            if (h.startsWith(QLatin1String("www."))) h = h.mid(4);
            if (!h.isEmpty()) set.insert(h.toStdString());
        }
    }
    std::unique_lock<std::shared_mutex> lk(g_adblock_mutex);
    g_adblock_allowlist = std::move(set);
}

void hq_adblock_set_enabled(int enabled) {
    g_adblock_enabled.store(enabled != 0, std::memory_order_relaxed);
}

uint64_t hq_adblock_blocked_count(void) {
    return g_adblock_blocked.load(std::memory_order_relaxed);
}

uint64_t hq_adblock_host_blocked_count(const char *host) {
    if (!host || host[0] == '\0') return 0;
    const std::string key = QString::fromUtf8(host).trimmed().toLower().toStdString();
    std::shared_lock<std::shared_mutex> lk(g_adblock_mutex);
    auto it = g_adblock_host_counts.find(key);
    return (it != g_adblock_host_counts.end()) ? it->second : 0;
}

uint64_t hq_adblock_rule_count(void) {
    return g_adblock_rule_count.load(std::memory_order_relaxed);
}

int hq_adblock_would_block(const char *req_host, const char *first_party_host) {
    const QString req = QString::fromUtf8(req_host ? req_host : "");
    const QString fp = QString::fromUtf8(first_party_host ? first_party_host : "");
    std::shared_lock<std::shared_mutex> lk(g_adblock_mutex);
    return adblock_request_would_block(req, req, fp) ? 1 : 0;
}

HqProfile *hq_profile_create(const char *storage_name, const char *data_dir, const char *cache_dir, int ephemeral) {
    auto *p = new HqProfile();
    p->ephemeral = (ephemeral != 0);
    QString sname = QString::fromUtf8(storage_name ? storage_name : "default");
    if (p->ephemeral) {
        p->profile = new QWebEngineProfile(g_app);
        p->profile->setPersistentPermissionsPolicy(QWebEngineProfile::PersistentPermissionsPolicy::StoreInMemory);
    } else {
        QWebEngineProfileBuilder builder;
        if (data_dir && data_dir[0] != '\0') {
            QDir().mkpath(QString::fromUtf8(data_dir));
            builder.setPersistentStoragePath(QString::fromUtf8(data_dir));
        }
        if (cache_dir && cache_dir[0] != '\0') {
            QDir().mkpath(QString::fromUtf8(cache_dir));
            builder.setCachePath(QString::fromUtf8(cache_dir));
        }
        builder.setHttpCacheType(QWebEngineProfile::DiskHttpCache);
        builder.setHttpCacheMaximumSize(512 * 1024 * 1024);
        builder.setPersistentCookiesPolicy(QWebEngineProfile::AllowPersistentCookies);
        builder.setPersistentPermissionsPolicy(QWebEngineProfile::PersistentPermissionsPolicy::StoreInMemory);
        if (sname != QLatin1String("hermes-ui")) {
            QList<QSslCertificate> extra_cas;
            {
                std::lock_guard<std::mutex> lk(g_custom_ca_mutex);
                extra_cas = g_custom_cas;
            }
            if (!extra_cas.isEmpty()) {
                builder.setAdditionalTrustedCertificates(extra_cas);
            }
        }
        p->profile = builder.createProfile(sname, g_app);
    }

    // Install custom UI scheme handler on every profile
    p->ui_handler = new HqUiSchemeHandler(p->profile);
    p->profile->installUrlSchemeHandler("hermes-ui", p->ui_handler);

    // Install native IO-thread adblock interceptor on browsing profiles
    if (sname != QLatin1String("hermes-ui")) {
        p->interceptor = new HqAdblockInterceptor(p->profile);
        p->profile->setUrlRequestInterceptor(p->interceptor);
    }
    return p;
}

void hq_profile_set_download_cb(HqProfile *p, HqDownloadCb cb, void *ud) {
    if (!p || !p->profile || !cb) return;
    QObject::connect(p->profile, &QWebEngineProfile::downloadRequested, p->profile,
        [cb, ud](QWebEngineDownloadRequest *req) {
            auto *dl = new HqDownload(req);
            QByteArray url = req->url().toString().toUtf8();
            QByteArray fname = req->suggestedFileName().toUtf8();
            QByteArray mime = req->mimeType().toUtf8();
            cb(dl, url.constData(), fname.constData(), mime.constData(), req->totalBytes(), ud);
        });
}

void hq_profile_clear_data(HqProfile *p, int clear_cookies, int clear_cache) {
    if (!p || !p->profile) return;
    if (clear_cookies && p->profile->cookieStore()) {
        p->profile->cookieStore()->deleteAllCookies();
    }
    if (clear_cache) {
        p->profile->clearHttpCache();
        p->profile->clearAllVisitedLinks();
    }
}

void hq_profile_clear_site_cookies(HqProfile *p, const char *host) {
    if (!p || !p->profile || !host || !p->profile->cookieStore()) return;
    QString target = QString::fromUtf8(host).toLower();
    // QtWebEngine does not expose synchronous cookie enumeration by host in a simple call;
    // loadAllCookies is async and triggers cookieAdded for existing cookies.
    // Debounce disconnect after 250 ms of silence with a 5 s hard cap.
    auto *store = p->profile->cookieStore();
    auto conn = std::make_shared<QMetaObject::Connection>();
    auto idle = std::make_shared<QPointer<QTimer>>(new QTimer(store));
    (*idle)->setSingleShot(true);
    (*idle)->setInterval(250);
    auto done = std::make_shared<std::atomic<bool>>(false);
    auto finish = [conn, idle, done]() {
        if (done->exchange(true)) return;
        QObject::disconnect(*conn);
        if (*idle) {
            (*idle)->stop();
            (*idle)->deleteLater();
        }
    };
    QObject::connect(idle->data(), &QTimer::timeout, store, finish);
    QTimer::singleShot(5000, store, finish);
    *conn = QObject::connect(store, &QWebEngineCookieStore::cookieAdded, store,
        [store, target, idle](const QNetworkCookie &c) {
            if (*idle) (*idle)->start();
            QString dom = c.domain().toLower();
            if (dom.startsWith(QLatin1Char('.'))) dom = dom.mid(1);
            if (dom == target || dom.endsWith(QLatin1Char('.') + target) || target.endsWith(QLatin1Char('.') + dom)) {
                store->deleteCookie(c);
            }
        });
    (*idle)->start();
    store->loadAllCookies();
}

void hq_profile_set_permission(HqProfile *p, const char *origin_url, const char *kind, int state) {
    if (!p || !p->profile || !origin_url || !kind || origin_url[0] == '\0' || kind[0] == '\0') return;
    const QUrl origin = QUrl::fromUserInput(QString::fromUtf8(origin_url));
    if (!origin.isValid() || origin.host().isEmpty()) return;
    const auto types = perm_types_for_key(QString::fromUtf8(kind));
    for (auto pt : types) {
        QWebEnginePermission perm = p->profile->queryPermission(origin, pt);
        if (!perm.isValid()) continue;
        if (state > 0) perm.grant();
        else if (state == 0) perm.deny();
        else perm.reset();
    }
}

void hq_profile_set_block_3p_cookies(HqProfile *p, int block) {
    if (!p || !p->profile) return;
    if (!p->block_3p_cookies) {
        p->block_3p_cookies = std::make_shared<std::atomic<bool>>(block != 0);
    } else {
        p->block_3p_cookies->store(block != 0, std::memory_order_relaxed);
    }
    if (!p->cookie_filter_installed && p->profile->cookieStore()) {
        p->cookie_filter_installed = true;
        auto flag = p->block_3p_cookies;
        p->profile->cookieStore()->setCookieFilter(
            [flag](const QWebEngineCookieStore::FilterRequest &req) {
                if (flag->load(std::memory_order_relaxed) && req.thirdParty) {
                    return false;
                }
                return true;
            }
        );
    }
}

void hq_profile_set_notification_cb(HqProfile *p, HqNotifyCb cb, void *ud) {
    if (!p || !p->profile || !cb) return;
    p->profile->setNotificationPresenter([cb, ud](std::unique_ptr<QWebEngineNotification> notif) {
        if (!notif) return;
        const QByteArray origin = notif->origin().host().toUtf8();
        const QByteArray title = notif->title().toUtf8();
        const QByteArray msg = notif->message().toUtf8();
        QByteArray iconPng;
        const QImage img = notif->icon();
        if (!img.isNull()) {
            iconPng = image_to_png_bytes(img.scaled(64, 64, Qt::KeepAspectRatio, Qt::SmoothTransformation));
        }
        notif->show();
        cb(
            origin.constData(),
            title.constData(),
            msg.constData(),
            iconPng.isEmpty() ? nullptr : reinterpret_cast<const uint8_t *>(iconPng.constData()),
            static_cast<size_t>(iconPng.size()),
            ud
        );
        notif->close();
    });
}

void hq_certs_set_custom_cas(const char *pem_bundle_utf8, size_t len) {
    QList<QSslCertificate> parsed;
    if (pem_bundle_utf8 && len > 0) {
        parsed = QSslCertificate::fromData(
            QByteArray(pem_bundle_utf8, static_cast<qsizetype>(len)),
            QSsl::Pem
        );
    }
    {
        std::lock_guard<std::mutex> lk(g_custom_ca_mutex);
        g_custom_cas = parsed;
    }
    QList<QSslCertificate> combined = system_ca_certs();
    combined.append(parsed);
    QSslConfiguration defCfg = QSslConfiguration::defaultConfiguration();
    defCfg.setCaCertificates(combined);
    QSslConfiguration::setDefaultConfiguration(defCfg);
}

void hq_cert_fetch(const char *host, int port, const char *proxy_host, int proxy_port, HqStrCb cb, void *ud) {
    if (!cb) return;
    if (!g_app || !host || host[0] == '\0') {
        QByteArray out = QJsonDocument(QJsonObject{
            {QStringLiteral("ok"), false},
            {QStringLiteral("error"), QStringLiteral("Invalid host")}
        }).toJson(QJsonDocument::Compact);
        cb(out.constData(), ud);
        return;
    }
    const QString hostStr = QString::fromUtf8(host);
    const quint16 portNum = static_cast<quint16>((port > 0 && port <= 65535) ? port : 443);

    auto *sock = new QSslSocket(g_app);
    auto done = std::make_shared<bool>(false);
    auto sslErrs = std::make_shared<QJsonArray>();
    auto *timer = new QTimer(sock);
    timer->setSingleShot(true);
    timer->setInterval(8000);

    auto finish = [sock, done, timer, cb, ud](const QJsonObject &obj) {
        if (*done) return;
        *done = true;
        timer->stop();
        QObject::disconnect(sock, nullptr, nullptr, nullptr);
        QByteArray out = QJsonDocument(obj).toJson(QJsonDocument::Compact);
        cb(out.constData(), ud);
        sock->abort();
        sock->deleteLater();
    };

    if (proxy_host && proxy_host[0] != '\0' && proxy_port > 0 && proxy_port <= 65535) {
        sock->setProxy(QNetworkProxy(
            QNetworkProxy::HttpProxy,
            QString::fromUtf8(proxy_host),
            static_cast<quint16>(proxy_port)
        ));
    }

    QObject::connect(sock, &QSslSocket::sslErrors, sock, [sock, sslErrs](const QList<QSslError> &errors) {
        for (const QSslError &e : errors) {
            QJsonObject eo;
            eo.insert(QStringLiteral("code"), static_cast<int>(e.error()));
            eo.insert(QStringLiteral("message"), e.errorString());
            sslErrs->append(eo);
        }
        sock->ignoreSslErrors();
    });

    QObject::connect(sock, &QSslSocket::encrypted, sock, [sock, hostStr, portNum, sslErrs, finish]() {
        QList<QSslCertificate> chain = sock->peerCertificateChain();
        if (chain.isEmpty()) {
            QSslCertificate leaf = sock->peerCertificate();
            if (!leaf.isNull()) chain.append(leaf);
        }
        const QSslCipher cipher = sock->sessionCipher();
        QJsonObject cipherObj;
        cipherObj.insert(QStringLiteral("name"), cipher.name());
        cipherObj.insert(QStringLiteral("usedBits"), cipher.usedBits());
        cipherObj.insert(QStringLiteral("keyExchange"), cipher.keyExchangeMethod());
        cipherObj.insert(QStringLiteral("encryption"), cipher.encryptionMethod());
        cipherObj.insert(QStringLiteral("authentication"), cipher.authenticationMethod());

        QJsonObject obj;
        obj.insert(QStringLiteral("ok"), true);
        obj.insert(QStringLiteral("host"), hostStr);
        obj.insert(QStringLiteral("port"), static_cast<int>(portNum));
        obj.insert(QStringLiteral("protocol"), ssl_protocol_name(sock->sessionProtocol()));
        obj.insert(QStringLiteral("cipher"), cipherObj);
        obj.insert(QStringLiteral("verified"), sslErrs->isEmpty());
        obj.insert(QStringLiteral("errors"), *sslErrs);
        obj.insert(QStringLiteral("chain"), cert_chain_to_json(chain));
        finish(obj);
    });

    QObject::connect(sock, &QAbstractSocket::errorOccurred, sock, [sock, hostStr, portNum, finish](QAbstractSocket::SocketError) {
        finish(QJsonObject{
            {QStringLiteral("ok"), false},
            {QStringLiteral("host"), hostStr},
            {QStringLiteral("port"), static_cast<int>(portNum)},
            {QStringLiteral("error"), sock->errorString()}
        });
    });

    QObject::connect(timer, &QTimer::timeout, sock, [hostStr, portNum, finish]() {
        finish(QJsonObject{
            {QStringLiteral("ok"), false},
            {QStringLiteral("host"), hostStr},
            {QStringLiteral("port"), static_cast<int>(portNum)},
            {QStringLiteral("error"), QStringLiteral("Connection timed out")}
        });
    });

    timer->start();
    sock->connectToHostEncrypted(hostStr, portNum);
}

void hq_cert_system_cas(HqStrCb cb, void *ud) {
    if (!cb) return;
    QJsonArray arr;
    const auto cas = system_ca_certs();
    for (const QSslCertificate &c : cas) {
        if (c.isNull()) continue;
        QJsonObject o;
        o.insert(QStringLiteral("subjectCn"), c.subjectDisplayName());
        o.insert(QStringLiteral("subjectOrg"), c.subjectInfo(QSslCertificate::Organization).join(QStringLiteral(", ")));
        o.insert(QStringLiteral("issuerCn"), c.issuerDisplayName());
        o.insert(QStringLiteral("notAfter"), c.expiryDate().toUTC().toString(Qt::ISODate));
        o.insert(QStringLiteral("notAfterTs"), static_cast<qint64>(c.expiryDate().toUTC().toSecsSinceEpoch()));
        o.insert(QStringLiteral("sha256"), colon_hex(c.digest(QCryptographicHash::Sha256)));
        arr.append(o);
    }
    QByteArray out = QJsonDocument(arr).toJson(QJsonDocument::Compact);
    cb(out.constData(), ud);
}

void hq_cert_system_ca_detail(const char *sha256, HqStrCb cb, void *ud) {
    if (!cb) return;
    const QString target = QString::fromUtf8(sha256 ? sha256 : "").trimmed().toUpper();
    if (!target.isEmpty()) {
        for (const QSslCertificate &c : system_ca_certs()) {
            if (colon_hex(c.digest(QCryptographicHash::Sha256)) == target) {
                QJsonObject obj;
                obj.insert(QStringLiteral("ok"), true);
                obj.insert(QStringLiteral("host"), c.subjectDisplayName());
                obj.insert(QStringLiteral("verified"), true);
                obj.insert(QStringLiteral("chain"), QJsonArray{cert_to_json(c)});
                QByteArray out = QJsonDocument(obj).toJson(QJsonDocument::Compact);
                cb(out.constData(), ud);
                return;
            }
        }
    }
    QByteArray out = QJsonDocument(QJsonObject{
        {QStringLiteral("ok"), false},
        {QStringLiteral("error"), QStringLiteral("Certificate not found")}
    }).toJson(QJsonDocument::Compact);
    cb(out.constData(), ud);
}

void hq_cert_parse_data(const uint8_t *data, size_t len, HqStrCb cb, void *ud) {
    if (!cb) return;
    QList<QSslCertificate> certs;
    if (data && len > 0) {
        QByteArray raw(reinterpret_cast<const char *>(data), static_cast<qsizetype>(len));
        certs = QSslCertificate::fromData(raw, QSsl::Pem);
        if (certs.isEmpty()) {
            certs = QSslCertificate::fromData(raw, QSsl::Der);
        }
    }
    QJsonObject obj;
    obj.insert(QStringLiteral("ok"), !certs.isEmpty());
    obj.insert(QStringLiteral("certs"), cert_chain_to_json(certs));
    QByteArray out = QJsonDocument(obj).toJson(QJsonDocument::Compact);
    cb(out.constData(), ud);
}

void hq_profile_set_spellcheck(HqProfile *p, int enabled, const char *langs_csv) {
    if (!p || !p->profile) return;
    p->profile->setSpellCheckEnabled(enabled != 0);
    if (langs_csv && langs_csv[0] != '\0') {
        QStringList langs;
        for (const QString &part : QString::fromUtf8(langs_csv).split(QLatin1Char(','), Qt::SkipEmptyParts)) {
            const QString t = part.trimmed();
            if (!t.isEmpty()) langs << t;
        }
        if (!langs.isEmpty()) {
            p->profile->setSpellCheckLanguages(langs);
        }
    }
}

void hq_spellcheck_available_langs(HqStrCb cb, void *ud) {
    if (!cb) return;
    QStringList out;
    const QString env = QString::fromUtf8(qgetenv("QTWEBENGINE_DICTIONARIES_PATH"));
    const QStringList dirs = env.isEmpty()
        ? QStringList{
            QDir::homePath() + QStringLiteral("/.local/share/hermes-lite/dictionaries"),
            QStringLiteral("/usr/share/hunspell-bdic"),
            QStringLiteral("/usr/share/qt6/qtwebengine_dictionaries"),
        }
        : QStringList{env};
    for (const QString &dir : dirs) {
        QDir d(dir);
        if (!d.exists()) continue;
        for (const QString &f : d.entryList(QStringList{QStringLiteral("*.bdic")}, QDir::Files)) {
            const QString base = f.left(f.size() - 5);
            if (!out.contains(base)) out << base;
        }
    }
    QJsonArray arr;
    for (const QString &l : out) arr.append(l);
    const QByteArray json = QJsonDocument(arr).toJson(QJsonDocument::Compact);
    cb(json.constData(), ud);
}

int hq_profile_import_netscape_cookies(HqProfile *p, const char *jar_path) {
    if (!p || !p->profile || p->ephemeral || !jar_path || jar_path[0] == '\0') return 0;
    QWebEngineCookieStore *store = p->profile->cookieStore();
    if (!store) return 0;
    QFile f(QString::fromUtf8(jar_path));
    if (!f.open(QIODevice::ReadOnly)) return 0;

    const qint64 now = QDateTime::currentSecsSinceEpoch();
    QList<QPair<QNetworkCookie, QUrl>> batch;

    while (!f.atEnd()) {
        QByteArray line = f.readLine();
        while (line.endsWith('\n') || line.endsWith('\r')) line.chop(1);
        if (line.isEmpty()) continue;

        bool httpOnly = false;
        if (line.startsWith("#HttpOnly_")) {
            httpOnly = true;
            line = line.mid(10);
        } else if (line.startsWith('#')) {
            continue;
        }

        const QList<QByteArray> cols = line.split('\t');
        if (cols.size() < 7) continue;

        const QByteArray domainRaw = cols[0].trimmed();
        const bool includeSubdomains = (cols[1].trimmed().compare("TRUE", Qt::CaseInsensitive) == 0);
        const QByteArray pathRaw = cols[2].trimmed();
        const bool secure = (cols[3].trimmed().compare("TRUE", Qt::CaseInsensitive) == 0);
        bool expOk = false;
        const qint64 expires = cols[4].trimmed().toLongLong(&expOk);
        const QByteArray name = cols[5];
        const QByteArray value = cols[6];

        if (domainRaw.isEmpty() || name.isEmpty()) continue;
        if (expOk && expires > 0 && expires <= now) continue;

        QNetworkCookie c(name, value);
        const QString cookiePath = pathRaw.isEmpty() ? QStringLiteral("/") : QString::fromUtf8(pathRaw);
        c.setPath(cookiePath);
        c.setSecure(secure);
        c.setHttpOnly(httpOnly);
        if (expOk && expires > 0) {
            c.setExpirationDate(QDateTime::fromSecsSinceEpoch(expires, QTimeZone::utc()));
        }
        if (cols.size() >= 8) {
            const QByteArray ss = cols[7].trimmed();
            if (ss.compare("Strict", Qt::CaseInsensitive) == 0) {
                c.setSameSitePolicy(QNetworkCookie::SameSite::Strict);
            } else if (ss.compare("Lax", Qt::CaseInsensitive) == 0) {
                c.setSameSitePolicy(QNetworkCookie::SameSite::Lax);
            } else if (ss.compare("None", Qt::CaseInsensitive) == 0 && secure) {
                c.setSameSitePolicy(QNetworkCookie::SameSite::None);
            }
        }

        QByteArray cleanHost = domainRaw;
        while (cleanHost.startsWith('.')) cleanHost = cleanHost.mid(1);
        if (cleanHost.isEmpty()) continue;

        if (includeSubdomains) {
            c.setDomain(QStringLiteral(".") + QString::fromUtf8(cleanHost));
        }

        QUrl origin;
        origin.setScheme(secure ? QStringLiteral("https") : QStringLiteral("http"));
        origin.setHost(QString::fromUtf8(cleanHost));
        origin.setPath(cookiePath);

        batch.append(qMakePair(c, origin));
    }
    if (!batch.isEmpty()) {
        QTimer::singleShot(1500, p->profile, [store, batch]() {
            for (const auto &pair : batch) {
                store->setCookie(pair.first, pair.second);
            }
        });
    }
    return batch.size();
}

void hq_download_accept(HqDownload *dl, const char *dir, const char *filename) {
    if (!dl || !dl->req) return;
    if (dir && dir[0] != '\0') {
        QDir().mkpath(QString::fromUtf8(dir));
        dl->req->setDownloadDirectory(QString::fromUtf8(dir));
    }
    if (filename && filename[0] != '\0') {
        dl->req->setDownloadFileName(QString::fromUtf8(filename));
    }
    dl->req->accept();
}

void hq_download_cancel(HqDownload *dl) {
    if (!dl || !dl->req) return;
    dl->req->cancel();
}

void hq_download_pause(HqDownload *dl) {
    if (!dl || !dl->req) return;
    dl->req->pause();
}

void hq_download_resume(HqDownload *dl) {
    if (!dl || !dl->req) return;
    dl->req->resume();
}

int hq_download_is_paused(HqDownload *dl) {
    return (dl && dl->req && dl->req->isPaused()) ? 1 : 0;
}

void hq_download_set_callbacks(HqDownload *dl, HqDlProgressCb on_prog, HqDlStateCb on_state, void *ud) {
    if (!dl || !dl->req) return;
    QWebEngineDownloadRequest *req = dl->req;
    if (on_prog) {
        QObject::connect(req, &QWebEngineDownloadRequest::receivedBytesChanged, req, [req, on_prog, ud]() {
            on_prog(req->receivedBytes(), req->totalBytes(), ud);
        });
    }
    if (on_state) {
        QObject::connect(req, &QWebEngineDownloadRequest::stateChanged, req, [req, on_state, ud](QWebEngineDownloadRequest::DownloadState st) {
            int code = 0;
            switch (st) {
                case QWebEngineDownloadRequest::DownloadCompleted: code = 1; break;
                case QWebEngineDownloadRequest::DownloadCancelled: code = 2; break;
                case QWebEngineDownloadRequest::DownloadInterrupted: code = 3; break;
                default: return;
            }
            QByteArray err = req->interruptReasonString().toUtf8();
            on_state(code, err.constData(), ud);
        });
        QObject::connect(req, &QWebEngineDownloadRequest::isPausedChanged, req, [req, on_state, ud]() {
            on_state(req->isPaused() ? 4 : 0, "", ud);
        });
    }
}

void hq_download_free_handle(HqDownload *dl) {
    delete dl;
}

HqWin *hq_win_create(
    const char *title,
    int w,
    int h,
    int frameless,
    int transparent,
    const char *desktop_id,
    const char *icon_path,
    int keep_above
) {
    auto *win = new HqWin();
    if (desktop_id && desktop_id[0] != '\0') {
        win->desktop_id = QString::fromUtf8(desktop_id);
    }
    ScopedDesktopId guard(win->desktop_id);
    win->w = new HqWindowWidget(frameless != 0, transparent != 0, keep_above != 0);
    win->w->desktop_id = win->desktop_id;
    if (title) win->w->setWindowTitle(QString::fromUtf8(title));
    win->w->resize(qMax(1, w), qMax(1, h));
    if (icon_path && icon_path[0] != '\0') {
        win->w->setWindowIcon(QIcon(QString::fromUtf8(icon_path)));
    }
    return win;
}

void hq_win_set_close_cb(HqWin *win, HqCloseCb cb, void *ud) {
    if (!win) return;
    win->w->close_cb = cb;
    win->w->close_ud = ud;
}

void hq_win_set_resize_cb(HqWin *win, HqResizeCb cb, void *ud) {
    if (!win) return;
    win->w->resize_cb = cb;
    win->w->resize_ud = ud;
}

void hq_win_set_state_cb(HqWin *win, HqStateCb cb, void *ud) {
    if (!win) return;
    win->w->state_cb = cb;
    win->w->state_ud = ud;
}

void hq_win_set_key_cb(HqWin *win, HqKeyCb cb, void *ud) {
    if (!win) return;
    win->w->key_cb = cb;
    win->w->key_ud = ud;
    if (g_app) {
        g_app->removeEventFilter(win->w);
        g_app->installEventFilter(win->w);
    }
}

void hq_win_show(HqWin *win) {
    if (!win || !win->w) return;
    ScopedDesktopId guard(win->desktop_id);
    win->w->show();
    apply_wayland_app_id(win->w);
}
void hq_win_hide(HqWin *win) { if (win && win->w) win->w->hide(); }
void hq_win_present(HqWin *win) {
    if (!win || !win->w) return;
    ScopedDesktopId guard(win->desktop_id);
    if (win->w->isMinimized()) win->w->showNormal();
    win->w->show();
    apply_wayland_app_id(win->w);
    win->w->raise();
    win->w->activateWindow();
}
void hq_win_close(HqWin *win) { if (win && win->w) win->w->close(); }
void hq_win_destroy(HqWin *win) {
    if (!win) return;
    if (win->w) {
        win->w->close_cb = nullptr;
        win->w->resize_cb = nullptr;
        win->w->state_cb = nullptr;
        win->w->key_cb = nullptr;
        if (g_app) g_app->removeEventFilter(win->w);
        win->w->hide();
        win->w->deleteLater();
        win->w = nullptr;
    }
    delete win;
}
void hq_win_maximize(HqWin *win) {
    if (!win || !win->w) return;
    ScopedDesktopId guard(win->desktop_id);
    win->w->showMaximized();
    apply_wayland_app_id(win->w);
}
void hq_win_unmaximize(HqWin *win) {
    if (!win || !win->w) return;
    ScopedDesktopId guard(win->desktop_id);
    win->w->showNormal();
    apply_wayland_app_id(win->w);
}
void hq_win_minimize(HqWin *win) { if (win && win->w) win->w->showMinimized(); }
void hq_win_fullscreen(HqWin *win) {
    if (!win || !win->w) return;
    ScopedDesktopId guard(win->desktop_id);
    win->w->showFullScreen();
    apply_wayland_app_id(win->w);
}
void hq_win_unfullscreen(HqWin *win) {
    if (!win || !win->w) return;
    ScopedDesktopId guard(win->desktop_id);
    win->w->showNormal();
    apply_wayland_app_id(win->w);
}
int hq_win_is_maximized(HqWin *win) { return (win && win->w && win->w->isMaximized()) ? 1 : 0; }
int hq_win_is_fullscreen(HqWin *win) { return (win && win->w && win->w->isFullScreen()) ? 1 : 0; }
int hq_win_is_visible(HqWin *win) { return (win && win->w && win->w->isVisible()) ? 1 : 0; }
void hq_win_size(HqWin *win, int *w, int *h) {
    if (!win || !win->w) return;
    if (w) *w = win->w->width();
    if (h) *h = win->w->height();
}
void hq_win_resize(HqWin *win, int w, int h) {
    if (win && win->w) win->w->resize(qMax(1, w), qMax(1, h));
}
void hq_win_move(HqWin *win, int x, int y) {
    if (win && win->w) win->w->move(x, y);
}
void hq_win_set_title(HqWin *win, const char *title) {
    if (win && win->w && title) win->w->setWindowTitle(QString::fromUtf8(title));
}
void hq_win_set_icon_png(HqWin *win, const uint8_t *png_bytes, size_t len) {
    if (!win || !win->w || !png_bytes || len == 0) return;
    QImage img;
    if (!img.loadFromData(png_bytes, static_cast<int>(len), "PNG") || img.isNull()) return;
    QIcon icon;
    QPixmap pm = QPixmap::fromImage(img);
    icon.addPixmap(pm);
    if (img.width() < 128 || img.height() < 128) {
        icon.addPixmap(pm.scaled(128, 128, Qt::KeepAspectRatio, Qt::SmoothTransformation));
    }
    win->w->setWindowIcon(icon);
    apply_wayland_app_id(win->w);
}
void hq_win_set_backdrop(HqWin *win, int enabled, double r, double g, double b) {
    if (!win || !win->w) return;
    win->w->backdrop_enabled = (enabled != 0);
    win->w->backdrop_color = QColor::fromRgbF(r, g, b, 1.0);
    win->w->update();
}
void hq_win_start_move(HqWin *win) {
    if (win && win->w && win->w->windowHandle()) {
        win->w->windowHandle()->startSystemMove();
    }
}
void hq_win_start_resize(HqWin *win, const char *edge) {
    if (!win || !win->w || !win->w->windowHandle() || !edge) return;
    Qt::Edges edges;
    QString e = QString::fromLatin1(edge);
    if (e.contains(QLatin1Char('n'))) edges |= Qt::TopEdge;
    if (e.contains(QLatin1Char('s'))) edges |= Qt::BottomEdge;
    if (e.contains(QLatin1Char('w'))) edges |= Qt::LeftEdge;
    if (e.contains(QLatin1Char('e'))) edges |= Qt::RightEdge;
    if (edges) win->w->windowHandle()->startSystemResize(edges);
}

void hq_win_add_resize_handles(HqWin *win) {
    if (!win || !win->w || !win->w->resize_handles.isEmpty()) return;
    const struct { Qt::Edges e; Qt::CursorShape c; } specs[8] = {
        { Qt::TopEdge, Qt::SizeVerCursor },
        { Qt::BottomEdge, Qt::SizeVerCursor },
        { Qt::LeftEdge, Qt::SizeHorCursor },
        { Qt::RightEdge, Qt::SizeHorCursor },
        { Qt::TopEdge | Qt::LeftEdge, Qt::SizeFDiagCursor },
        { Qt::TopEdge | Qt::RightEdge, Qt::SizeBDiagCursor },
        { Qt::BottomEdge | Qt::LeftEdge, Qt::SizeBDiagCursor },
        { Qt::BottomEdge | Qt::RightEdge, Qt::SizeFDiagCursor },
    };
    for (const auto &s : specs) {
        auto *hw = new HqResizeHandle(s.e, s.c, win->w);
        hw->show();
        win->w->resize_handles.append(hw);
    }
    win->w->update_resize_handles_geometry();
    if (g_app) {
        g_app->removeEventFilter(win->w);
        g_app->installEventFilter(win->w);
    }
}

void hq_win_raise_overlays(HqWin *win) {
    if (!win || !win->w) return;
    if (win->status_pill) win->status_pill->raise();
    if (win->find_bar) win->find_bar->raise();
    if (win->split_frame) win->split_frame->raise();
    if (win->split_chip) win->split_chip->raise();
    if (win->split_hint) win->split_hint->raise();
    if (win->w && win->w->toast_box) win->w->toast_box->raise();
    win->w->update_resize_handles_geometry();
}

void hq_win_set_base_webview(HqWin *win, HqWebView *wv) {
    if (!win || !win->w || !wv || !wv->impl.view) return;
    ScopedDesktopId guard(win->desktop_id);
    wv->impl.view->setParent(win->w);
    wv->impl.view->setGeometry(0, 0, win->w->width(), win->w->height());
    wv->impl.view->lower();
    wv->impl.view->show();
    wv->impl.owned_by_layout = true;
    win->w->base_wv = wv->impl.view;
    hq_win_raise_overlays(win);
}

HqHost *hq_host_create(HqWin *parent) {
    auto *h = new HqHost();
    h->wrap = new QWidget(parent ? parent->w : nullptr);
    h->wrap->setContentsMargins(0, 0, 0, 0);
    auto *lay = new QVBoxLayout(h->wrap);
    lay->setContentsMargins(0, 0, 0, 0);
    lay->setSpacing(0);
    h->stack = new QStackedWidget(h->wrap);
    lay->addWidget(h->stack);
    h->wrap->hide();
    if (parent) parent->host_widget = h->wrap;
    return h;
}

void hq_host_reparent(HqHost *h, HqWin *new_parent) {
    if (!h || !h->wrap || !new_parent || !new_parent->w) return;
    bool vis = h->wrap->isVisible();
    h->wrap->setParent(new_parent->w);
    new_parent->host_widget = h->wrap;
    if (vis) {
        h->wrap->show();
        h->wrap->raise();
    }
    hq_win_raise_overlays(new_parent);
}

void hq_host_set_rect(HqHost *h, int x, int y, int w, int ht) {
    if (!h || !h->wrap) return;
    h->wrap->setGeometry(x, y, qMax(1, w), qMax(1, ht));
}

void hq_host_set_visible(HqHost *h, int visible) {
    if (!h || !h->wrap) return;
    if (visible) {
        h->wrap->show();
        h->wrap->raise();
        if (auto *pw = qobject_cast<HqWindowWidget *>(h->wrap->parentWidget())) {
            pw->update_resize_handles_geometry();
        }
    } else {
        h->wrap->hide();
    }
}

int hq_host_is_visible(HqHost *h) {
    return (h && h->wrap && h->wrap->isVisible()) ? 1 : 0;
}

void hq_host_add_webview(HqHost *h, HqWebView *wv) {
    if (!h || !h->stack || !wv || !wv->impl.view) return;
    if (h->stack->indexOf(wv->impl.view) < 0) {
        h->stack->addWidget(wv->impl.view);
    }
    wv->impl.owned_by_layout = true;
}

void hq_host_remove_webview(HqHost *h, HqWebView *wv) {
    if (!h || !h->stack || !wv || !wv->impl.view) return;
    h->stack->removeWidget(wv->impl.view);
}

void hq_host_set_active_webview(HqHost *h, HqWebView *wv) {
    if (!h || !h->stack || !wv || !wv->impl.view) return;
    if (h->stack->indexOf(wv->impl.view) < 0) {
        h->stack->addWidget(wv->impl.view);
    }
    h->stack->setCurrentWidget(wv->impl.view);
    wv->impl.view->show();
}

void hq_wv_reparent_to_win(HqWebView *wv, HqWin *win) {
    if (!wv || !wv->impl.view || !win || !win->w) return;
    wv->impl.view->setParent(win->w);
    wv->impl.view->setGeometry(0, 0, win->w->width(), win->w->height());
    wv->impl.view->lower();
    wv->impl.view->show();
    win->w->base_wv = wv->impl.view;
    hq_win_raise_overlays(win);
}

void hq_wv_return_to_host(HqWebView *wv, HqHost *h) {
    if (!wv || !wv->impl.view || !h || !h->stack) return;
    if (auto *oldWin = qobject_cast<HqWindowWidget *>(wv->impl.view->parentWidget())) {
        if (oldWin->base_wv == wv->impl.view) {
            oldWin->base_wv = nullptr;
        }
    }
    if (h->stack->indexOf(wv->impl.view) < 0) {
        h->stack->addWidget(wv->impl.view);
    }
}

HqStatusPill *hq_status_create(HqWin *parent) {
    auto *p = new HqStatusPill();
    p->box = new QWidget(parent ? parent->w : nullptr);
    p->box->setObjectName(QStringLiteral("hqStatusPill"));
    auto *lay = new QHBoxLayout(p->box);
    lay->setContentsMargins(8, 3, 8, 3);
    p->label = new QLabel(p->box);
    p->label->setObjectName(QStringLiteral("hqStatusLabel"));
    lay->addWidget(p->label);
    p->box->setAttribute(Qt::WA_TransparentForMouseEvents, true);
    p->box->hide();
    if (parent) {
        if (!parent->status_pill) parent->status_pill = p->box;
        else parent->split_chip = p->box;
    }
    return p;
}

void hq_status_reparent(HqStatusPill *p, HqWin *new_parent) {
    if (!p || !p->box || !new_parent || !new_parent->w) return;
    p->box->setParent(new_parent->w);
    if (!new_parent->status_pill || new_parent->status_pill == p->box) {
        new_parent->status_pill = p->box;
    } else {
        new_parent->split_chip = p->box;
    }
    p->box->raise();
}

void hq_status_update(HqStatusPill *p, const char *text, int rtl, int left, int bottom, int visible, int dark) {
    if (!p || !p->box || !p->label) return;
    if (!visible || !text || text[0] == '\0') {
        p->box->hide();
        return;
    }
    p->label->setText(QString::fromUtf8(text));
    p->label->setLayoutDirection(rtl ? Qt::RightToLeft : Qt::LeftToRight);
    p->box->setStyleSheet(dark
        ? QStringLiteral("QWidget#hqStatusPill{background:rgba(36,36,40,235);border:1px solid rgba(255,255,255,35);border-radius:6px;} QLabel#hqStatusLabel{color:#e8e8ec;font-size:11px;border:none;background:transparent;}")
        : QStringLiteral("QWidget#hqStatusPill{background:rgba(255,255,255,240);border:1px solid rgba(0,0,0,30);border-radius:6px;} QLabel#hqStatusLabel{color:#1f2328;font-size:11px;border:none;background:transparent;}"));
    p->box->adjustSize();
    int pw = p->box->parentWidget() ? p->box->parentWidget()->width() : 800;
    int ph = p->box->parentWidget() ? p->box->parentWidget()->height() : 600;
    int bw = qMin(p->box->width(), qMax(80, pw - left - 16));
    int bh = p->box->height();
    p->box->setGeometry(left, ph - bottom - bh, bw, bh);
    p->box->show();
    p->box->raise();
}

void hq_status_update_right(HqStatusPill *p, const char *text, int rtl, int right_px, int bottom_px, int maxw, int visible, int dark) {
    if (!p || !p->box || !p->label) return;
    if (!visible || !text || text[0] == '\0') {
        p->box->hide();
        return;
    }
    const int cap = qMax(1, maxw);
    p->label->setMaximumWidth(qMax(1, cap - 16));
    const QString full = QString::fromUtf8(text);
    p->label->setText(QFontMetrics(p->label->font()).elidedText(full, Qt::ElideRight, qMax(1, cap - 16)));
    p->label->setLayoutDirection(rtl ? Qt::RightToLeft : Qt::LeftToRight);
    p->box->setStyleSheet(dark
        ? QStringLiteral("QWidget#hqStatusPill{background:rgba(36,36,40,235);border:1px solid rgba(255,255,255,35);border-radius:6px;} QLabel#hqStatusLabel{color:#e8e8ec;font-size:11px;border:none;background:transparent;}")
        : QStringLiteral("QWidget#hqStatusPill{background:rgba(255,255,255,240);border:1px solid rgba(0,0,0,30);border-radius:6px;} QLabel#hqStatusLabel{color:#1f2328;font-size:11px;border:none;background:transparent;}"));
    p->box->adjustSize();
    const int pw = p->box->parentWidget() ? p->box->parentWidget()->width() : 800;
    const int ph = p->box->parentWidget() ? p->box->parentWidget()->height() : 600;
    const int bw = qMin(p->box->width(), cap);
    const int bh = p->box->height();
    const int rp = qMax(0, right_px);
    const int x = qBound(0, pw - rp - bw, qMax(0, pw - bw));
    const int y = qMax(0, ph - bottom_px - bh);
    p->box->setGeometry(x, y, bw, bh);
    p->box->show();
    p->box->raise();
}

void hq_status_set_click_cb(HqStatusPill *p, HqVoidCb cb, void *ud) {
    if (!p || !p->box) return;
    p->click_cb = cb;
    p->click_ud = ud;
    if (!cb) return;
    p->box->setAttribute(Qt::WA_TransparentForMouseEvents, false);
    p->box->setCursor(Qt::PointingHandCursor);
    if (p->label) p->label->setAttribute(Qt::WA_TransparentForMouseEvents, true);
    if (!p->click_filter) {
        auto *f = new HqPillClickFilter(p);
        f->setParent(p->box);
        p->click_filter = f;
        p->box->installEventFilter(f);
    }
}

HqSplitFrame *hq_split_frame_create(HqWin *parent) {
    auto *f = new HqSplitFrame();
    f->w = new HqSplitFrameWidget(parent ? parent->w : nullptr);
    f->w->hide();
    if (parent) parent->split_frame = f->w;
    return f;
}

void hq_split_frame_reparent(HqSplitFrame *f, HqWin *new_parent) {
    if (!f || !f->w || !new_parent || !new_parent->w) return;
    bool vis = f->w->isVisible();
    f->w->setParent(new_parent->w);
    new_parent->split_frame = f->w;
    if (vis) {
        f->w->show();
        f->w->raise();
    }
}

void hq_split_frame_set_rect(HqSplitFrame *f, int x, int y, int w, int h) {
    if (!f || !f->w) return;
    f->w->setGeometry(x, y, qMax(1, w), qMax(1, h));
}

void hq_split_frame_set_color(HqSplitFrame *f, int r, int g, int b) {
    if (!f || !f->w) return;
    if (auto *w = static_cast<HqSplitFrameWidget *>(f->w)) {
        w->set_frame_color(r, g, b);
    }
}

void hq_split_frame_set_visible(HqSplitFrame *f, int visible) {
    if (!f || !f->w) return;
    if (visible) {
        f->w->show();
        f->w->raise();
    } else {
        f->w->hide();
    }
}

HqSplitHint *hq_split_hint_create(HqWin *parent) {
    auto *h = new HqSplitHint();
    h->w = new HqSplitHintWidget(parent ? parent->w : nullptr);
    h->w->hide();
    if (parent) parent->split_hint = h->w;
    return h;
}

void hq_split_hint_reparent(HqSplitHint *h, HqWin *new_parent) {
    if (!h || !h->w || !new_parent || !new_parent->w) return;
    bool vis = h->w->isVisible();
    h->w->setParent(new_parent->w);
    new_parent->split_hint = h->w;
    if (vis) {
        h->w->show();
        h->w->raise();
    }
}

void hq_split_hint_show(HqSplitHint *h, int x, int y, int w, int ht, const char *label, int dark) {
    if (!h || !h->w) return;
    if (w <= 0 || ht <= 0) {
        h->w->hide();
        return;
    }
    h->w->setGeometry(x, y, w, ht);
    if (auto *wgt = static_cast<HqSplitHintWidget *>(h->w)) {
        wgt->set_hint(QString::fromUtf8(label ? label : ""), dark != 0);
    }
    h->w->show();
    h->w->raise();
}

void hq_split_hint_hide(HqSplitHint *h) {
    if (h && h->w) h->w->hide();
}

HqFindBar *hq_findbar_create(
    HqWin *parent,
    HqFindChangedCb on_changed,
    HqFindStepCb on_step,
    HqVoidCb on_close,
    void *ud
) {
    auto *b = new HqFindBar();
    b->box = new QWidget(parent ? parent->w : nullptr);
    b->box->setObjectName(QStringLiteral("hqFindBar"));
    auto *lay = new QHBoxLayout(b->box);
    lay->setContentsMargins(6, 4, 6, 4);
    lay->setSpacing(4);
    b->entry = new QLineEdit(b->box);
    b->entry->setFixedWidth(185);
    b->case_btn = new QPushButton(QStringLiteral("Aa"), b->box);
    b->case_btn->setCheckable(true);
    b->case_btn->setFixedSize(26, 22);
    b->case_btn->setFocusPolicy(Qt::NoFocus);
    b->case_btn->setToolTip(QStringLiteral("Match case"));
    b->count = new QLabel(b->box);
    b->count->setObjectName(QStringLiteral("hqFindCount"));
    b->prev = new QPushButton(QStringLiteral("▲"), b->box);
    b->next = new QPushButton(QStringLiteral("▼"), b->box);
    b->close_btn = new QPushButton(QStringLiteral("×"), b->box);
    for (auto *btn : { b->prev, b->next, b->close_btn }) {
        btn->setFixedSize(22, 22);
        btn->setFocusPolicy(Qt::NoFocus);
    }
    lay->addWidget(b->entry);
    lay->addWidget(b->case_btn);
    lay->addWidget(b->count);
    lay->addWidget(b->prev);
    lay->addWidget(b->next);
    lay->addWidget(b->close_btn);
    b->box->adjustSize();
    b->box->hide();
    if (parent) parent->find_bar = b->box;

    if (on_changed) {
        QObject::connect(b->entry, &QLineEdit::textChanged, b->entry, [on_changed, ud](const QString &t) {
            QByteArray u = t.toUtf8();
            on_changed(u.constData(), ud);
        });
        QObject::connect(b->case_btn, &QPushButton::toggled, b->entry, [b, on_changed, ud](bool) {
            QByteArray u = b->entry->text().toUtf8();
            on_changed(u.constData(), ud);
        });
    }
    if (on_step) {
        QObject::connect(b->entry, &QLineEdit::returnPressed, b->entry, [on_step, ud]() {
            bool shift = (QGuiApplication::keyboardModifiers() & Qt::ShiftModifier) != 0;
            on_step(shift ? 0 : 1, ud);
        });
        QObject::connect(b->prev, &QPushButton::clicked, b->prev, [on_step, ud]() { on_step(0, ud); });
        QObject::connect(b->next, &QPushButton::clicked, b->next, [on_step, ud]() { on_step(1, ud); });
    }
    if (on_close) {
        QObject::connect(b->close_btn, &QPushButton::clicked, b->close_btn, [on_close, ud]() { on_close(ud); });
    }
    hq_findbar_set_dark(b, 0);
    return b;
}

void hq_findbar_reparent(HqFindBar *b, HqWin *new_parent) {
    if (!b || !b->box || !new_parent || !new_parent->w) return;
    b->box->setParent(new_parent->w);
    new_parent->find_bar = b->box;
    b->box->raise();
}

void hq_findbar_set_pos(HqFindBar *b, int top, int right) {
    if (!b || !b->box) return;
    b->box->adjustSize();
    int pw = b->box->parentWidget() ? b->box->parentWidget()->width() : 800;
    int x = qMax(8, pw - right - b->box->width());
    b->box->move(x, top);
}

void hq_findbar_show(HqFindBar *b, const char *placeholder) {
    if (!b || !b->box || !b->entry) return;
    if (placeholder) b->entry->setPlaceholderText(QString::fromUtf8(placeholder));
    b->box->show();
    b->box->raise();
    b->entry->setFocus();
    b->entry->selectAll();
}

void hq_findbar_hide(HqFindBar *b) {
    if (!b || !b->box) return;
    b->box->hide();
}

void hq_findbar_set_count(HqFindBar *b, const char *text) {
    if (!b || !b->count) return;
    b->count->setText(QString::fromUtf8(text ? text : ""));
    if (b->box) b->box->adjustSize();
}

void hq_findbar_set_dark(HqFindBar *b, int dark) {
    if (!b || !b->box) return;
    b->box->setStyleSheet(dark
        ? QStringLiteral("QWidget#hqFindBar{background:#26262a;border:1px solid #444;border-radius:8px;color:#eee;} QLineEdit{background:#1b1b1e;border:1px solid #3c3c42;border-radius:5px;padding:2px 6px;color:#eee;} QPushButton{background:transparent;border:none;border-radius:4px;color:#ddd;} QPushButton:hover{background:#383840;} QLabel#hqFindCount{border:none;background:transparent;font-size:11px;color:#aaa;}")
        : QStringLiteral("QWidget#hqFindBar{background:#ffffff;border:1px solid #d0d7de;border-radius:8px;color:#1f2328;} QLineEdit{background:#f6f8fa;border:1px solid #d0d7de;border-radius:5px;padding:2px 6px;color:#1f2328;} QPushButton{background:transparent;border:none;border-radius:4px;color:#333;} QPushButton:hover{background:#eef1f4;} QLabel#hqFindCount{border:none;background:transparent;font-size:11px;color:#57606a;}"));
}

void hq_findbar_text(HqFindBar *b, char *buf, size_t cap) {
    if (!b || !b->entry) return;
    copy_str_to_buf(b->entry->text(), buf, cap);
}

int hq_findbar_case_sensitive(HqFindBar *b) {
    return (b && b->case_btn && b->case_btn->isChecked()) ? 1 : 0;
}

HqWebView *hq_wv_create(HqProfile *profile, int transparent, int is_web_tab, HqIpcCb on_ipc, void *ipc_ud) {
    QWebEngineProfile *prof = (profile && profile->profile) ? profile->profile : QWebEngineProfile::defaultProfile();
    auto *wv = new HqWebView();
    wv->impl.is_web_tab = (is_web_tab != 0);
    wv->impl.view = new HqQWebEngineView(prof, nullptr);
    wv->impl.view->owner = &wv->impl;
    wv->impl.page = new HqWebPage(prof, wv->impl.view);
    wv->impl.page->owner = &wv->impl;
    wv->impl.view->setPage(wv->impl.page);

    if (transparent) {
        wv->impl.view->setAttribute(Qt::WA_TranslucentBackground, true);
        wv->impl.view->setAutoFillBackground(false);
        wv->impl.page->setBackgroundColor(Qt::transparent);
    }

    auto *settings = wv->impl.page->settings();
    settings->setAttribute(QWebEngineSettings::JavascriptEnabled, true);
    settings->setAttribute(QWebEngineSettings::JavascriptCanOpenWindows, false);
    settings->setAttribute(QWebEngineSettings::JavascriptCanAccessClipboard, !is_web_tab);
    settings->setAttribute(QWebEngineSettings::JavascriptCanPaste, !is_web_tab);
    settings->setAttribute(QWebEngineSettings::LocalStorageEnabled, true);
    settings->setAttribute(QWebEngineSettings::WebGLEnabled, true);
    settings->setAttribute(QWebEngineSettings::Accelerated2dCanvasEnabled, true);
    settings->setAttribute(QWebEngineSettings::FullScreenSupportEnabled, true);
    settings->setAttribute(QWebEngineSettings::ScrollAnimatorEnabled, true);
    settings->setAttribute(QWebEngineSettings::PluginsEnabled, true);
    settings->setAttribute(QWebEngineSettings::PdfViewerEnabled, true);
    settings->setAttribute(QWebEngineSettings::LocalContentCanAccessRemoteUrls, !is_web_tab);
    settings->setAttribute(QWebEngineSettings::PlaybackRequiresUserGesture, is_web_tab != 0);
    settings->setAttribute(QWebEngineSettings::ScreenCaptureEnabled, true);

    // Attach QWebChannel + window.ipc.postMessage shim.
    // On untrusted web tabs, bind QWebChannel and window.ipc strictly to ApplicationWorld
    // so website JS in MainWorld can never invoke privileged host IPC directly.
    if (on_ipc) {
        const quint32 ipcWorld = is_web_tab ? QWebEngineScript::ApplicationWorld : QWebEngineScript::MainWorld;
        wv->impl.channel = new QWebChannel(wv->impl.page);
        wv->impl.bridge = new HqIpcBridge(wv->impl.channel);
        wv->impl.bridge->cb = on_ipc;
        wv->impl.bridge->ud = ipc_ud;
        wv->impl.channel->registerObject(QStringLiteral("hlBridge"), wv->impl.bridge);
        wv->impl.page->setWebChannel(wv->impl.channel, ipcWorld);

        QWebEngineScript shim;
        shim.setName(QStringLiteral("hl-ipc-shim"));
        shim.setSourceCode(make_ipc_shim_script());
        shim.setInjectionPoint(QWebEngineScript::DocumentCreation);
        shim.setWorldId(ipcWorld);
        shim.setRunsOnSubFrames(false);
        wv->impl.page->scripts().insert(shim);
    }

    // Inject cosmetic adblock CSS on web tabs
    if (is_web_tab) {
        QString cssJs = make_cosmetic_adblock_script();
        if (!cssJs.isEmpty()) {
            QWebEngineScript s;
            s.setName(QStringLiteral("hl-adblock-css"));
            s.setSourceCode(cssJs);
            s.setInjectionPoint(QWebEngineScript::DocumentReady);
            s.setWorldId(QWebEngineScript::MainWorld);
            s.setRunsOnSubFrames(true);
            wv->impl.page->scripts().insert(s);
        }
    }

    // On Wayland, QtWebEngine's built-in WebRTC desktop capturer may be unavailable
    // (no PipeWire support in the distro build). Use the ScreenCast portal via
    // QtMultimedia in that case: MainWorld wraps getDisplayMedia without window.ipc,
    // ApplicationWorld relays requests/frames between CustomEvents and window.ipc.
    if (is_web_tab && on_ipc
        && QGuiApplication::platformName().contains(QStringLiteral("wayland"), Qt::CaseInsensitive)) {
        QWebEngineScript sMain;
        sMain.setName(QStringLiteral("hl-screen-share-fallback"));
        sMain.setSourceCode(make_screen_share_main_script());
        sMain.setInjectionPoint(QWebEngineScript::DocumentCreation);
        sMain.setWorldId(QWebEngineScript::MainWorld);
        sMain.setRunsOnSubFrames(false);
        wv->impl.page->scripts().insert(sMain);

        QWebEngineScript sRelay;
        sRelay.setName(QStringLiteral("hl-screen-share-relay"));
        sRelay.setSourceCode(make_screen_share_relay_script());
        sRelay.setInjectionPoint(QWebEngineScript::DocumentCreation);
        sRelay.setWorldId(QWebEngineScript::ApplicationWorld);
        sRelay.setRunsOnSubFrames(false);
        wv->impl.page->scripts().insert(sRelay);
    }

    return wv;
}

static bool is_chrome_error_url(const QUrl &u) {
    return u.scheme().compare(QLatin1String("chrome-error"), Qt::CaseInsensitive) == 0;
}

static void emit_pending_http_error(HqWebViewImpl *impl, bool emit_load_phase) {
    if (!impl || impl->http_err_gen == 0) return;
    impl->pending_http_err = false;
    impl->http_err_gen = 0;
    impl->load_gen++;
    impl->last_load_failed = true;
    QByteArray u = impl->pending_http_url.toString().toUtf8();
    QByteArray msg = impl->pending_http_msg.toUtf8();
    int code = impl->pending_http_code;
    if (impl->cbs.on_load_error) {
        impl->cbs.on_load_error(
            u.constData(),
            static_cast<int>(QWebEngineLoadingInfo::HttpStatusCodeDomain),
            code,
            msg.constData(),
            impl->cb_ud
        );
    }
    if (emit_load_phase && impl->cbs.on_load) {
        impl->cbs.on_load(3, u.constData(), impl->cb_ud);
    }
}

void hq_wv_set_callbacks(HqWebView *wv, const HqWebCallbacks *cbs, void *ud) {
    if (!wv || !cbs || !wv->impl.page || !wv->impl.view) return;
    wv->impl.cbs = *cbs;
    wv->impl.cb_ud = ud;
    HqWebViewImpl *impl = &wv->impl;
    QWebEnginePage *page = impl->page;
    QWebEngineView *view = impl->view;
    if (cbs->on_pointer_down && !impl->pointer_filter) {
        auto *filter = new HqPointerDownFilter(impl);
        filter->setParent(view);
        impl->pointer_filter = filter;
        view->installEventFilter(filter);
        if (QWidget *fp = view->focusProxy()) fp->installEventFilter(filter);
    }

    if (cbs->on_window_close_requested) {
        QObject::connect(page, &QWebEnginePage::windowCloseRequested, view, [impl]() {
            if (impl->cbs.on_window_close_requested) {
                impl->cbs.on_window_close_requested(impl->cb_ud);
            }
        });
    }

    if (impl->is_web_tab) {
        QObject::connect(page, &QWebEnginePage::authenticationRequired, view,
            [view](const QUrl &requestUrl, QAuthenticator *auth) {
                const QString host = requestUrl.host();
                const QString realm = auth ? auth->realm() : QString();
                const QString heading = realm.isEmpty()
                    ? QStringLiteral("Sign in to %1").arg(host)
                    : QStringLiteral("Sign in to %1 (%2)").arg(host, realm);
                prompt_http_auth(view->window(), QStringLiteral("Authentication Required"), heading, auth);
            });
        QObject::connect(page, &QWebEnginePage::proxyAuthenticationRequired, view,
            [view](const QUrl &, QAuthenticator *auth, const QString &proxyHost) {
                const QString heading = QStringLiteral("Proxy %1 requires a username and password.").arg(proxyHost);
                prompt_http_auth(view->window(), QStringLiteral("Proxy Authentication"), heading, auth);
            });
        QObject::connect(page, &QWebEnginePage::webAuthUxRequested, view,
            [view](QWebEngineWebAuthUxRequest *req) {
                show_webauth_dialog(view->window(), req);
            });
        QObject::connect(page, &QWebEnginePage::registerProtocolHandlerRequested, view,
            [impl, view](QWebEngineRegisterProtocolHandlerRequest req) {
                if (!impl->cbs.on_protocol_handler) { req.reject(); return; }
                auto *r = new HqProtoReq(req, view->page());
                const QByteArray host = req.origin().host().toLower().toUtf8();
                const QByteArray scheme = req.scheme().toLower().toUtf8();
                impl->cbs.on_protocol_handler(host.constData(), scheme.constData(), r, impl->cb_ud);
            });
    }

    if (cbs->on_load || cbs->on_load_error) {
        QObject::connect(page, &QWebEnginePage::loadingChanged, view, [impl, page, view](const QWebEngineLoadingInfo &info) {
            if (info.isErrorPage()) {
                if (impl->http_err_gen != 0 && impl->http_err_gen == impl->load_gen) {
                    emit_pending_http_error(impl, true);
                }
                return;
            }
            const auto st = info.status();
            if (st == QWebEngineLoadingInfo::LoadStartedStatus || st == QWebEngineLoadingInfo::LoadSucceededStatus) {
                impl->load_gen++;
                impl->pending_http_err = false;
                impl->http_err_gen = 0;
                impl->last_load_failed = false;
                return;
            }
            if (st == QWebEngineLoadingInfo::LoadFailedStatus) {
                if (info.isDownload() || info.errorCode() == -3) return;
                if (info.errorDomain() == QWebEngineLoadingInfo::HttpStatusCodeDomain) {
                    const uint64_t gen = ++impl->load_gen;
                    impl->pending_http_err = true;
                    impl->http_err_gen = gen;
                    impl->pending_http_url = info.url();
                    impl->pending_http_code = info.errorCode();
                    impl->pending_http_msg = info.errorString();
                    auto alive = impl->alive;
                    QPointer<QWebEngineView> vptr(view);
                    QPointer<QWebEnginePage> pptr(page);
                    QTimer::singleShot(0, view, [impl, alive, vptr, pptr, gen]() {
                        if (!*alive || !vptr || !pptr) return;
                        if (!impl->pending_http_err || impl->load_gen != gen) return;
                        QUrl cur = vptr->url();
                        if (is_chrome_error_url(cur)) {
                            emit_pending_http_error(impl, true);
                            return;
                        }
                        // If the URL did not even commit to the target origin/path, treat as failed load.
                        const QUrl &target = impl->pending_http_url;
                        bool same_target = cur.scheme().compare(target.scheme(), Qt::CaseInsensitive) == 0
                            && cur.host().compare(target.host(), Qt::CaseInsensitive) == 0
                            && cur.port() == target.port()
                            && cur.path() == target.path();
                        if (!same_target) {
                            emit_pending_http_error(impl, true);
                            return;
                        }
                        static const QString kHasRealPageJs = QStringLiteral(
                            "(() => {"
                            "  try {"
                            "    if ((location.protocol || '').toLowerCase() === 'chrome-error:') return false;"
                            "    const b = document.body;"
                            "    if (b && b.classList && b.classList.contains('neterror')) return false;"
                            "    if (document.getElementById('main-frame-error')) return false;"
                            "    const hasBody = !!(b && (b.children.length > 0 || (b.innerText || '').trim().length > 0));"
                            "    const hasHead = !!(document.head && document.head.children.length > 0);"
                            "    return hasBody || hasHead;"
                            "  } catch (_) { return false; }"
                            "})()"
                        );
                        pptr->runJavaScript(
                            kHasRealPageJs,
                            QWebEngineScript::ApplicationWorld,
                            [impl, alive, vptr, gen](const QVariant &res) {
                                if (!*alive || !vptr) return;
                                if (!impl->pending_http_err || impl->load_gen != gen) return;
                                if (res.toBool()) {
                                    // Real server HTML/text/JSON rendered (e.g. Cloudflare 403 challenge or custom 404).
                                    // Keep http_err_gen == load_gen until next navigation so a late isErrorPage() still promotes.
                                    impl->pending_http_err = false;
                                    impl->last_load_failed = false;
                                    QByteArray u = vptr->url().toString().toUtf8();
                                    if (impl->cbs.on_load) impl->cbs.on_load(2, u.constData(), impl->cb_ud);
                                } else {
                                    emit_pending_http_error(impl, true);
                                }
                            }
                        );
                    });
                    return;
                }
                impl->load_gen++;
                impl->pending_http_err = false;
                impl->http_err_gen = 0;
                impl->last_load_failed = true;
                if (impl->cbs.on_load_error) {
                    QByteArray u = info.url().toString().toUtf8();
                    QByteArray msg = info.errorString().toUtf8();
                    impl->cbs.on_load_error(
                        u.constData(),
                        static_cast<int>(info.errorDomain()),
                        info.errorCode(),
                        msg.constData(),
                        impl->cb_ud
                    );
                }
            }
        });
        QObject::connect(page, &QWebEnginePage::renderProcessTerminated, view, [impl, view](QWebEnginePage::RenderProcessTerminationStatus st, int exit_code) {
            if (st == QWebEnginePage::NormalTerminationStatus) return;
            impl->load_gen++;
            impl->pending_http_err = false;
            impl->http_err_gen = 0;
            impl->last_load_failed = true;
            if (impl->cbs.on_load_error) {
                QByteArray u = view->url().toString().toUtf8();
                const char *msg = (st == QWebEnginePage::KilledTerminationStatus)
                    ? "RENDER_PROCESS_KILLED"
                    : "RENDER_PROCESS_CRASHED";
                impl->cbs.on_load_error(u.constData(), 99, exit_code, msg, impl->cb_ud);
            }
        });
    }
    if (cbs->on_load) {
        QObject::connect(view, &QWebEngineView::loadStarted, view, [impl, view]() {
            impl->js_dialog_count = 0;
            impl->js_dialogs_suppressed = false;
            impl->last_dialog_origin.clear();
            if (is_chrome_error_url(view->url())) return;
            QByteArray u = view->url().toString().toUtf8();
            if (impl->cbs.on_load) impl->cbs.on_load(0, u.constData(), impl->cb_ud);
        });
        QObject::connect(view, &QWebEngineView::urlChanged, view, [impl](const QUrl &url) {
            if (is_chrome_error_url(url)) return;
            QByteArray u = url.toString().toUtf8();
            if (impl->cbs.on_load) impl->cbs.on_load(1, u.constData(), impl->cb_ud);
        });
        QObject::connect(view, &QWebEngineView::loadFinished, view, [impl, view](bool ok) {
            if (impl->pending_http_err) return;
            QUrl cur = view->url();
            QByteArray u = cur.toString().toUtf8();
            int phase = (is_chrome_error_url(cur) || !ok || impl->last_load_failed) ? 3 : 2;
            if (impl->cbs.on_load) impl->cbs.on_load(phase, u.constData(), impl->cb_ud);
        });
    }
    if (cbs->on_title) {
        QObject::connect(view, &QWebEngineView::titleChanged, view, [impl](const QString &t) {
            if (impl->last_load_failed || t.startsWith(QLatin1String("chrome-error://"), Qt::CaseInsensitive)) return;
            QByteArray u = t.toUtf8();
            if (impl->cbs.on_title) impl->cbs.on_title(u.constData(), impl->cb_ud);
        });
    }
    if (cbs->on_icon) {
        QObject::connect(view, &QWebEngineView::iconChanged, view, [impl](const QIcon &icon) {
            if (icon.isNull() || !impl->cbs.on_icon) return;
            QPixmap pm = icon.pixmap(32, 32);
            if (pm.isNull()) return;
            QByteArray png = image_to_png_bytes(pm.toImage());
            if (!png.isEmpty()) {
                impl->cbs.on_icon(reinterpret_cast<const uint8_t *>(png.constData()), static_cast<size_t>(png.size()), impl->cb_ud);
            }
        });
    }
    if (cbs->on_hover) {
        QObject::connect(page, &QWebEnginePage::linkHovered, view, [impl](const QString &url) {
            QByteArray u = url.toUtf8();
            if (impl->cbs.on_hover) impl->cbs.on_hover(u.constData(), impl->cb_ud);
        });
    }
    if (cbs->on_audio) {
        QObject::connect(page, &QWebEnginePage::recentlyAudibleChanged, view, [impl](bool aud) {
            if (impl->cbs.on_audio) impl->cbs.on_audio(aud ? 1 : 0, impl->cb_ud);
        });
    }
    if (cbs->on_muted) {
        QObject::connect(page, &QWebEnginePage::audioMutedChanged, view, [impl](bool muted) {
            if (impl->cbs.on_muted) impl->cbs.on_muted(muted ? 1 : 0, impl->cb_ud);
        });
    }
    if (cbs->on_fullscreen) {
        QObject::connect(page, &QWebEnginePage::fullScreenRequested, view, [impl](QWebEngineFullScreenRequest req) {
            req.accept();
            if (impl->cbs.on_fullscreen) impl->cbs.on_fullscreen(req.toggleOn() ? 1 : 0, impl->cb_ud);
        });
    }
    if (cbs->on_find_result) {
        QObject::connect(page, &QWebEnginePage::findTextFinished, view, [impl](const QWebEngineFindTextResult &res) {
            if (impl->cbs.on_find_result) {
                impl->cbs.on_find_result(
                    static_cast<uint32_t>(res.activeMatch()),
                    static_cast<uint32_t>(res.numberOfMatches()),
                    impl->cb_ud
                );
            }
        });
    }
    if (cbs->on_permission) {
        QObject::connect(page, &QWebEnginePage::permissionRequested, view, [impl](QWebEnginePermission perm) {
            QString kind = perm_type_key(perm.permissionType());
            if (kind.isEmpty()) {
                perm.deny();
                return;
            }
            auto *req = new HqPermReq(perm);
            QByteArray host = perm.origin().host().toLower().toUtf8();
            QByteArray k = kind.toUtf8();
            impl->cbs.on_permission(host.constData(), k.constData(), req, impl->cb_ud);
        });
    }
    if (cbs->on_desktop_media && !impl->desk_media_connected) {
        impl->desk_media_connected = true;
        QObject::connect(page, &QWebEnginePage::desktopMediaRequested, view, [impl, view](const QWebEngineDesktopMediaRequest &req) {
            if (!impl->cbs.on_desktop_media) {
                req.cancel();
                return;
            }
            auto *d = new HqDeskReq();
            d->request = req;
            d->parent = view->window();
            QByteArray host = view->page()->url().host().toLower().toUtf8();
            impl->cbs.on_desktop_media(host.constData(), d, impl->cb_ud);
        });
    }
    if (cbs->on_cert_error) {
        QObject::connect(page, &QWebEnginePage::certificateError, view, [impl](const QWebEngineCertificateError &ce) {
            QWebEngineCertificateError err = ce;
            const QList<QSslCertificate> chain = err.certificateChain();
            {
                std::lock_guard<std::mutex> lk(g_custom_ca_mutex);
                if (!g_custom_cas.isEmpty() && !chain.isEmpty()) {
                    const auto errs = QSslCertificate::verify(chain, err.url().host());
                    if (errs.isEmpty()) {
                        err.acceptCertificate();
                        return;
                    }
                }
            }
            QByteArray url = err.url().toString().toUtf8();
            QByteArray desc = err.description().toUtf8();
            QByteArray chainJson = QJsonDocument(cert_chain_to_json(chain)).toJson(QJsonDocument::Compact);
            int accept = impl->cbs.on_cert_error(
                url.constData(),
                static_cast<int>(err.type()),
                desc.constData(),
                err.isOverridable() ? 1 : 0,
                err.isMainFrame() ? 1 : 0,
                chainJson.constData(),
                impl->cb_ud
            );
            if (accept) {
                err.acceptCertificate();
            } else {
                err.rejectCertificate();
            }
        });
    }
}

static void hq_screen_share_stop_impl(HqWebViewImpl *impl) {
    if (!impl) return;
    impl->screen_ready = false;
    impl->screen_last_ms = 0;
    if (impl->screen_sink) {
        QObject::disconnect(impl->screen_sink, nullptr, nullptr, nullptr);
    }
    if (impl->screen_capture) {
        impl->screen_capture->stop();
    }
    QMediaCaptureSession *sess = impl->screen_session;
    impl->screen_session = nullptr;
    impl->screen_capture = nullptr;
    impl->screen_sink = nullptr;
    if (sess) sess->deleteLater();
}

void hq_wv_screen_share_start(HqWebView *wv) {
    if (!wv || !wv->impl.page || !wv->impl.view) return;
    HqWebViewImpl *impl = &wv->impl;
    QWebEnginePage *page = impl->page;
    hq_screen_share_stop_impl(impl);

    auto *sess = new QMediaCaptureSession(page);
    auto *cap = new QScreenCapture(sess);
    auto *sink = new QVideoSink(sess);
    sess->setScreenCapture(cap);
    sess->setVideoSink(sink);
    impl->screen_session = sess;
    impl->screen_capture = cap;
    impl->screen_sink = sink;
    impl->screen_ready = false;
    impl->screen_last_ms = 0;

    QObject::connect(sink, &QVideoSink::videoFrameChanged, page, [impl, page](const QVideoFrame &frame) {
        if (!frame.isValid()) return;
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        if (!impl->screen_ready) {
            impl->screen_ready = true;
            impl->screen_last_ms = now;
            const QSize sz = frame.size();
            QJsonObject meta;
            meta.insert(QStringLiteral("width"), sz.width() > 0 ? sz.width() : 1280);
            meta.insert(QStringLiteral("height"), sz.height() > 0 ? sz.height() : 720);
            meta.insert(QStringLiteral("label"), QStringLiteral("screen"));
            const QByteArray obj = QJsonDocument(meta).toJson(QJsonDocument::Compact);
            page->runJavaScript(QStringLiteral("window.__hlScreenShareReady && window.__hlScreenShareReady(%1);")
                                    .arg(QString::fromUtf8(obj)),
                                QWebEngineScript::ApplicationWorld);
        } else {
            if (now - impl->screen_last_ms < 100) return;
            impl->screen_last_ms = now;
        }
        QImage img = frame.toImage();
        if (img.isNull()) return;
        if (img.width() > 1280)
            img = img.scaledToWidth(1280, Qt::SmoothTransformation);
        QByteArray jpg;
        QBuffer buf(&jpg);
        if (!buf.open(QIODevice::WriteOnly)) return;
        if (!img.save(&buf, "JPG", 70)) return;
        buf.close();
        const QByteArray b64 = jpg.toBase64();
        page->runJavaScript(QStringLiteral("window.__hlScreenShareFrame && window.__hlScreenShareFrame('data:image/jpeg;base64,")
                                + QString::fromLatin1(b64) + QStringLiteral("');"),
                            QWebEngineScript::ApplicationWorld);
    });
    QObject::connect(cap, &QScreenCapture::errorOccurred, page, [page](QScreenCapture::Error, const QString &msg) {
        const QString text = msg.isEmpty() ? QStringLiteral("capture failed") : msg;
        page->runJavaScript(QStringLiteral("window.__hlScreenShareFail && window.__hlScreenShareFail(%1);")
                                .arg(js_string_literal(text)),
                            QWebEngineScript::ApplicationWorld);
    });
    cap->start();
}

void hq_wv_screen_share_stop(HqWebView *wv) {
    if (!wv) return;
    hq_screen_share_stop_impl(&wv->impl);
}

void hq_wv_destroy(HqWebView *wv) {
    if (!wv) return;
    if (wv->impl.alive) *wv->impl.alive = false;
    auto on_d = wv->impl.cbs.on_destroy;
    auto ud = wv->impl.cb_ud;
    hq_screen_share_stop_impl(&wv->impl);
    if (wv->impl.devtools_win) wv->impl.devtools_win->close();
    if (wv->impl.pointer_filter) {
        auto *f = wv->impl.pointer_filter.data();
        if (wv->impl.view) {
            wv->impl.view->removeEventFilter(f);
            if (QWidget *fp = wv->impl.view->focusProxy()) fp->removeEventFilter(f);
        }
        delete f;
        wv->impl.pointer_filter = nullptr;
    }
    if (wv->impl.view) {
        wv->impl.view->setParent(nullptr);
        wv->impl.view->deleteLater();
        wv->impl.view = nullptr;
    }
    if (on_d) on_d(ud);
    delete wv;
}

void hq_wv_load_url(HqWebView *wv, const char *url) {
    if (!wv || !wv->impl.view || !url) return;
    QString raw = QString::fromUtf8(url).trimmed();
    QUrl qurl = QUrl::fromUserInput(raw);
    QString scheme = qurl.scheme().toLower();
    bool missing_host = (scheme == QLatin1String("http") || scheme == QLatin1String("https"))
        && qurl.host().trimmed().isEmpty();
    if (!qurl.isValid() || missing_host) {
        wv->impl.load_gen++;
        wv->impl.pending_http_err = false;
        wv->impl.http_err_gen = 0;
        wv->impl.last_load_failed = true;
        if (wv->impl.cbs.on_load_error) {
            QByteArray u = raw.toUtf8();
            wv->impl.cbs.on_load_error(u.constData(), 1, -300, "ERR_INVALID_URL", wv->impl.cb_ud);
        }
        return;
    }
    wv->impl.load_gen++;
    wv->impl.pending_http_err = false;
    wv->impl.http_err_gen = 0;
    wv->impl.last_load_failed = false;
    wv->impl.view->setUrl(qurl);
}

void hq_wv_load_html(HqWebView *wv, const char *html, const char *base_url) {
    if (!wv || !wv->impl.view || !html) return;
    QUrl base = (base_url && base_url[0] != '\0') ? QUrl(QString::fromUtf8(base_url)) : QUrl(QStringLiteral("about:blank"));
    wv->impl.view->setHtml(QString::fromUtf8(html), base);
}

void hq_wv_eval(HqWebView *wv, const char *js) {
    if (!wv || !wv->impl.page || !js) return;
    wv->impl.page->runJavaScript(QString::fromUtf8(js));
}

void hq_wv_eval_world(HqWebView *wv, const char *js, uint32_t world_id) {
    if (!wv || !wv->impl.page || !js) return;
    wv->impl.page->runJavaScript(QString::fromUtf8(js), world_id);
}

void hq_wv_eval_world_cb(HqWebView *wv, const char *js, uint32_t world_id, HqStrCb cb, void *ud) {
    if (!wv || !wv->impl.page || !js) {
        if (cb) cb("null", ud);
        return;
    }
    QString code = QString::fromUtf8(js);
    wv->impl.page->runJavaScript(code, world_id, [cb, ud](const QVariant &v) {
        if (!cb) return;
        QByteArray out;
        if (v.isNull() || !v.isValid()) {
            out = "null";
        } else if (v.typeId() == QMetaType::QVariantMap || v.typeId() == QMetaType::QVariantList) {
            out = QJsonDocument::fromVariant(v).toJson(QJsonDocument::Compact);
        } else if (v.typeId() == QMetaType::QString) {
            QJsonArray a;
            a.append(v.toString());
            QByteArray arr = QJsonDocument(a).toJson(QJsonDocument::Compact);
            out = arr.mid(1, arr.size() - 2);
        } else if (v.typeId() == QMetaType::Bool) {
            out = v.toBool() ? "true" : "false";
        } else if (v.typeId() == QMetaType::Double || v.typeId() == QMetaType::Int || v.typeId() == QMetaType::LongLong) {
            out = v.toString().toUtf8();
        } else {
            out = QJsonDocument::fromVariant(v).toJson(QJsonDocument::Compact);
            if (out.isEmpty()) out = "null";
        }
        cb(out.constData(), ud);
    });
}

void hq_wv_eval_cb(HqWebView *wv, const char *js, HqStrCb cb, void *ud) {
    if (!wv || !wv->impl.page || !js) {
        if (cb) cb("null", ud);
        return;
    }
    QString code = QString::fromUtf8(js);
    wv->impl.page->runJavaScript(code, [cb, ud](const QVariant &v) {
        if (!cb) return;
        QByteArray out;
        if (v.isNull() || !v.isValid()) {
            out = "null";
        } else if (v.typeId() == QMetaType::QVariantMap || v.typeId() == QMetaType::QVariantList) {
            out = QJsonDocument::fromVariant(v).toJson(QJsonDocument::Compact);
        } else if (v.typeId() == QMetaType::QString) {
            QJsonArray a;
            a.append(v.toString());
            QByteArray arr = QJsonDocument(a).toJson(QJsonDocument::Compact);
            out = arr.mid(1, arr.size() - 2);
        } else if (v.typeId() == QMetaType::Bool) {
            out = v.toBool() ? "true" : "false";
        } else if (v.typeId() == QMetaType::Double || v.typeId() == QMetaType::Int || v.typeId() == QMetaType::LongLong) {
            out = v.toString().toUtf8();
        } else {
            out = QJsonDocument::fromVariant(v).toJson(QJsonDocument::Compact);
            if (out.isEmpty()) out = "null";
        }
        cb(out.constData(), ud);
    });
}

void hq_wv_back(HqWebView *wv) { if (wv && wv->impl.view) wv->impl.view->back(); }
void hq_wv_forward(HqWebView *wv) { if (wv && wv->impl.view) wv->impl.view->forward(); }
void hq_wv_reload(HqWebView *wv) { if (wv && wv->impl.view) wv->impl.view->reload(); }
void hq_wv_reload_hard(HqWebView *wv) {
    if (wv && wv->impl.page) wv->impl.page->triggerAction(QWebEnginePage::ReloadAndBypassCache);
}
void hq_wv_stop(HqWebView *wv) { if (wv && wv->impl.view) wv->impl.view->stop(); }
int hq_wv_can_back(HqWebView *wv) {
    return (wv && wv->impl.page && wv->impl.page->history()->canGoBack()) ? 1 : 0;
}
int hq_wv_can_forward(HqWebView *wv) {
    return (wv && wv->impl.page && wv->impl.page->history()->canGoForward()) ? 1 : 0;
}
void hq_wv_url(HqWebView *wv, char *buf, size_t cap) {
    if (!wv || !wv->impl.view) { copy_str_to_buf(QString(), buf, cap); return; }
    copy_str_to_buf(wv->impl.view->url().toString(), buf, cap);
}
void hq_wv_title(HqWebView *wv, char *buf, size_t cap) {
    if (!wv || !wv->impl.view) { copy_str_to_buf(QString(), buf, cap); return; }
    copy_str_to_buf(wv->impl.view->title(), buf, cap);
}
double hq_wv_zoom(HqWebView *wv) {
    return (wv && wv->impl.view) ? wv->impl.view->zoomFactor() : 1.0;
}
void hq_wv_set_zoom(HqWebView *wv, double zoom) {
    if (wv && wv->impl.view) wv->impl.view->setZoomFactor(qBound(0.25, zoom, 5.0));
}
int hq_wv_mouse_click(HqWebView *wv, double css_x, double css_y, int kind) {
    if (!wv || !wv->impl.view) return 0;
    if (!wv->impl.view->isVisible()) return 0;
    if (!(css_x >= 0.0) || !(css_y >= 0.0)) return 0; // NaN / negative are invalid
    QWidget *fp = wv->impl.view->focusProxy() ? wv->impl.view->focusProxy() : (QWidget *)wv->impl.view;
    if (!fp) return 0;
    // CSS px -> widget px: page zoom scales content, devicePixelRatio maps to physical pixels.
    const double px = css_x * wv->impl.view->zoomFactor() * fp->devicePixelRatioF();
    const double py = css_y * wv->impl.view->zoomFactor() * fp->devicePixelRatioF();
    const QPoint pt(qRound(px), qRound(py));
    const Qt::MouseButton btn = kind == 2 ? Qt::MiddleButton : (kind == 1 ? Qt::RightButton : Qt::LeftButton);
    QTest::mouseMove(fp, pt);
    QTest::mouseClick(fp, btn, Qt::NoModifier, pt);
    return 1;
}
int hq_wv_is_playing_audio(HqWebView *wv) {
    return (wv && wv->impl.page && wv->impl.page->recentlyAudible()) ? 1 : 0;
}
int hq_wv_is_muted(HqWebView *wv) {
    return (wv && wv->impl.page && wv->impl.page->isAudioMuted()) ? 1 : 0;
}
void hq_wv_set_muted(HqWebView *wv, int muted) {
    if (wv && wv->impl.page) wv->impl.page->setAudioMuted(muted != 0);
}
void hq_wv_set_js_popups(HqWebView *wv, int allow) {
    if (wv && wv->impl.page) {
        wv->impl.page->settings()->setAttribute(QWebEngineSettings::JavascriptCanOpenWindows, allow != 0);
    }
}
void hq_wv_set_autoplay_blocked(HqWebView *wv, int blocked) {
    if (wv && wv->impl.page) {
        wv->impl.page->settings()->setAttribute(QWebEngineSettings::PlaybackRequiresUserGesture, blocked != 0);
    }
}
void hq_wv_set_webrtc_public_only(HqWebView *wv, int enabled) {
    if (wv && wv->impl.page) {
        wv->impl.page->settings()->setAttribute(QWebEngineSettings::WebRTCPublicInterfacesOnly, enabled != 0);
    }
}
void hq_wv_set_lifecycle(HqWebView *wv, int state) {
    if (!wv || !wv->impl.page) return;
    QWebEnginePage::LifecycleState st = QWebEnginePage::LifecycleState::Active;
    if (state == 1) st = QWebEnginePage::LifecycleState::Frozen;
    else if (state == 2) st = QWebEnginePage::LifecycleState::Discarded;
    wv->impl.page->setLifecycleState(st);
}
int hq_wv_lifecycle(HqWebView *wv) {
    if (!wv || !wv->impl.page) return 0;
    switch (wv->impl.page->lifecycleState()) {
        case QWebEnginePage::LifecycleState::Frozen: return 1;
        case QWebEnginePage::LifecycleState::Discarded: return 2;
        default: return 0;
    }
}
void hq_wv_set_bg(HqWebView *wv, int r, int g, int b, int a) {
    if (wv && wv->impl.page) wv->impl.page->setBackgroundColor(QColor(r, g, b, a));
}
void hq_wv_focus(HqWebView *wv) {
    if (wv && wv->impl.view) wv->impl.view->setFocus();
}
void hq_wv_find(HqWebView *wv, const char *q, int forward) {
    hq_wv_find_ex(wv, q, forward, 0);
}
void hq_wv_find_ex(HqWebView *wv, const char *q, int forward, int case_sensitive) {
    if (!wv || !wv->impl.view || !q) return;
    QWebEnginePage::FindFlags flags;
    if (!forward) flags |= QWebEnginePage::FindBackward;
    if (case_sensitive) flags |= QWebEnginePage::FindCaseSensitively;
    wv->impl.view->findText(QString::fromUtf8(q), flags);
}
void hq_wv_find_stop(HqWebView *wv) {
    if (!wv || !wv->impl.view) return;
    wv->impl.view->findText(QString());
}
void hq_wv_replace_misspelled(HqWebView *wv, const char *word) {
    if (!wv || !wv->impl.page || !word) return;
    wv->impl.page->replaceMisspelledWord(QString::fromUtf8(word));
}
void hq_wv_last_ctx_spell(HqWebView *wv, HqStrCb cb, void *ud) {
    if (!cb) return;
    if (!wv || !wv->impl.view) { cb("{}", ud); return; }
    QWebEngineContextMenuRequest *req = wv->impl.view->lastContextMenuRequest();
    QJsonObject obj;
    if (req && !req->misspelledWord().isEmpty()) {
        obj.insert(QStringLiteral("word"), req->misspelledWord());
        QJsonArray arr;
        const QStringList sug = req->spellCheckerSuggestions();
        for (int i = 0; i < qMin(sug.size(), 6); ++i) arr.append(sug[i]);
        obj.insert(QStringLiteral("suggestions"), arr);
    }
    const QByteArray json = QJsonDocument(obj).toJson(QJsonDocument::Compact);
    cb(json.constData(), ud);
}
void hq_wv_history_items(HqWebView *wv, int forward, HqStrCb cb, void *ud) {
    if (!cb) return;
    if (!wv || !wv->impl.page) { cb("[]", ud); return; }
    QWebEngineHistory *hist = wv->impl.page->history();
    QJsonArray arr;
    const QList<QWebEngineHistoryItem> items = forward ? hist->forwardItems(12) : hist->backItems(12);
    if (forward) {
        for (int i = 0; i < items.size(); ++i) {
            QJsonObject o;
            o.insert(QStringLiteral("offset"), i + 1);
            o.insert(QStringLiteral("title"), items[i].title());
            o.insert(QStringLiteral("url"), items[i].url().toString());
            arr.append(o);
        }
    } else {
        for (int i = items.size() - 1; i >= 0; --i) {
            QJsonObject o;
            o.insert(QStringLiteral("offset"), -(items.size() - i));
            o.insert(QStringLiteral("title"), items[i].title());
            o.insert(QStringLiteral("url"), items[i].url().toString());
            arr.append(o);
        }
    }
    const QByteArray json = QJsonDocument(arr).toJson(QJsonDocument::Compact);
    cb(json.constData(), ud);
}
void hq_wv_history_go(HqWebView *wv, int offset) {
    if (!wv || !wv->impl.page || offset == 0) return;
    QWebEngineHistory *hist = wv->impl.page->history();
    const int target = hist->currentItemIndex() + offset;
    if (target >= 0 && target < hist->count()) {
        hist->goToItem(hist->itemAt(target));
    }
}
void hq_wv_print(HqWebView *wv, HqWin *parent) {
    if (!wv || !wv->impl.view) return;
    auto *printer = new QPrinter(QPrinter::HighResolution);
    auto *dlg = new QPrintDialog(printer, parent ? parent->w : nullptr);
    dlg->setAttribute(Qt::WA_DeleteOnClose);
    QPointer<QWebEngineView> vp(wv->impl.view);
    auto owned = std::make_shared<std::atomic<bool>>(false);
    QObject::connect(dlg, qOverload<>(&QPrintDialog::accepted), dlg, [vp, printer, owned]() {
        if (vp) {
            if (owned->exchange(true)) return;
            auto freed = std::make_shared<std::atomic<bool>>(false);
            auto cleanup = [printer, freed]() {
                if (!freed->exchange(true)) delete printer;
            };
            QObject::connect(vp, &QWebEngineView::printFinished, vp, [cleanup](bool) {
                cleanup();
            }, Qt::SingleShotConnection);
            QObject::connect(vp, &QObject::destroyed, [cleanup]() {
                cleanup();
            });
            vp->print(printer);
        } else {
            delete printer;
        }
    });
    QObject::connect(dlg, &QPrintDialog::rejected, dlg, [printer, owned]() {
        if (!owned->exchange(true)) delete printer;
    });
    dlg->open();
}

void hq_wv_print_to_pdf(HqWebView *wv, const char *path, int landscape, HqBoolCb cb, void *ud) {
    if (!wv || !wv->impl.page || !path || path[0] == '\0') {
        if (cb) cb(0, ud);
        return;
    }
    const QString outPath = QString::fromUtf8(path);
    QPageLayout layout(
        QPageSize(QPageSize::A4),
        landscape ? QPageLayout::Landscape : QPageLayout::Portrait,
        QMarginsF(12, 12, 12, 12),
        QPageLayout::Millimeter
    );
    auto done = std::make_shared<std::atomic<bool>>(false);
    QObject::connect(wv->impl.page, &QWebEnginePage::pdfPrintingFinished, wv->impl.page,
        [outPath, cb, ud, done](const QString &filePath, bool ok) {
            if (filePath != outPath || done->exchange(true)) return;
            if (cb) cb(ok ? 1 : 0, ud);
        });
    wv->impl.page->printToPdf(outPath, layout);
}

void hq_wv_open_devtools(HqWebView *wv) {
    if (!wv || !wv->impl.page) return;
    if (wv->impl.devtools_win) {
        wv->impl.devtools_win->show();
        wv->impl.devtools_win->raise();
        wv->impl.devtools_win->activateWindow();
        return;
    }
    auto *dv = new QWebEngineView(wv->impl.page->profile());
    dv->setWindowTitle(QStringLiteral("DevTools — Hermes Browser"));
    dv->resize(1000, 700);
    dv->setAttribute(Qt::WA_DeleteOnClose);
    wv->impl.page->setDevToolsPage(dv->page());
    wv->impl.devtools_win = dv;
    wv->impl.devtools_view = dv;
    dv->show();
}

void hq_wv_snapshot_png(HqWebView *wv, int max_w, HqBytesCb cb, void *ud) {
    if (!wv || !wv->impl.view || !cb) {
        if (cb) cb(nullptr, 0, ud);
        return;
    }
    if (!wv->impl.view->isVisible()) {
        cb(nullptr, 0, ud);
        return;
    }
    QImage img = wv->impl.view->grab().toImage();
    if (img.isNull()) {
        cb(nullptr, 0, ud);
        return;
    }
    if (max_w > 0 && img.width() > max_w) {
        img = img.scaledToWidth(max_w, Qt::SmoothTransformation);
    }
    QByteArray png = image_to_png_bytes(img);
    cb(reinterpret_cast<const uint8_t *>(png.constData()), static_cast<size_t>(png.size()), ud);
}

void hq_wv_favicon_png(HqWebView *wv, HqBytesCb cb, void *ud) {
    if (!wv || !wv->impl.view || !cb) {
        if (cb) cb(nullptr, 0, ud);
        return;
    }
    QIcon icon = wv->impl.view->icon();
    if (icon.isNull()) {
        cb(nullptr, 0, ud);
        return;
    }
    QPixmap pm = icon.pixmap(32, 32);
    if (pm.isNull()) {
        cb(nullptr, 0, ud);
        return;
    }
    QByteArray png = image_to_png_bytes(pm.toImage());
    cb(reinterpret_cast<const uint8_t *>(png.constData()), static_cast<size_t>(png.size()), ud);
}

void hq_identity_set_config(const char *json_utf8) {
    QJsonObject obj;
    if (json_utf8 && json_utf8[0] != '\0') {
        const QJsonDocument doc = QJsonDocument::fromJson(QByteArray(json_utf8));
        if (doc.isObject()) obj = doc.object();
    }
    std::unique_lock<std::shared_mutex> lk(g_identity_mutex);
    g_identity_cfg = obj;
}

void hq_wv_set_user_styles(HqWebView *wv, const char *css_utf8) {
    if (!wv || !wv->impl.page) return;
    auto &scripts = wv->impl.page->scripts();
    auto existing = scripts.find(QStringLiteral("hl-userstyles"));
    for (const auto &s : existing) scripts.remove(s);
    if (!css_utf8 || css_utf8[0] == '\0') return;
    QByteArray cssJson = QJsonDocument(QJsonArray{QString::fromUtf8(css_utf8)}).toJson(QJsonDocument::Compact);
    QString js = QStringLiteral(
        "(function(){try{var s=document.getElementById('__hl_userstyles');"
        "if(!s){s=document.createElement('style');s.id='__hl_userstyles';"
        "(document.head||document.documentElement).appendChild(s);}"
        "s.textContent=(") + QString::fromUtf8(cssJson) + QStringLiteral(")[0];}catch(e){}})();");
    QWebEngineScript sc;
    sc.setName(QStringLiteral("hl-userstyles"));
    sc.setSourceCode(js);
    sc.setInjectionPoint(QWebEngineScript::DocumentReady);
    sc.setWorldId(QWebEngineScript::MainWorld);
    sc.setRunsOnSubFrames(true);
    scripts.insert(sc);
}

void hq_wv_set_pip_script(HqWebView *wv, const char *pip_js) {
    if (!wv || !wv->impl.page) return;
    auto &scripts = wv->impl.page->scripts();
    auto existing = scripts.find(QStringLiteral("hl-pip"));
    for (const auto &s : existing) scripts.remove(s);
    if (!pip_js || pip_js[0] == '\0') return;
    QString guarded = QStringLiteral(
        "if(location.hostname!=='127.0.0.1'&&location.hostname!=='localhost'){\n")
        + QString::fromUtf8(pip_js)
        + QStringLiteral("\n}");
    QWebEngineScript sc;
    sc.setName(QStringLiteral("hl-pip"));
    sc.setSourceCode(guarded);
    sc.setInjectionPoint(QWebEngineScript::DocumentReady);
    sc.setWorldId(QWebEngineScript::ApplicationWorld);
    sc.setRunsOnSubFrames(false);
    scripts.insert(sc);
}

void hq_wv_set_identity_script(HqWebView *wv, const char *js) {
    if (!wv || !wv->impl.page) return;
    auto &scripts = wv->impl.page->scripts();
    auto existing = scripts.find(QStringLiteral("hl-identity"));
    for (const auto &s : existing) scripts.remove(s);
    if (!js || js[0] == '\0') return;
    QWebEngineScript sc;
    sc.setName(QStringLiteral("hl-identity"));
    sc.setSourceCode(QString::fromUtf8(js));
    sc.setInjectionPoint(QWebEngineScript::DocumentCreation);
    sc.setWorldId(QWebEngineScript::MainWorld);
    sc.setRunsOnSubFrames(true);
    scripts.insert(sc);
}

void hq_wv_std_action(HqWebView *wv, int action) {
    if (!wv || !wv->impl.page) return;
    switch (action) {
        case 0: wv->impl.page->triggerAction(QWebEnginePage::Back); break;
        case 1: wv->impl.page->triggerAction(QWebEnginePage::Forward); break;
        case 2: wv->impl.page->triggerAction(QWebEnginePage::Reload); break;
        case 3: wv->impl.page->triggerAction(QWebEnginePage::Copy); break;
        case 4: wv->impl.page->triggerAction(QWebEnginePage::Cut); break;
        case 5: wv->impl.page->triggerAction(QWebEnginePage::Paste); break;
        case 6: wv->impl.page->triggerAction(QWebEnginePage::SelectAll); break;
        case 7: wv->impl.page->triggerAction(QWebEnginePage::SavePage); break;
        case 8:
            hq_wv_open_devtools(wv);
            wv->impl.page->triggerAction(QWebEnginePage::InspectElement);
            break;
        case 9: wv->impl.page->triggerAction(QWebEnginePage::Undo); break;
        case 10: wv->impl.page->triggerAction(QWebEnginePage::Redo); break;
        case 11: wv->impl.page->triggerAction(QWebEnginePage::PasteAndMatchStyle); break;
        case 12: wv->impl.page->triggerAction(QWebEnginePage::DownloadLinkToDisk); break;
        case 13: wv->impl.page->triggerAction(QWebEnginePage::CopyImageToClipboard); break;
        case 14: wv->impl.page->triggerAction(QWebEnginePage::DownloadImageToDisk); break;
        case 15: wv->impl.page->triggerAction(QWebEnginePage::ViewSource); break;
        default: break;
    }
}

void hq_wv_request_close(HqWebView *wv) {
    if (wv && wv->impl.page) {
        wv->impl.page->triggerAction(QWebEnginePage::RequestClose);
    }
}

void hq_perm_reply(HqPermReq *req, int allow) {
    if (!req) return;
    if (allow) req->perm.grant();
    else req->perm.deny();
    delete req;
}

void hq_protoreq_reply(HqProtoReq *req, int accept) {
    if (!req) return;
    if (!req->done) {
        req->done = true;
        if (req->page) {
            if (accept) req->request.accept();
            else req->request.reject();
        }
    }
    delete req;
}

void hq_deskreq_pick(
    HqDeskReq *req,
    const char *title,
    const char *screens_label,
    const char *windows_label,
    const char *share_label,
    const char *cancel_label,
    int rtl
) {
    if (!req) return;
    req->done = true;

    auto *dlg = new QDialog(req->parent);
    dlg->setAttribute(Qt::WA_DeleteOnClose);
    dlg->setWindowTitle(QString::fromUtf8(title ? title : ""));
    dlg->setLayoutDirection(rtl ? Qt::RightToLeft : Qt::LeftToRight);
    dlg->resize(420, 360);

    auto *lay = new QVBoxLayout(dlg);
    auto *list = new QListWidget(dlg);
    lay->addWidget(list);

    QAbstractListModel *sm = req->request.screensModel();
    QAbstractListModel *wm = req->request.windowsModel();
    const int srows = sm ? sm->rowCount() : 0;
    const int wrows = wm ? wm->rowCount() : 0;

    auto addGroup = [list](const QString &text) {
        auto *it = new QListWidgetItem(text, list);
        it->setFlags(Qt::NoItemFlags);
        QFont f = it->font();
        f.setBold(true);
        it->setFont(f);
    };
    if (srows > 0) {
        addGroup(QString::fromUtf8(screens_label ? screens_label : ""));
        for (int i = 0; i < srows; ++i) {
            const QString name = sm->data(sm->index(i, 0), Qt::DisplayRole).toString();
            auto *it = new QListWidgetItem(name, list);
            it->setData(Qt::UserRole, 1);
            it->setData(Qt::UserRole + 1, i);
        }
    }
    if (wrows > 0) {
        addGroup(QString::fromUtf8(windows_label ? windows_label : ""));
        for (int i = 0; i < wrows; ++i) {
            const QString name = wm->data(wm->index(i, 0), Qt::DisplayRole).toString();
            auto *it = new QListWidgetItem(name, list);
            it->setData(Qt::UserRole, 0);
            it->setData(Qt::UserRole + 1, i);
        }
    }
    if (srows == 0 && wrows == 0) {
        auto *it = new QListWidgetItem(QStringLiteral("—"), list);
        it->setFlags(Qt::NoItemFlags);
    }

    auto *bb = new QDialogButtonBox(dlg);
    auto *shareBtn = bb->addButton(QString::fromUtf8(share_label ? share_label : ""), QDialogButtonBox::AcceptRole);
    bb->addButton(QString::fromUtf8(cancel_label ? cancel_label : ""), QDialogButtonBox::RejectRole);
    shareBtn->setEnabled(false);
    lay->addWidget(bb);

    QObject::connect(bb, &QDialogButtonBox::accepted, dlg, &QDialog::accept);
    QObject::connect(bb, &QDialogButtonBox::rejected, dlg, &QDialog::reject);

    auto validSource = [list]() -> QListWidgetItem * {
        QListWidgetItem *it = list->currentItem();
        if (!it) return nullptr;
        if (!(it->flags() & Qt::ItemIsSelectable)) return nullptr;
        if (!it->data(Qt::UserRole).isValid() || !it->data(Qt::UserRole + 1).isValid()) return nullptr;
        return it;
    };
    QObject::connect(list, &QListWidget::currentItemChanged, dlg, [validSource, shareBtn](QListWidgetItem *, QListWidgetItem *) {
        shareBtn->setEnabled(validSource() != nullptr);
    });
    QObject::connect(list, &QListWidget::itemDoubleClicked, dlg, [validSource, dlg](QListWidgetItem *) {
        if (validSource()) dlg->accept();
    });

    auto handled = std::make_shared<bool>(false);
    QObject::connect(dlg, &QDialog::finished, dlg, [req, sm, wm, validSource, handled](int result) {
        if (*handled) return;
        *handled = true;
        bool selected = false;
        if (result == QDialog::Accepted) {
            QListWidgetItem *it = validSource();
            if (it) {
                const int type = it->data(Qt::UserRole).toInt();
                const int row = it->data(Qt::UserRole + 1).toInt();
                if (type == 1 && sm && row >= 0 && row < sm->rowCount()) {
                    req->request.selectScreen(sm->index(row, 0));
                    selected = true;
                } else if (type == 0 && wm && row >= 0 && row < wm->rowCount()) {
                    req->request.selectWindow(wm->index(row, 0));
                    selected = true;
                }
            }
        }
        if (!selected) req->request.cancel();
        delete req;
    });
    auto expire = [req, handled]() {
        if (*handled) return;
        *handled = true;
        req->request.cancel();
        delete req;
    };
    QObject::connect(dlg, &QObject::destroyed, expire);
    if (req->parent) QObject::connect(req->parent, &QObject::destroyed, expire);

    dlg->open();
}

void hq_deskreq_cancel(HqDeskReq *req) {
    if (!req) return;
    if (!req->done) {
        req->done = true;
        req->request.cancel();
    }
    delete req;
}

void hq_file_dialog(
    HqWin *parent,
    int mode,
    const char *title,
    const char *dir,
    const char *default_name,
    const char *filter,
    HqStrListCb cb,
    void *ud
) {
    if (!cb) return;
    QString qtitle = QString::fromUtf8(title ? title : "");
    QString qdir = QString::fromUtf8(dir ? dir : "");
    QString qname = QString::fromUtf8(default_name ? default_name : "");
    QString qfilter = QString::fromUtf8(filter ? filter : "");
    QWidget *pw = parent ? parent->w : nullptr;

    QStringList files;
    if (mode == 0) {
        QString f = QFileDialog::getOpenFileName(pw, qtitle, qdir, qfilter);
        if (!f.isEmpty()) files << f;
    } else if (mode == 1) {
        files = QFileDialog::getOpenFileNames(pw, qtitle, qdir, qfilter);
    } else if (mode == 2) {
        QString start = qdir;
        if (!qname.isEmpty()) start = QDir(qdir.isEmpty() ? QDir::homePath() : qdir).filePath(qname);
        QString f = QFileDialog::getSaveFileName(pw, qtitle, start, qfilter);
        if (!f.isEmpty()) files << f;
    } else if (mode == 3) {
        QString d = QFileDialog::getExistingDirectory(pw, qtitle, qdir);
        if (!d.isEmpty()) files << d;
    } else if (mode == 4) {
        QFileDialog dlg(pw, qtitle, qdir);
        dlg.setFileMode(QFileDialog::Directory);
        dlg.setOption(QFileDialog::ShowDirsOnly, true);
        if (dlg.exec() == QDialog::Accepted) {
            files = dlg.selectedFiles();
        }
    }

    std::vector<QByteArray> bufs;
    std::vector<const char *> ptrs;
    bufs.reserve(static_cast<size_t>(files.size()));
    ptrs.reserve(static_cast<size_t>(files.size()));
    for (const auto &f : files) {
        bufs.push_back(f.toUtf8());
        ptrs.push_back(bufs.back().constData());
    }
    cb(ptrs.empty() ? nullptr : ptrs.data(), ptrs.size(), ud);
}

void hq_confirm_dialog(
    HqWin *parent,
    const char *title,
    const char *message,
    const char *yes_lbl,
    const char *no_lbl,
    HqBoolCb cb,
    void *ud
) {
    auto *mb = new QMessageBox(parent ? parent->w : nullptr);
    mb->setAttribute(Qt::WA_DeleteOnClose);
    mb->setWindowTitle(QString::fromUtf8(title ? title : "Hermes"));
    mb->setText(QString::fromUtf8(message ? message : ""));
    mb->setIcon(QMessageBox::Question);
    auto *yesBtn = mb->addButton(QString::fromUtf8(yes_lbl ? yes_lbl : "OK"), QMessageBox::YesRole);
    mb->addButton(QString::fromUtf8(no_lbl ? no_lbl : "Cancel"), QMessageBox::NoRole);
    mb->setDefaultButton(QMessageBox::NoButton);
    QObject::connect(mb, &QMessageBox::finished, mb, [mb, yesBtn, cb, ud](int) {
        int accepted = (mb->clickedButton() == yesBtn) ? 1 : 0;
        if (cb) cb(accepted, ud);
    });
    mb->open();
}

void hq_popup_menu(
    HqWin *parent,
    const char *items_json,
    int x,
    int y,
    int rtl,
    int align_end,
    HqStrCb cb,
    void *ud
) {
    if (!items_json) {
        if (cb) cb("", ud);
        return;
    }
    QJsonDocument doc = QJsonDocument::fromJson(QByteArray(items_json));
    if (!doc.isArray()) {
        if (cb) cb("", ud);
        return;
    }
    auto *menu = new QMenu(parent ? parent->w : nullptr);
    menu->setLayoutDirection(rtl ? Qt::RightToLeft : Qt::LeftToRight);
    if (rtl) {
        auto *style = new RtlMenuStyle();
        style->setParent(menu);
        menu->setStyle(style);
    }
    menu->setAttribute(Qt::WA_DeleteOnClose);

    auto picked = std::make_shared<bool>(false);
    const QJsonArray arr = doc.array();
    for (const auto &v : arr) {
        if (!v.isObject()) continue;
        const QJsonObject obj = v.toObject();
        if (obj.value(QLatin1String("sep")).toBool()) {
            menu->addSeparator();
            continue;
        }
        QString label = obj.value(QLatin1String("label")).toString();
        if (obj.value(QLatin1String("header")).toBool()) {
            QAction *a = menu->addAction(label);
            a->setEnabled(false);
            continue;
        }
        QString id = obj.value(QLatin1String("id")).toString();
        QString kbd = obj.value(QLatin1String("kbd")).toString();
        QString fullLabel = kbd.isEmpty() ? label : (label + QStringLiteral("\t") + kbd);
        QAction *a = menu->addAction(fullLabel);
        a->setEnabled(!obj.value(QLatin1String("disabled")).toBool());
        QObject::connect(a, &QAction::triggered, menu, [id, cb, ud, picked]() {
            if (*picked) return;
            *picked = true;
            if (cb) {
                QByteArray u = id.toUtf8();
                cb(u.constData(), ud);
            }
        });
    }

    QObject::connect(menu, &QMenu::aboutToHide, menu, [cb, ud, picked]() {
        // Qt emits QMenu::aboutToHide synchronously BEFORE QAction::triggered inside
        // QMenuPrivate::activateAction(). Defer the cancel callback by one event-loop
        // turn so a clicked action's triggered() signal always runs first.
        QObject *ctx = g_app ? static_cast<QObject *>(g_app) : nullptr;
        QTimer::singleShot(0, ctx, [cb, ud, picked]() {
            if (*picked) return;
            *picked = true;
            if (cb) cb("", ud);
        });
    });

    menu->adjustSize();
    const QSize sz = menu->sizeHint();
    int lx = x;
    int ly = y;
    if (align_end) {
        lx -= sz.width();
    } else if (rtl && lx >= sz.width() + 4) {
        lx -= sz.width();
    }
    QPoint pos(lx, ly);
    if (parent && parent->w) {
        const int pw = parent->w->width();
        const int ph = parent->w->height();
        if (ly + sz.height() > ph - 4 && ly >= sz.height() + 4) {
            ly -= sz.height();
        }
        lx = qBound(4, lx, qMax(4, pw - sz.width() - 4));
        ly = qBound(4, ly, qMax(4, ph - sz.height() - 4));
        pos = parent->w->mapToGlobal(QPoint(lx, ly));
    }
    menu->popup(pos);
}

void hq_clipboard_set_text(const char *text) {
    if (!g_app || !text) return;
    if (auto *cb = QGuiApplication::clipboard()) {
        cb->setText(QString::fromUtf8(text));
    }
}

void hq_clipboard_set_image_png(const uint8_t *png_bytes, size_t len) {
    if (!g_app || !png_bytes || len == 0) return;
    QImage img;
    if (!img.loadFromData(png_bytes, static_cast<int>(len), "PNG") || img.isNull()) return;
    if (auto *cb = QGuiApplication::clipboard()) {
        cb->setImage(img);
    }
}

int hq_clipboard_has_image(void) {
    if (!g_app) return 0;
    auto *cb = QGuiApplication::clipboard();
    return (cb && cb->mimeData() && cb->mimeData()->hasImage()) ? 1 : 0;
}

void hq_clipboard_read_image_png(HqBytesCb cb, void *ud) {
    if (!cb) return;
    if (!g_app) { cb(nullptr, 0, ud); return; }
    auto *clip = QGuiApplication::clipboard();
    if (!clip) { cb(nullptr, 0, ud); return; }
    QImage img = clip->image();
    if (img.isNull()) { cb(nullptr, 0, ud); return; }
    QByteArray png = image_to_png_bytes(img);
    cb(reinterpret_cast<const uint8_t *>(png.constData()), static_cast<size_t>(png.size()), ud);
}

void hq_clipboard_read_uris(HqStrListCb cb, void *ud) {
    if (!cb) return;
    if (!g_app) { cb(nullptr, 0, ud); return; }
    auto *clip = QGuiApplication::clipboard();
    if (!clip || !clip->mimeData() || !clip->mimeData()->hasUrls()) {
        cb(nullptr, 0, ud);
        return;
    }
    std::vector<QByteArray> bufs;
    std::vector<const char *> ptrs;
    for (const auto &u : clip->mimeData()->urls()) {
        if (u.isLocalFile()) {
            bufs.push_back(u.toLocalFile().toUtf8());
            ptrs.push_back(bufs.back().constData());
        }
    }
    cb(ptrs.empty() ? nullptr : ptrs.data(), ptrs.size(), ud);
}

void hq_clipboard_read_text(HqStrCb cb, void *ud) {
    if (!cb) return;
    if (!g_app) { cb(nullptr, ud); return; }
    auto *clip = QGuiApplication::clipboard();
    QString t = clip ? clip->text() : QString();
    QByteArray buf = t.toUtf8();
    cb(buf.isEmpty() ? nullptr : buf.constData(), ud);
}

void hq_icon_theme_png(const char *icon_name, int size, HqBytesCb cb, void *ud) {
    if (!cb) return;
    if (!g_app || !icon_name || icon_name[0] == '\0') { cb(nullptr, 0, ud); return; }
    QIcon icon = QIcon::fromTheme(QString::fromUtf8(icon_name));
    if (icon.isNull()) { cb(nullptr, 0, ud); return; }
    QPixmap pm = icon.pixmap(qMax(16, size), qMax(16, size));
    if (pm.isNull()) { cb(nullptr, 0, ud); return; }
    QByteArray png = image_to_png_bytes(pm.toImage());
    cb(reinterpret_cast<const uint8_t *>(png.constData()), static_cast<size_t>(png.size()), ud);
}

void hq_win_show_toast(
    HqWin *win,
    const char *text,
    const char *action_label,
    int rtl,
    int dark,
    int duration_ms,
    HqVoidCb on_action,
    HqVoidCb on_drop,
    void *ud
) {
    if (!win || !win->w || !text || text[0] == '\0') {
        if (on_drop) on_drop(ud);
        return;
    }
    HqWindowWidget *host = win->w;
    if (host->toast_box) {
        QWidget *old = host->toast_box;
        host->toast_box = nullptr;
        old->hide();
        old->deleteLater();
    }
    auto *box = new QFrame(host);
    box->setObjectName(QStringLiteral("hqToast"));
    box->setAttribute(Qt::WA_DeleteOnClose, true);
    box->setLayoutDirection(rtl ? Qt::RightToLeft : Qt::LeftToRight);
    box->setStyleSheet(dark
        ? QStringLiteral(
            "QFrame#hqToast{background:rgba(32,34,40,242);border:1px solid rgba(255,255,255,48);border-radius:10px;}"
            "QLabel#hqToastLabel{color:#f0f2f5;font-size:12.5px;border:none;background:transparent;}"
            "QPushButton#hqToastAction{color:#7cb7ff;font-size:12px;font-weight:600;border:none;background:rgba(124,183,255,28);border-radius:6px;padding:4px 10px;}"
            "QPushButton#hqToastAction:hover{background:rgba(124,183,255,50);}"
            "QPushButton#hqToastClose{color:#b0b4bc;font-size:14px;border:none;background:transparent;padding:0 4px;border-radius:5px;}"
            "QPushButton#hqToastClose:hover{color:#ffffff;background:rgba(255,255,255,28);}"
        )
        : QStringLiteral(
            "QFrame#hqToast{background:rgba(255,255,255,248);border:1px solid rgba(0,0,0,34);border-radius:10px;}"
            "QLabel#hqToastLabel{color:#1f2328;font-size:12.5px;border:none;background:transparent;}"
            "QPushButton#hqToastAction{color:#0969da;font-size:12px;font-weight:600;border:none;background:rgba(9,105,218,22);border-radius:6px;padding:4px 10px;}"
            "QPushButton#hqToastAction:hover{background:rgba(9,105,218,40);}"
            "QPushButton#hqToastClose{color:#57606a;font-size:14px;border:none;background:transparent;padding:0 4px;border-radius:5px;}"
            "QPushButton#hqToastClose:hover{color:#1f2328;background:rgba(0,0,0,18);}"
        ));

    auto *lay = new QHBoxLayout(box);
    lay->setContentsMargins(14, 8, 10, 8);
    lay->setSpacing(10);

    const int max_label_w = qBound(160, qMin(540, host->width() - 120), 540);
    auto *lbl = new QLabel(box);
    lbl->setObjectName(QStringLiteral("hqToastLabel"));
    lbl->setLayoutDirection(rtl ? Qt::RightToLeft : Qt::LeftToRight);
    const QString full_txt = QString::fromUtf8(text);
    lbl->setMaximumWidth(max_label_w);
    lbl->setText(QFontMetrics(lbl->font()).elidedText(full_txt, Qt::ElideMiddle, max_label_w));
    lbl->setToolTip(full_txt);
    lay->addWidget(lbl);

    auto dropped = std::make_shared<bool>(false);
    auto action_fired = std::make_shared<bool>(false);
    QPointer<QFrame> box_ptr(box);
    QPointer<HqWindowWidget> host_ptr(host);

    if (on_drop) {
        QObject::connect(box, &QObject::destroyed, [on_drop, ud, dropped]() {
            if (!*dropped) {
                *dropped = true;
                on_drop(ud);
            }
        });
    }

    auto dismiss = [box_ptr, host_ptr]() {
        if (!box_ptr) return;
        if (host_ptr && host_ptr->toast_box == box_ptr) {
            host_ptr->toast_box = nullptr;
        }
        box_ptr->hide();
        box_ptr->deleteLater();
    };

    if (action_label && action_label[0] != '\0') {
        auto *act = new QPushButton(QString::fromUtf8(action_label), box);
        act->setObjectName(QStringLiteral("hqToastAction"));
        act->setCursor(Qt::PointingHandCursor);
        QObject::connect(act, &QPushButton::clicked, box, [on_action, ud, action_fired, dismiss]() {
            if (!*action_fired && on_action) {
                *action_fired = true;
                on_action(ud);
            }
            dismiss();
        });
        lay->addWidget(act);
    }

    auto *cls = new QPushButton(QString::fromUtf8("\xC3\x97"), box);
    cls->setObjectName(QStringLiteral("hqToastClose"));
    cls->setCursor(Qt::PointingHandCursor);
    cls->setFixedSize(22, 22);
    QObject::connect(cls, &QPushButton::clicked, box, dismiss);
    lay->addWidget(cls);

    host->toast_box = box;
    box->adjustSize();
    box->show();
    host->update_toast_geometry();

    const int ms = duration_ms > 0 ? duration_ms : 4500;
    QTimer::singleShot(ms, box, dismiss);
}

void hq_prompt_dialog(
    HqWin *parent,
    const char *title,
    const char *message,
    const char *initial_text,
    const char *ok_lbl,
    const char *cancel_lbl,
    HqStrCb cb,
    void *ud
) {
    auto *dlg = new QDialog(parent ? parent->w : nullptr);
    dlg->setAttribute(Qt::WA_DeleteOnClose);
    dlg->setWindowTitle(QString::fromUtf8(title ? title : "Hermes"));
    dlg->setMinimumWidth(380);

    auto *lay = new QVBoxLayout(dlg);
    lay->setContentsMargins(16, 14, 16, 14);
    lay->setSpacing(10);

    if (message && message[0] != '\0') {
        auto *lbl = new QLabel(QString::fromUtf8(message), dlg);
        lbl->setWordWrap(true);
        lay->addWidget(lbl);
    }

    auto *edit = new QLineEdit(QString::fromUtf8(initial_text ? initial_text : ""), dlg);
    edit->selectAll();
    lay->addWidget(edit);

    auto *btns = new QHBoxLayout();
    btns->addStretch(1);
    auto *cancelBtn = new QPushButton(QString::fromUtf8(cancel_lbl ? cancel_lbl : "Cancel"), dlg);
    auto *okBtn = new QPushButton(QString::fromUtf8(ok_lbl ? ok_lbl : "OK"), dlg);
    okBtn->setDefault(true);
    btns->addWidget(cancelBtn);
    btns->addWidget(okBtn);
    lay->addLayout(btns);

    QObject::connect(cancelBtn, &QPushButton::clicked, dlg, &QDialog::reject);
    QObject::connect(okBtn, &QPushButton::clicked, dlg, &QDialog::accept);
    QObject::connect(edit, &QLineEdit::returnPressed, dlg, &QDialog::accept);

    auto called = std::make_shared<bool>(false);
    QObject::connect(dlg, &QDialog::finished, dlg, [edit, cb, ud, called](int res) {
        if (*called) return;
        *called = true;
        if (!cb) return;
        if (res == QDialog::Accepted) {
            QByteArray utf8 = edit->text().toUtf8();
            cb(utf8.constData(), ud);
        } else {
            cb(nullptr, ud);
        }
    });

    edit->setFocus();
    dlg->open();
}

} // extern "C"

#include "hermes_qt.moc"
