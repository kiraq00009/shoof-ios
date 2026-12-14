import UIKit

/// «Check the account»: what works on this subscription and what the provider refuses — server reply, account days and lines,
/// content counts, one channel and one film started (one line at a time, never while the player or a download holds it).
final class DoctorVC: UITableViewController {
    private struct R { let state: Int; let title: String; let main: String; let sub: String }   // state: 0 good, 1 warning, 2 bad
    private var parts: [(name: String, rows: [R], tiles: [(String, String)])] = []
    private var running = false
    private let head = UIView()
    private let ring = UILabel(), sumT = UILabel(), sumS = UILabel()
    private let spin = UIActivityIndicatorView(style: .large)
    init() { super.init(style: .insetGrouped) }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        navigationItem.title = L.t("doc_t")
        tableView.backgroundColor = Theme.bg; tableView.separatorColor = Theme.line
        navigationItem.rightBarButtonItem = UIBarButtonItem(image: UIImage(systemName: "arrow.clockwise"), primaryAction: UIAction { [weak self] _ in self?.run() })
        ring.font = Theme.font(22, .heavy); ring.textAlignment = .center; ring.layer.cornerRadius = 32; ring.clipsToBounds = true; ring.layer.borderWidth = 4
        sumT.font = Theme.font(18, .bold); sumT.textColor = Theme.tx; sumT.numberOfLines = 0
        sumS.font = Theme.font(13); sumS.textColor = Theme.tx2; sumS.numberOfLines = 0
        spin.color = Theme.acc
        run()
    }
    private func layoutHead(_ views: [UIView]) {
        head.subviews.forEach { $0.removeFromSuperview() }
        let st = UIStackView(arrangedSubviews: views); st.spacing = 16; st.alignment = .center
        st.translatesAutoresizingMaskIntoConstraints = false; head.addSubview(st)
        let w = tableView.bounds.width > 0 ? tableView.bounds.width : UIScreen.main.bounds.width
        NSLayoutConstraint.activate([st.leadingAnchor.constraint(equalTo: head.leadingAnchor, constant: 22), st.trailingAnchor.constraint(equalTo: head.trailingAnchor, constant: -22),
                                     st.topAnchor.constraint(equalTo: head.topAnchor, constant: 18), st.bottomAnchor.constraint(equalTo: head.bottomAnchor, constant: -8)])
        let h = head.systemLayoutSizeFitting(CGSize(width: w, height: 0), withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel).height
        head.frame = CGRect(x: 0, y: 0, width: w, height: max(h, 90))
        tableView.tableHeaderView = head
    }
    private func run() {
        if running { return }
        if presentedViewController is PlayerVC || LivePreview.active { Toast.show(L.t("doc_skipped")); return }
        running = true; parts = []; tableView.reloadData()
        sumT.text = L.t("doc_now"); sumS.text = L.t("doc_wait")
        spin.startAnimating()
        let txt = UIStackView(arrangedSubviews: [sumT, sumS]); txt.axis = .vertical; txt.spacing = 3
        layoutHead([spin, txt])
        Dl.shared.hold()                              // the check starts a channel and a film: the line must be free
        Api.call("/api/doctor", retry: false) { [weak self] st, j in
            Dl.shared.release()
            guard let s = self else { return }
            s.running = false; s.spin.stopAnimating()
            if st != 200 { s.sumT.text = Accounts.errorText(j); s.sumS.text = nil; s.layoutHead([txt]); return }
            let list = (j["kind"] as? String) == "merge" ? ((j["parts"] as? [[String: Any]]) ?? []) : [j]
            s.parts = list.map { p in (p["name"] as? String ?? "", s.rows(p), s.tiles(p)) }
            let all = s.parts.flatMap { $0.rows }, good = all.filter { $0.state == 0 }.count, bad = all.count - good
            let tone = bad == 0 ? Theme.acc : all.contains { $0.state == 2 } ? UIColor(red: 0.92, green: 0.3, blue: 0.28, alpha: 1) : UIColor(red: 0.95, green: 0.75, blue: 0.2, alpha: 1)
            s.ring.text = "\(good)/\(all.count)"; s.ring.textColor = tone; s.ring.layer.borderColor = tone.cgColor
            s.ring.widthAnchor.constraint(equalToConstant: 64).isActive = true; s.ring.heightAnchor.constraint(equalToConstant: 64).isActive = true
            s.sumT.text = bad == 0 ? L.t("doc_all_ok") : L.t("doc_issues", ["n": "\(bad)"])
            let f = DateFormatter(); f.timeStyle = .short; f.locale = Locale(identifier: L.lang)
            s.sumS.text = L.t("doc_score", ["a": "\(good)", "b": "\(all.count)"]) + " · " + f.string(from: Date())
            s.layoutHead([s.ring, txt])
            s.tableView.reloadData()
            UINotificationFeedbackGenerator().notificationOccurred(bad == 0 ? .success : .warning)
        }
    }
    private func secs(_ ms: Double) -> String { String(format: "%.1f", ms / 1000) }
    private func tiles(_ p: [String: Any]) -> [(String, String)] {
        let c = p["checks"] as? [String: Any] ?? [:]
        var out: [(String, String)] = []
        func ms(_ k: String) -> Double? { let o = c[k] as? [String: Any]; return (o?["ok"] as? Bool) == true ? (o?["ms"] as? NSNumber)?.doubleValue : nil }
        if let m = ms("server") { out.append((L.t("doc_k_reply"), secs(m) + " " + L.t("doc_u_s"))) }
        if let m = ms("live") { out.append((L.t("doc_k_live"), secs(m) + " " + L.t("doc_u_s"))) }
        if let m = ms("vod") { out.append((L.t("doc_k_vod"), secs(m) + " " + L.t("doc_u_s"))) }
        let mb = ((c["vod"] as? [String: Any])?["mbps"] as? NSNumber) ?? ((c["live"] as? [String: Any])?["mbps"] as? NSNumber)
        if let mb = mb { out.append((L.t("doc_k_speed"), "\(mb) " + L.t("doc_u_mb"))) }
        return out
    }
    private func rows(_ p: [String: Any]) -> [R] {
        let c = p["checks"] as? [String: Any] ?? [:]
        var out: [R] = []
        if let sv = c["server"] as? [String: Any] {
            if (sv["ok"] as? Bool) == true {
                let m = (sv["ms"] as? NSNumber)?.doubleValue ?? 0
                out.append(R(state: m > 4000 ? 1 : 0, title: L.t("doc_server"), main: L.t("doc_reply", ["s": secs(m)]), sub: m > 4000 ? L.t("doc_slow") : ""))
            } else { out.append(R(state: 2, title: L.t("doc_server"), main: L.t("doc_noreply"), sub: "")); return out }
        }
        if let a = p["account"] as? [String: Any] {
            var bits: [String] = []
            let stx = (a["status"] as? String ?? "").lowercased()
            var state = 0
            if let e = (a["exp"] as? NSNumber)?.doubleValue {
                let d = Int(ceil((e - Date().timeIntervalSince1970 * 1000) / 864e5))
                if d < 0 { bits.append(L.t("doc_expired")); state = 2 } else { bits.append(L.t("doc_days", ["n": "\(d)"])); if d < 4 { state = 1 } }
            } else { bits.append(L.t("doc_noexp")) }
            if stx == "active" || stx.isEmpty { bits.insert(L.t("doc_active"), at: 0) } else { bits.insert(a["status"] as? String ?? "", at: 0); state = 2 }
            if (a["trial"] as? NSNumber)?.intValue == 1 || (a["trial"] as? Bool) == true { bits.append(L.t("doc_trial")) }
            var sub = ""
            if let m = (a["max"] as? NSNumber)?.intValue, m > 0 {
                let u = (a["active"] as? NSNumber)?.intValue ?? 0
                sub = L.t("doc_conns", ["a": "\(u)", "m": "\(m)"]) + (u >= m ? " · " + L.t("doc_full") : "")
                if u >= m { state = max(state, 1) }
            }
            out.append(R(state: state, title: L.t("doc_acc"), main: bits.joined(separator: " · "), sub: sub))
        }
        var cnt: [String] = []
        if let n = (p["live"] as? NSNumber)?.intValue { cnt.append(L.t("live") + " \(n)") }
        if let n = (p["vod"] as? NSNumber)?.intValue { cnt.append(L.t("movies") + " \(n)") }
        if let n = (p["series"] as? NSNumber)?.intValue { cnt.append(L.t("series") + " \(n)") }
        if !cnt.isEmpty { out.append(R(state: 0, title: L.t("doc_content"), main: cnt.joined(separator: " · "), sub: "")) }
        for (k, t, refused) in [("live", L.t("live"), "doc_ref_live"), ("vod", L.t("movies"), "doc_ref_vod")] {
            guard let o = c[k] as? [String: Any] else { continue }
            if (o["ok"] as? Bool) == true {
                let m = (o["ms"] as? NSNumber)?.doubleValue ?? 0
                var sub = ""
                if let mb = (o["mbps"] as? NSNumber)?.doubleValue { sub = L.t("doc_speed", ["n": "\(mb)"]) + " · " + L.t(mb >= 25 ? "doc_sp_4k" : mb >= 6 ? "doc_sp_hd" : "doc_sp_low") }
                out.append(R(state: (o["mbps"] as? NSNumber).map { $0.doubleValue < 6 ? 1 : 0 } ?? 0, title: L.t("doc_play") + " · " + t, main: L.t("doc_ok") + " · " + L.t("doc_start", ["s": secs(m)]), sub: sub))
            } else {
                let why = o["why"] as? String ?? ""
                let main = why == "busy" ? L.t("doc_busy") : why == "http" ? L.t("doc_http", ["s": "\(o["code"] ?? "")"]) : L.t(refused)
                out.append(R(state: why == "busy" ? 1 : 2, title: L.t("doc_play") + " · " + t, main: main,
                             sub: (o["tried"] as? NSNumber).map { L.t("doc_tried", ["n": "\($0)"]) } ?? ""))
            }
        }
        return out
    }

    override func numberOfSections(in t: UITableView) -> Int { parts.count }
    override func tableView(_ t: UITableView, titleForHeaderInSection s: Int) -> String? { parts.count > 1 ? parts[s].name : L.t("doc_details") }
    override func tableView(_ t: UITableView, numberOfRowsInSection s: Int) -> Int { parts[s].rows.count + (parts[s].tiles.isEmpty ? 0 : 1) }
    override func tableView(_ t: UITableView, cellForRowAt ip: IndexPath) -> UITableViewCell {
        let c = UITableViewCell(style: .subtitle, reuseIdentifier: nil)
        c.backgroundColor = Theme.s1; c.selectionStyle = .none
        let P = parts[ip.section]
        if !P.tiles.isEmpty && ip.row == 0 {          // the numbers first: reply, channel start, film start, speed
            let row = UIStackView(); row.distribution = .fillEqually; row.spacing = 8
            for (k, v) in P.tiles {
                let vl = UILabel(); vl.text = v; vl.font = Theme.font(16, .heavy); vl.textColor = Theme.acc; vl.textAlignment = .center; vl.adjustsFontSizeToFitWidth = true
                let kl = UILabel(); kl.text = k; kl.font = Theme.font(11, .medium); kl.textColor = Theme.tx3; kl.textAlignment = .center; kl.adjustsFontSizeToFitWidth = true
                let col = UIStackView(arrangedSubviews: [vl, kl]); col.axis = .vertical; col.spacing = 2
                row.addArrangedSubview(col)
            }
            row.translatesAutoresizingMaskIntoConstraints = false; c.contentView.addSubview(row)
            NSLayoutConstraint.activate([row.topAnchor.constraint(equalTo: c.contentView.topAnchor, constant: 14), row.bottomAnchor.constraint(equalTo: c.contentView.bottomAnchor, constant: -14),
                                         row.leadingAnchor.constraint(equalTo: c.contentView.leadingAnchor, constant: 12), row.trailingAnchor.constraint(equalTo: c.contentView.trailingAnchor, constant: -12)])
            return c
        }
        let r = P.rows[ip.row - (P.tiles.isEmpty ? 0 : 1)]
        let col = [Theme.acc, UIColor(red: 0.95, green: 0.75, blue: 0.2, alpha: 1), UIColor(red: 0.92, green: 0.3, blue: 0.28, alpha: 1)][r.state]
        c.imageView?.image = UIImage(systemName: ["checkmark.circle.fill", "exclamationmark.triangle.fill", "xmark.octagon.fill"][r.state]); c.imageView?.tintColor = col
        c.textLabel?.text = r.title; c.textLabel?.font = Theme.font(15, .bold); c.textLabel?.textColor = Theme.tx
        c.detailTextLabel?.text = r.sub.isEmpty ? r.main : r.main + "\n" + r.sub
        c.detailTextLabel?.numberOfLines = 0; c.detailTextLabel?.font = Theme.font(13); c.detailTextLabel?.textColor = Theme.tx2
        return c
    }
}
