'use strict';
/* Fake Xtream provider for testing Shoof locally (dev only).
   node dev/mock.js            → 30 films
   MOCK_VOD=150000 node dev/mock.js → a huge library, to test catalog scale
   Test account lives in dev/README.md. Media: dev/make-media.sh */
const http = require('http'), fs = require('fs'), path = require('path');
const M = path.join(__dirname, 'media');
const PORT = 4901, BASE = 'http://127.0.0.1:' + PORT;
const USER = 'tester', PASS = 'test123';

const now = () => Math.floor(Date.now() / 1000);
const pic = i => BASE + '/img/p' + (i % 12) + '.jpg', back = i => BASE + '/img/b' + (i % 12) + '.jpg';

const liveCats = [['1', 'News'], ['2', 'Sports'], ['3', 'Kids'], ['4', 'Documentary'], ['5', 'Music'], ['6', 'Adult +18']];
const chNames = ['Demo News 24', 'World Report', 'Metro Live', 'Sport Arena 1', 'Sport Arena 2', 'Goal TV', 'Racing HD', 'Kids Planet', 'Toon Box',
    'Nature Lens', 'Deep Ocean', 'History Hub', 'Music Wave', 'Retro Hits', 'Arabic Beats', 'Space Channel', 'Weather Now', 'Court Side', 'Multi Audio Demo', 'Late Night'];
const live = chNames.map((n, i) => ({ num: i + 1, name: n, stream_type: 'live', stream_id: 100 + i, stream_icon: '',
    category_id: String([1, 1, 1, 2, 2, 2, 2, 3, 3, 4, 4, 4, 5, 5, 5, 4, 1, 2, 4, 6][i]), tv_archive: i % 4 === 0 ? 1 : 0, epg_channel_id: 'ch' + i }));

const vodCats = [['10', 'New Releases'], ['11', 'Drama'], ['12', 'Action'], ['13', 'Comedy'], ['14', 'Arabic Films'], ['15', 'Family']];
const vodNames = ['Northern Lights', 'Quiet Harbor', 'The Last Signal', 'Paper Moons', 'Desert Road', 'Glass City', 'Red Thread', 'Night Shift',
    'Salt & Iron', 'Echo Valley', 'Blue Hour', 'Copper Sky', 'The Long Table', 'Silent River', 'Old Market', 'Winter Garden',
    'ليالي المدينة', 'طريق الشمس', 'بيت الجدّة', 'آخر قطار', 'رسالة من بعيد', 'نجمة الصحراء', 'Iron Coast', 'Second Chance',
    'Lantern Street', 'The Archivist', 'Small Wonders', 'High Tide', 'Fault Lines', 'Midnight Bakery'];
const VOD_N = Number(process.env.MOCK_VOD || vodNames.length);
const vod = Array.from({ length: VOD_N }, (_, i) => i < vodNames.length ? vodNames[i] : vodNames[i % vodNames.length] + ' ' + (Math.floor(i / vodNames.length) + 1)).map((n, i) => ({ num: i + 1, name: n, stream_type: 'movie', stream_id: 500 + i, stream_icon: pic(i),
    rating: (5.5 + (i * 37 % 40) / 10).toFixed(1), added: String(now() - i * 86400 * 2), category_id: String(10 + (i % 6)), container_extension: i % 9 === 8 ? 'mkv' : 'mp4' }));

const serCats = [['20', 'Drama Series'], ['21', 'Crime'], ['22', 'Arabic Series'], ['23', 'Animation']];
const serNames = ['The Lighthouse Keepers', 'Borderline', 'Station Eleven Road', 'Family Ties of Basra Street', 'Cold Case Files', 'دروب', 'الحارة القديمة', 'Sky Pirates', 'The Firm Next Door', 'Little Robots'];
const series = serNames.map((n, i) => ({ num: i + 1, name: n, series_id: 900 + i, cover: back(i + 4), plot: 'A quiet story about people, places and second chances. Season after season the town changes, and so do they.',
    rating: (6 + (i * 13 % 35) / 10).toFixed(1), last_modified: String(now() - i * 86400 * 3), releaseDate: String(2015 + i % 10) + '-03-01', category_id: String(20 + (i % 4)) }));

function seriesInfo(id) {
    const i = Number(id) - 900, s = series[i];
    if (!s) return { info: {}, episodes: {} };
    const eps = {};
    for (let se = 1; se <= 2 + (i % 2); se++) eps[se] = Array.from({ length: 6 + (i % 4) }, (_, e) => ({
        id: String(9000 + i * 100 + se * 20 + e), episode_num: e + 1, title: s.name + ' S' + se + 'E' + (e + 1), container_extension: e === 1 ? 'mkv' : 'mp4',
        info: { duration: '00:4' + (e % 9) + ':00', plot: 'Episode ' + (e + 1) + ' — things get complicated.', movie_image: back(i + e) }
    }));
    return { info: { name: s.name, cover: s.cover, plot: s.plot, genre: 'Drama, Mystery', cast: 'A. Writer, B. Actor, C. Person', rating: s.rating, releaseDate: s.releaseDate, backdrop_path: [back(i)] }, episodes: eps };
}
function vodInfo(id) {
    const i = Number(id) - 500, v = vod[i];
    if (!v) return { info: {}, movie_data: {} };
    return { info: { name: v.name, movie_image: v.stream_icon, backdrop_path: [back(i)], plot: 'A film about the small decisions that change everything. Shot over one long summer.',
        genre: ['Drama', 'Action', 'Comedy', 'Thriller'][i % 4], cast: 'First Actor, Second Actor', director: 'Some Director', releasedate: String(2010 + i % 15) + '-05-01',
        duration: '01:' + (30 + i % 29) + ':00', rating: v.rating }, movie_data: { stream_id: v.stream_id, name: v.name, container_extension: v.container_extension } };
}
function epg(id) {
    const t0 = Math.floor(Date.now() / 3600000) * 3600;
    const titles = ['Morning Edition', 'Live Coverage', 'The Debate', 'Highlights', 'Late Show', 'Documentary Hour'];
    return { epg_listings: [0, 1, 2, 3].map(k => ({ title: Buffer.from(titles[(Number(id) + k) % 6]).toString('base64'), description: Buffer.from('Program description.').toString('base64'),
        start_timestamp: String(t0 + k * 3600), stop_timestamp: String(t0 + (k + 1) * 3600) })) };
}
const segCount = fs.readdirSync(path.join(M, 'live')).filter(f => f.endsWith('.ts')).length;
function livePlaylist() {
    const seq = Math.floor(Date.now() / 2000);
    let s = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:' + seq + '\n';
    for (let k = 0; k < 5; k++) { const n = (seq + k) % segCount; s += '#EXTINF:2.0,\nseg/' + String(n).padStart(3, '0') + '.ts\n'; }
    return s;
}
function sendFile(req, res, fp, type) {
    fs.stat(fp, (e, st) => {
        if (e) { res.writeHead(404, { 'Content-Type': 'text/html' }); return res.end('<html>404</html>'); }
        const r = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
        if (r) {
            const a = r[1] ? Number(r[1]) : 0, b = r[2] ? Number(r[2]) : st.size - 1;
            res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${a}-${b}/${st.size}`, 'Content-Length': b - a + 1, 'Accept-Ranges': 'bytes' });
            return fs.createReadStream(fp, { start: a, end: b }).pipe(res);
        }
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes' });
        fs.createReadStream(fp).pipe(res);
    });
}
const cat = c => c.map(([id, n]) => ({ category_id: id, category_name: n, parent_id: 0 }));
http.createServer((req, res) => {
    const u = new URL(req.url, BASE), p = u.pathname, q = k => u.searchParams.get(k);
    const J = o => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (p === '/player_api.php') {
        if (q('username') !== USER || q('password') !== PASS) return J({ user_info: { auth: 0 } });
        const a = q('action'), c = q('category_id');
        const f = L => c ? L.filter(x => x.category_id === c) : L;
        if (!a) return J({ user_info: { username: USER, auth: 1, status: 'Active', exp_date: String(now() + 86400 * 120), is_trial: '0', active_cons: '0', max_connections: '1', allowed_output_formats: ['m3u8', 'ts'] }, server_info: { timezone: 'UTC' } });
        if (a === 'get_live_categories') return J(cat(liveCats));
        if (a === 'get_vod_categories') return J(cat(vodCats));
        if (a === 'get_series_categories') return J(cat(serCats));
        if (a === 'get_live_streams') return J(f(live));
        if (a === 'get_vod_streams') return J(f(vod));
        if (a === 'get_series') return J(f(series));
        if (a === 'get_vod_info') return J(vodInfo(q('vod_id')));
        if (a === 'get_series_info') return J(seriesInfo(q('series_id')));
        if (a === 'get_short_epg') return J(epg(q('stream_id')));
        return J([]);
    }
    if (p.startsWith('/img/')) return sendFile(req, res, path.join(M, 'img', path.basename(p)), 'image/jpeg');
    /* channel 118: 2 qualities, 2 audio tracks, Arabic subtitles (media/multi) */
    let mm = /^\/live\/([^/]+)\/([^/]+)\/118\.m3u8$/.exec(p);
    if (mm && mm[1] === USER && mm[2] === PASS) return sendFile(req, res, path.join(M, 'multi', 'master.m3u8'), 'application/vnd.apple.mpegurl');
    mm = /^\/live\/[^/]+\/[^/]+\/([\w.-]+\.(m3u8|ts|vtt))$/.exec(p);
    if (mm && !/^\d+\.m3u8$/.test(mm[1])) return sendFile(req, res, path.join(M, 'multi', mm[1]), mm[2] === 'ts' ? 'video/mp2t' : mm[2] === 'vtt' ? 'text/vtt' : 'application/vnd.apple.mpegurl');
    let m = /^\/live\/([^/]+)\/([^/]+)\/(\d+)\.m3u8$/.exec(p);
    if (m && m[1] === USER && m[2] === PASS) { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); return res.end(livePlaylist()); }
    m = /^\/live\/([^/]+)\/([^/]+)\/\d+\/seg\/(\d+)\.ts$/.exec(p) || /^\/live\/([^/]+)\/([^/]+)\/seg\/(\d+)\.ts$/.exec(p);
    if (m) return sendFile(req, res, path.join(M, 'live', 'seg' + m[3] + '.ts'), 'video/mp2t');
    m = /^\/(movie|series)\/([^/]+)\/([^/]+)\/\d+\.(mp4|mkv)$/.exec(p);
    if (m && m[2] === USER && m[3] === PASS) return m[4] === 'mkv' ? sendFile(req, res, path.join(M, 'subs.mkv'), 'video/x-matroska') : sendFile(req, res, path.join(M, 'movie.mp4'), 'video/mp4');   // subs.mkv: 2 audio + ar/en subtitles
    if (p === '/list.m3u') {
        let s = '#EXTM3U\n';
        live.forEach(c => { s += `#EXTINF:-1 tvg-logo="${c.stream_icon}" group-title="${liveCats.find(x => x[0] === c.category_id)[1]}",${c.name}\n${BASE}/live/${USER}/${PASS}/${c.stream_id}.m3u8\n`; });
        vod.slice(0, 8).forEach(v => { s += `#EXTINF:-1 tvg-logo="${v.stream_icon}" group-title="Movies",${v.name}\n${BASE}/movie/${USER}/${PASS}/${v.stream_id}.mp4\n`; });
        res.writeHead(200, { 'Content-Type': 'audio/x-mpegurl' }); return res.end(s);
    }
    res.writeHead(404, { 'Content-Type': 'text/html' }); res.end('<html>not found</html>');
}).listen(PORT, () => console.log('mock xtream on ' + BASE));
