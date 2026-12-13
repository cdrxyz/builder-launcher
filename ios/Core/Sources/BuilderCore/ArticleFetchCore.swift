import Foundation

/// BPC-style article fetch strategies, mirroring `website/public/web/reads.js`
/// (`SITE_STRATEGIES`) and `app/.../read/Reads.kt`. Native clients fetch article
/// HTML from their own residential IP — where crawler-UA and social-referer
/// tricks work best — then POST the HTML to the Worker's `/api/articles/extract`
/// for shared extraction and block/paywall classification.
///
/// Adapted from Bypass Paywalls Clean (gitlab.com/magnolia1234). Keep this table
/// in sync with reads.js when the rule set changes.
public enum ArticleFetchCore {
    public static let appUserAgent = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 BuilderLauncher"
    public static let googlebotUserAgent = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
    public static let bingbotUserAgent = "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)"
    public static let socialCrawlerUserAgent = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"

    public struct SiteStrategy: Equatable, Sendable {
        public let ua: String
        public let referer: String
        public init(ua: String = "", referer: String = "") {
            self.ua = ua
            self.referer = referer
        }
    }

    public struct FetchAttempt: Equatable, Sendable {
        public let url: String
        public let userAgent: String
        public let referer: String
        public init(url: String, userAgent: String, referer: String = "") {
            self.url = url
            self.userAgent = userAgent
            self.referer = referer
        }
    }

    private struct RuleGroup {
        let ua: String
        let referer: String
        let hosts: [String]
    }

    private static let groups: [RuleGroup] = [
        RuleGroup(ua: "", referer: "https://www.facebook.com/", hosts: [
            "fd.nl", "intrafish.com", "law.com", "rechargenews.com", "sloanreview.mit.edu", "tradewindsnews.com",
            "upstreamonline.com",
        ]),
        RuleGroup(ua: "", referer: "https://www.google.com/", hosts: [
            "investorschronicle.co.uk", "lecho.be", "statista.com", "the-tls.co.uk", "tijd.be",
        ]),
        RuleGroup(ua: "", referer: "https://t.co/", hosts: [
            "law360.com",
        ]),
        RuleGroup(ua: bingbotUserAgent, referer: "", hosts: [
            "haaretz.co.il", "haaretz.com", "nzherald.co.nz", "stratfor.com", "themarker.com",
        ]),
        RuleGroup(ua: googlebotUserAgent, referer: "", hosts: [
            "aamulehti.fi", "abc.es", "abendblatt.de", "adelaidenow.com.au", "aftonbladet.se", "aisnenouvelle.fr",
            "ara.cat", "arabalears.cat", "arvopaperi.fi", "azcentral.com", "barrons.com", "berlingske.dk",
            "blogfolha.uol.com.br", "bnn.de", "bonappetit.com", "braunschweiger-zeitung.de", "cairnspost.com.au",
            "cincinnati.com", "codesports.com.au", "courier-journal.com", "couriermail.com.au", "courrier-picard.fr",
            "dailytelegraph.com.au", "dallasnews.com", "detroitnews.com", "deutsche-wirtschafts-nachrichten.de",
            "df.cl", "di.se", "dn.se", "economictimes.com", "economictimes.indiatimes.com", "editorialedomani.it",
            "elmercurio.com", "euobserver.com", "eurekareport.com.au", "fnlondon.com", "folha.uol.com.br", "freep.com",
            "ft.com", "geelongadvertiser.com.au", "goldcoastbulletin.com.au", "gq.com", "handelsblatt.com",
            "heraldsun.com.au", "hilltimes.com", "hs.fi", "iltalehti.fi", "indystar.com", "intelligentinvestor.com.au",
            "jsonline.com", "kauppalehti.fi", "lalibre.be", "lardennais.fr", "lavoixdunord.fr",
            "lenouveleconomiste.fr", "leparisien.fr", "lesoir.be", "lest-eclair.fr", "liberation-champagne.fr",
            "lunion.fr", "mainichi.jp", "marmai.fi", "mediuutiset.fi", "mikrobitti.fi", "morgenpost.de",
            "nationalreview.com", "newleftreview.org", "newyorker.com", "nordeclair.fr", "nordlittoral.fr",
            "northjersey.com", "nouvelobs.com", "nrz.de", "ntnews.com.au", "nzz.ch", "otz.de", "paris-normandie.fr",
            "piqd.de", "quora.com", "rhein-zeitung.de", "rheinpfalz.de", "statesman.com", "sudinfo.be",
            "talouselama.fi", "tekniikkatalous.fi", "telerama.fr", "tennessean.com", "theaustralian.com.au",
            "thechronicle.com.au", "thelawyersdaily.ca", "themarket.ch", "themercury.com.au", "thetimes.co.uk",
            "thueringer-allgemeine.de", "timesofindia.com", "timesofindia.indiatimes.com", "tivi.fi", "tlz.de",
            "townsvillebulletin.com.au", "usatoday.com", "usinenouvelle.com", "uusisuomi.fi", "vanityfair.com",
            "vogue.com", "voguebusiness.com", "waz.de", "weeklytimesnow.com.au", "westfalen-blatt.de", "wired.com",
            "wn.de", "worldpoliticsreview.com", "wp.de", "wr.de", "wsj.com", "wz.de", "zeit.de",
        ]),
    ]

    /// Strategies for a page URL: exact host or subdomain match, never a lookalike.
    public static func strategies(for pageUrl: String) -> [SiteStrategy] {
        guard let host = URL(string: pageUrl)?.host?.lowercased(), !host.isEmpty else { return [] }
        var out: [SiteStrategy] = []
        for group in groups where group.hosts.contains(where: { host == $0 || host.hasSuffix(".\($0)") }) {
            out.append(SiteStrategy(ua: group.ua, referer: group.referer))
        }
        return out
    }

    /// Live attempt queue: the page as itself, then each site strategy, then the
    /// social crawler. Deduped by (url, ua, referer). AMP copies discovered during
    /// fetching are appended by the caller. Archives stay server-side.
    public static func attemptQueue(for pageUrl: String) -> [FetchAttempt] {
        var queue: [FetchAttempt] = [FetchAttempt(url: pageUrl, userAgent: appUserAgent)]
        for strategy in strategies(for: pageUrl) {
            queue.append(FetchAttempt(
                url: pageUrl,
                userAgent: strategy.ua.isEmpty ? appUserAgent : strategy.ua,
                referer: strategy.referer
            ))
        }
        queue.append(FetchAttempt(url: pageUrl, userAgent: socialCrawlerUserAgent))
        var seen = Set<String>()
        return queue.filter { attempt in
            let key = "\(attempt.url)|\(attempt.userAgent)|\(attempt.referer)"
            if seen.contains(key) { return false }
            seen.insert(key)
            return true
        }
    }
}
