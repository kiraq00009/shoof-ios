import UIKit

/// Films and episodes kept on the phone to watch without internet.
/// One file at a time (most accounts allow one stream), carried on by iOS in the background,
/// and held while the player is open so it never takes the stream the viewer needs.
/// Entry: {key, type: vod|ep, id, x, n, sub, i, show, se, e, t, url, ua, file, size, got, st: q|run|done|err, at}
final class Dl: NSObject, URLSessionDownloadDelegate {
    static let shared = Dl()
    static let changed = Notification.Name("shoofDl")
    private(set) var list: [[String: Any]] = UserDefaults.standard.array(forKey: "dl") as? [[String: Any]] ?? []
    private var task: URLSessionDownloadTask?
    private var taskKey: String?
    private var held = false
    private var resume: [String: Data] = [:]
    var backgroundDone: (() -> Void)?

    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.background(withIdentifier: "app.shoof.ios.dl")
        c.isDiscretionary = false; c.sessionSendsLaunchEvents = true
        c.timeoutIntervalForRequest = 60
        return URLSession(configuration: c, delegate: self, delegateQueue: .main)
    }()

    static var dir: URL {
        let d = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("dl", isDirectory: true)
        if !FileManager.default.fileExists(atPath: d.path) {
            try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
            var u = d; var v = URLResourceValues(); v.isExcludedFromBackup = true; try? u.setResourceValues(v)
        }
        return d
    }
    private func save() { UserDefaults.standard.set(list, forKey: "dl"); NotificationCenter.default.post(name: Dl.changed, object: nil) }
    private func idx(_ key: String) -> Int? { list.firstIndex { ($0["key"] as? String) == key } }
    func entry(_ key: String) -> [String: Any]? { idx(key).map { list[$0] } }
    func done(_ key: String) -> [String: Any]? {
        guard let e = entry(key), (e["st"] as? String) == "done", let f = e["file"] as? String else { return nil }
        return FileManager.default.fileExists(atPath: Dl.dir.appendingPathComponent(f).path) ? e : nil
    }
    var pending: Int { list.filter { ["q", "run"].contains($0["st"] as? String ?? "") }.count }
    var doneCount: Int { list.filter { ($0["st"] as? String) == "done" }.count }
    func fileURL(_ e: [String: Any]) -> URL { Dl.dir.appendingPathComponent(e["file"] as? String ?? "x") }
    private func set(_ key: String, _ f: (inout [String: Any]) -> Void) { if let k = idx(key) { f(&list[k]); save() } }

    /* ── adding ── */
    func film(_ it: Item) {
        add(["key": "vod:" + it.id, "type": "vod", "id": it.id, "x": it.x, "n": it.n, "sub": it.y, "i": it.i]) { _ in }
    }
    func episode(_ sh: Item, _ e: [String: Any], quiet: Bool = false, done: @escaping (Bool) -> Void = { _ in }) {
        let id = "\(e["id"] ?? "")"
        add(["key": "ep:" + id, "type": "ep", "id": id, "x": e["x"] ?? "", "n": sh.n, "sub": Play.epLabel(e), "i": sh.i, "show": sh.dict,
             "se": e["se"] ?? 0, "e": e["e"] ?? 0, "t": e["t"] ?? ""], quiet: quiet, done: done)
    }
    /// queues the episodes not kept yet, quietly, one after another; tells back how many went in
    func queueEps(_ sh: Item, _ eps: [[String: Any]], done: @escaping (Int) -> Void) {
        let fresh = eps.filter { e in
            if "\(e["x"] ?? "")".lowercased() == "m3u8" { return false }
            guard let d = entry("ep:\(e["id"] ?? "")") else { return true }
            return (d["st"] as? String) == "err"
        }
        var n = 0
        func next(_ i: Int) {
            if i >= fresh.count { done(n); return }
            episode(sh, fresh[i], quiet: true) { ok in if ok { n += 1 }; next(i + 1) }
        }
        next(0)
    }
    func season(_ sh: Item, _ eps: [[String: Any]]) {
        let fresh = eps.filter { entry("ep:\($0["id"] ?? "")") == nil }
        if fresh.isEmpty { Toast.show(L.t("dl_season_have")); return }
        Toast.show(L.t("dl_season_q", ["n": "\(fresh.count)"]))
        func next(_ i: Int) { if i < fresh.count { episode(sh, fresh[i]) { _ in next(i + 1) } } }
        next(0)
    }
    /// asks the engine for the file's address, then queues it
    private func add(_ e0: [String: Any], quiet: Bool = false, done: @escaping (Bool) -> Void) {
        let key = e0["key"] as? String ?? ""
        if let old = entry(key) { if (old["st"] as? String) != "err" { done(true); return }; list.removeAll { ($0["key"] as? String) == key } }
        let t = (e0["type"] as? String) == "vod" ? "vod" : "ep"
        Api.call("/api/play?type=\(t)&id=" + Api.q(e0["id"] as? String ?? "") + "&x=" + Api.q("\(e0["x"] ?? "")")) { [weak self] st, j in
            guard let s = self else { done(false); return }
            let url = ((j["alts"] as? [String])?.first).flatMap { $0.isEmpty ? nil : $0 } ?? (j["url"] as? String ?? "")
            if st != 200 || url.isEmpty { if !quiet { Toast.show(L.t("dl_fail")) }; done(false); return }
            if url.range(of: ".m3u8", options: .caseInsensitive) != nil { if !quiet { Toast.show(L.t("dl_hls")) }; done(false); return }
            // queued meanwhile by another tap
            if let now = s.entry(key), (now["st"] as? String) != "err" { done(true); return }
            s.list.removeAll { ($0["key"] as? String) == key }
            let ext = ["mp4", "mkv", "avi", "mov", "m4v", "ts", "webm"].first { url.lowercased().contains("." + $0) } ?? "mp4"
            var e = e0
            e["url"] = url; e["ua"] = j["ua"] as? String ?? ""; e["file"] = key.replacingOccurrences(of: ":", with: "_").replacingOccurrences(of: "~", with: "_") + "." + ext
            e["size"] = 0; e["got"] = 0; e["st"] = "q"; e["at"] = Date().timeIntervalSince1970
            s.list.append(e); s.save(); s.kick()
            done(true)
        }
    }

    /* ── running ── */
    func hold() {
        held = true
        guard let t = task, let k = taskKey else { return }
        t.cancel(byProducingResumeData: { [weak self] data in DispatchQueue.main.async { if let d = data { self?.resume[k] = d }; self?.set(k) { $0["st"] = "q" } } })
        task = nil; taskKey = nil
    }
    func release() { held = false; kick() }
    func kick() {
        if held || task != nil { return }
        guard let e = list.first(where: { ($0["st"] as? String) == "run" }) ?? list.first(where: { ($0["st"] as? String) == "q" }),
              let key = e["key"] as? String, let raw = URL(string: e["url"] as? String ?? "") else { return }
        let t: URLSessionDownloadTask
        if let d = resume.removeValue(forKey: key) { t = session.downloadTask(withResumeData: d) }
        else {
            var rq = URLRequest(url: SchemeHandler.relayed(raw))      // the temporary relay, as for playback
            rq.setValue((e["ua"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "VLC/3.0.20 LibVLC/3.0.20", forHTTPHeaderField: "User-Agent")
            t = session.downloadTask(with: rq)
        }
        t.taskDescription = key
        task = t; taskKey = key
        set(key) { $0["st"] = "run" }
        t.resume()
    }
    func retry(_ key: String) { set(key) { $0["st"] = "q" }; kick() }
    func remove(_ key: String) {
        if taskKey == key { task?.cancel(); task = nil; taskKey = nil }
        if let e = entry(key) { try? FileManager.default.removeItem(at: fileURL(e)) }
        resume[key] = nil
        list.removeAll { ($0["key"] as? String) == key }
        save(); kick()
    }

    /* ── what the system reports ── */
    func urlSession(_ s: URLSession, downloadTask t: URLSessionDownloadTask, didWriteData w: Int64, totalBytesWritten got: Int64, totalBytesExpectedToWrite size: Int64) {
        guard let k = t.taskDescription, let i = idx(k) else { return }
        list[i]["got"] = got; if size > 0 { list[i]["size"] = size }
        let now = Date().timeIntervalSince1970
        if now - lastPost > 0.7 { lastPost = now; NotificationCenter.default.post(name: Dl.changed, object: nil) }
    }
    private var lastPost: TimeInterval = 0
    func urlSession(_ s: URLSession, downloadTask t: URLSessionDownloadTask, didFinishDownloadingTo loc: URL) {
        guard let k = t.taskDescription, let i = idx(k) else { return }
        let code = (t.response as? HTTPURLResponse)?.statusCode ?? 0
        let type = (t.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type") ?? ""
        if !(200...299).contains(code) || type.contains("text/html") || type.contains("json") { list[i]["st"] = "err"; return }
        let dst = fileURL(list[i])
        try? FileManager.default.removeItem(at: dst)
        do { try FileManager.default.moveItem(at: loc, to: dst); list[i]["st"] = "done"
            let sz = (try? FileManager.default.attributesOfItem(atPath: dst.path)[.size] as? NSNumber)?.int64Value ?? 0
            list[i]["size"] = sz; list[i]["got"] = sz
        } catch { list[i]["st"] = "err" }
    }
    func urlSession(_ s: URLSession, task t: URLSessionTask, didCompleteWithError err: Error?) {
        guard let k = t.taskDescription else { return }
        if taskKey == k { task = nil; taskKey = nil }
        if let err = err as NSError? {
            if err.code == NSURLErrorCancelled { save(); return }      // held or removed
            if let d = err.userInfo[NSURLSessionDownloadTaskResumeData] as? Data { resume[k] = d }
            set(k) { $0["st"] = "err" }
            return                                                       // the line is gone: wait for the user to retry
        }
        save()
        if let e = entry(k), (e["st"] as? String) == "done", pending == 0 { Toast.show(L.t("off_done", ["n": ((e["n"] as? String ?? "") + " " + (e["sub"] as? String ?? "")).trimmingCharacters(in: .whitespaces)])) }
        kick()
    }
    func urlSessionDidFinishEvents(forBackgroundURLSession s: URLSession) { backgroundDone?(); backgroundDone = nil }
    /// after a restart: pick up the system's tasks still running for us, and go on with the queue
    func wake() {
        session.getAllTasks { [weak self] ts in
            DispatchQueue.main.async {
                guard let s = self else { return }
                if let t = ts.first as? URLSessionDownloadTask, t.state == .running { s.task = t; s.taskKey = t.taskDescription }
                else { for i in s.list.indices where (s.list[i]["st"] as? String) == "run" { s.list[i]["st"] = "q" }; s.save(); s.kick() }
            }
        }
    }
    static func sizeText(_ b: Int64) -> String {
        b >= 1 << 30 ? String(format: "%.2f GB", Double(b) / 1073741824) : b >= 1 << 20 ? String(format: "%.0f MB", Double(b) / 1048576) : String(format: "%.0f KB", Double(b) / 1024)
    }
}

/* ═══════════ «my downloads»: the shows that download themselves, then what is kept on the phone ═══════════ */
final class DlVC: UITableViewController {
    private var rows: [[String: Any]] = []
    private var auto: [Item] = []
    private let state = StateView()
    init() { super.init(style: .insetGrouped) }
    required init?(coder: NSCoder) { fatalError() }
    override func viewDidLoad() {
        super.viewDidLoad()
        navigationItem.title = L.t("off_t")
        tableView.backgroundColor = Theme.bg; tableView.separatorColor = Theme.line
        NotificationCenter.default.addObserver(self, selector: #selector(reload), name: Dl.changed, object: nil)
        reload()
    }
    override func viewWillAppear(_ animated: Bool) { super.viewWillAppear(animated); reload() }
    @objc private func reload() {
        rows = Dl.shared.list.sorted { (($0["at"] as? NSNumber)?.doubleValue ?? 0) > (($1["at"] as? NSNumber)?.doubleValue ?? 0) }
        auto = Sdl.shows()
        tableView.reloadData()
        if rows.isEmpty && auto.isEmpty { state.empty(L.t("dl_none")); tableView.backgroundView = state } else { tableView.backgroundView = nil }
    }
    private var empty: Bool { rows.isEmpty && auto.isEmpty }
    override func numberOfSections(in t: UITableView) -> Int { empty ? 0 : 2 }
    override func tableView(_ t: UITableView, numberOfRowsInSection s: Int) -> Int {
        if empty { return 0 }
        return s == 0 ? max(1, auto.count) : max(1, rows.count)
    }
    override func tableView(_ t: UITableView, titleForHeaderInSection s: Int) -> String? {
        if empty { return nil }
        return s == 0 ? L.t("sdl_t") : L.t("off_t")
    }
    override func tableView(_ t: UITableView, titleForFooterInSection s: Int) -> String? { s == 1 && Dl.shared.pending > 0 ? L.t("dl_one") : nil }
    private func note(_ s: String) -> UITableViewCell {
        let c = UITableViewCell(style: .default, reuseIdentifier: nil)
        c.backgroundColor = Theme.s1; c.selectionStyle = .none
        c.textLabel?.text = s; c.textLabel?.textColor = Theme.tx3; c.textLabel?.font = Theme.font(13); c.textLabel?.numberOfLines = 0
        return c
    }
    override func tableView(_ t: UITableView, cellForRowAt ip: IndexPath) -> UITableViewCell {
        if ip.section == 0 {
            guard ip.row < auto.count else { return note(L.t("sdl_none")) }
            let sh = auto[ip.row]
            let c = UITableViewCell(style: .subtitle, reuseIdentifier: nil)
            c.backgroundColor = Theme.s1
            c.textLabel?.text = sh.n; c.textLabel?.textColor = Theme.tx; c.textLabel?.font = Theme.font(15, .semibold); c.textLabel?.numberOfLines = 1
            c.detailTextLabel?.text = L.t("sdl_keep"); c.detailTextLabel?.textColor = Theme.acc; c.detailTextLabel?.numberOfLines = 1
            c.imageView?.image = Ph.poster(sh.n, size: CGSize(width: 40, height: 60))
            c.imageView?.contentMode = .scaleAspectFill; c.imageView?.clipsToBounds = true; c.imageView?.layer.cornerRadius = 6
            if let iv = c.imageView { Img.shared.load(sh.i, into: iv, placeholder: iv.image) }
            let stop = pill(L.t("sdl_stop"), icon: nil, filled: false)
            stop.titleLabel?.font = Theme.font(13, .bold)
            stop.contentEdgeInsets = UIEdgeInsets(top: 7, left: 10, bottom: 7, right: 10)
            stop.accessibilityIdentifier = "sdl.stop"
            stop.addAction(UIAction { [weak self] _ in Sdl.set(sh, false); Toast.show(L.t("sdl_off")); self?.reload() }, for: .touchUpInside)
            stop.sizeToFit()
            c.accessoryView = stop
            return c
        }
        guard ip.row < rows.count else { return note(L.t("dl_none")) }
        let e = rows[ip.row]
        let c = UITableViewCell(style: .subtitle, reuseIdentifier: nil)
        c.backgroundColor = Theme.s1
        c.textLabel?.text = ((e["n"] as? String ?? "") + "  " + (e["sub"] as? String ?? "")).trimmingCharacters(in: .whitespaces)
        c.textLabel?.textColor = Theme.tx; c.textLabel?.font = Theme.font(15, .semibold); c.textLabel?.numberOfLines = 2
        let size = (e["size"] as? NSNumber)?.int64Value ?? 0, got = (e["got"] as? NSNumber)?.int64Value ?? 0
        let st = e["st"] as? String ?? ""
        switch st {
        case "done": c.detailTextLabel?.text = "▶  " + L.t("dl_have") + " · " + Dl.sizeText(size); c.detailTextLabel?.textColor = Theme.acc
        case "run": c.detailTextLabel?.text = size > 0 ? "\(got * 100 / size)% · \(Dl.sizeText(got)) / \(Dl.sizeText(size))" : Dl.sizeText(got); c.detailTextLabel?.textColor = Theme.tx2
        case "err": c.detailTextLabel?.text = "⟳  " + L.t("dl_err") + " · " + L.t("dl_retry"); c.detailTextLabel?.textColor = UIColor(red: 0.88, green: 0.38, blue: 0.31, alpha: 1)
        default: c.detailTextLabel?.text = L.t("dl_q"); c.detailTextLabel?.textColor = Theme.tx3
        }
        c.imageView?.image = Ph.poster(e["n"] as? String ?? "", size: CGSize(width: 40, height: 60))
        c.imageView?.contentMode = .scaleAspectFill; c.imageView?.clipsToBounds = true; c.imageView?.layer.cornerRadius = 6
        if let iv = c.imageView { Img.shared.load(e["i"] as? String ?? "", into: iv, placeholder: iv.image) }
        return c
    }
    override func tableView(_ t: UITableView, didSelectRowAt ip: IndexPath) {
        t.deselectRow(at: ip, animated: true)
        if ip.section == 0 {
            guard ip.row < auto.count else { return }
            openItem(auto[ip.row], from: self); return
        }
        guard ip.row < rows.count else { return }
        let e = rows[ip.row]
        switch e["st"] as? String ?? "" {
        case "done": Play.local(e)
        case "err": Dl.shared.retry(e["key"] as? String ?? "")
        default: Toast.show(L.t("off_busy"))
        }
    }
    override func tableView(_ t: UITableView, trailingSwipeActionsConfigurationForRowAt ip: IndexPath) -> UISwipeActionsConfiguration? {
        guard ip.section == 1, ip.row < rows.count else { return nil }
        let key = rows[ip.row]["key"] as? String ?? ""
        let a = UIContextualAction(style: .destructive, title: L.t("dl_del")) { _, _, ok in Dl.shared.remove(key); ok(true) }
        return UISwipeActionsConfiguration(actions: [a])
    }
}
