// Real-engine probe for ABP filter option parsing and adblock block decisions.
//
// Prints one line `ADBLOCK_QT_RESULT {json}` with
// {checks:[{name,ok},...],failed:N}.
#include "hermes_qt.h"

#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QString>

#include <cstdio>
#include <cstring>

static bool wouldBlock(const char *reqHost, const char *fpHost) {
    return hq_adblock_would_block(reqHost, fpHost) != 0;
}

static void resetRules() {
    hq_adblock_set_rules("[]", 2);
}

static void setFilter(const char *text) {
    hq_adblock_set_filter_text(text, std::strlen(text));
}

static void addCheck(QJsonArray &checks, int &failed, const char *name, bool ok) {
    QJsonObject c;
    c.insert(QStringLiteral("name"), QString::fromUtf8(name));
    c.insert(QStringLiteral("ok"), ok);
    checks.append(c);
    if (!ok) failed++;
}

int main() {
    QJsonArray checks;
    int failed = 0;

    // 1. Real easyprivacy line with domain= must not become a global block.
    resetRules();
    setFilter("||127.0.0.1^$third-party,domain=53.com|ameriprise.com");
    addCheck(checks, failed, "1_domain_option_not_global",
             !wouldBlock("127.0.0.1", "browser"));

    // 2. Loopback guard always wins.
    resetRules();
    setFilter("||127.0.0.1^\n||localhost^\n||[::1]^");
    addCheck(checks, failed, "2_loopback_guard",
             !wouldBlock("127.0.0.1", "browser") &&
             !wouldBlock("localhost", "browser") &&
             !wouldBlock("::1", "browser"));

    // 3. Plain domain block, third-party only.
    resetRules();
    setFilter("||ads.example.com^");
    addCheck(checks, failed, "3_plain_domain_third_party",
             wouldBlock("ads.example.com", "news.example.org") &&
             !wouldBlock("ads.example.com", "ads.example.com"));

    // 4. third-party option accepted.
    resetRules();
    setFilter("||track.example.net^$third-party");
    addCheck(checks, failed, "4_third_party_option",
             wouldBlock("track.example.net", "news.example.org"));

    // 5. Resource types accepted.
    resetRules();
    setFilter("||cdn.example.com^$script,image");
    addCheck(checks, failed, "5_resource_type_options",
             wouldBlock("cdn.example.com", "news.example.org"));

    // 6. domain= rejects the whole rule.
    resetRules();
    setFilter("||scoped.example.com^$domain=foo.com|bar.com");
    addCheck(checks, failed, "6_domain_option_rejected",
             !wouldBlock("scoped.example.com", "news.example.org"));

    // 7. @@ exception with generichide must not whitelist.
    resetRules();
    setFilter("@@||ok.example.com^$generichide\n||ok.example.com^");
    addCheck(checks, failed, "7_generichide_exception_rejected",
             wouldBlock("ok.example.com", "news.example.org"));

    // 8. Plain @@ exception whitelists.
    resetRules();
    setFilter("@@||safe.example.com^\n||safe.example.com^");
    addCheck(checks, failed, "8_plain_exception_whitelists",
             !wouldBlock("safe.example.com", "news.example.org"));

    // 9. hosts-file syntax still loads.
    resetRules();
    setFilter("0.0.0.0 ads2.example.com");
    addCheck(checks, failed, "9_hosts_file_line",
             wouldBlock("ads2.example.com", "news.example.org"));

    // 10. Negated option rejects the rule.
    resetRules();
    setFilter("||bad.example.com^$~third-party");
    addCheck(checks, failed, "10_negated_option_rejected",
             !wouldBlock("bad.example.com", "news.example.org"));

    QJsonObject result;
    result.insert(QStringLiteral("checks"), checks);
    result.insert(QStringLiteral("failed"), failed);
    const QByteArray line = QJsonDocument(result).toJson(QJsonDocument::Compact);
    std::fprintf(stdout, "ADBLOCK_QT_RESULT %s\n", line.constData());
    std::fflush(stdout);
    return failed == 0 ? 0 : 1;
}
