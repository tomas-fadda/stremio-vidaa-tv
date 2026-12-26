// ═══════════════════════════════════════════════════════════
// Stream filter: hide streams this TV cannot play (opt-in)
// ═══════════════════════════════════════════════════════════
// Settings > Vidaa TV has three opt-in toggles, all off by default:
//   Hide AV1 Streams              AV1 is not hardware-decoded on most VIDAA chips
//   Hide Dolby Vision MP4 Streams DV in MP4 hangs or shows a black screen (MKV is fine)
//   Hide Cinema Recordings        CAM / Telesync / Telecine copies
// Extra words can be listed, comma-separated, in the localStorage key
// stremio_stream_hide_words (it travels with the settings-backup link);
// a stream whose label or file name contains one of them is hidden.
//
// The filter works on the DATA, not the DOM: Theater's meta_details model
// (chunk edit in patches/chunk-edits/main.chunk.js.json) and the shared
// stream reader (kernel/streams.js, used by Auto-Play and the lighter-stream
// finder) both pass the core's stream groups through filterGroups(), so the
// list, D-pad navigation and Auto-Play all see the same streams.
//
// Safety net: if the filter would hide EVERY stream of a title, nothing is
// hidden — an empty list with no explanation is worse than an unfiltered one.
//
// Official Stremio added a keyword "Filter Streams" setting to its own apps
// in November 2026; Theater 1.10.0 has no UI for it.
(function() {
    'use strict';

    var RT = window.__vidaaRuntime;
    var S = window.__vidaaStreams;
    var log = RT.logger('stream-filter');

    var KEY_AV1 = 'stremio_hide_av1_streams';
    var KEY_MP4_DV = 'stremio_hide_mp4_dv_streams';
    var KEY_CAM = 'stremio_hide_cam_streams';
    var KEY_WORDS = 'stremio_stream_hide_words';
    var KEY_PRIO_51 = 'stremio_prioritize_51_audio';
    var KEY_PRIO_DV = 'stremio_prioritize_dolby_vision';
    var RE_HDR = /\bhdr10\+?\b|\bhdr\b/;

    var RE_HD_AUDIO = /\btruehd\b|\bdts[\s._-]*hd\b|\bdts[\s._-]*x\b/;
    var RE_OPTICAL_51 = /\bddp\s*5[.\s]?1\b|\be[\s._-]*ac[\s._-]*3\b|\bdd\+?\s*5[.\s]?1\b|\bac[\s._-]*3\b|dolby\s*digital|\bdts\b/;
    var RE_AAC_51 = /\baac[\s._-]*5[.\s]?1\b/;
    var RE_STEREO = /\b2[.\s]?0\b|\bstereo\b|\baac[\s._-]*2[.\s]?0\b/;
    var RE_CACHED = /\[rd\+\]|\[tb\+\]|\[pm\+\]|\[ad\+\]|\bcached\b|\binstant\b/;

    function audio51Rank(t) {
        if (RE_HD_AUDIO.test(t)) return 2;
        if (RE_OPTICAL_51.test(t)) return 0;
        if (RE_AAC_51.test(t)) return 2;
        if (RE_STEREO.test(t)) return 3;
        return 1;
    }

    function dvRank(t) {
        var hasDv = RE_DV.test(t);
        if (hasDv && S && S.isMp4 && S.isMp4(t)) return 3;
        if (hasDv) return 0;
        if (RE_HDR.test(t)) return 1;
        return 2;
    }

    function streamPriorityKey(stream, r) {
        var t = textOf(stream);
        var cachedRank = RE_CACHED.test(t) ? 0 : 1;
        var aRank = r.prio51 ? audio51Rank(t) : 0;
        var dRank = r.prioDv ? dvRank(t) : 0;
        return cachedRank * 100 + aRank * 10 + dRank;
    }

    function sortByPreferences(list, r) {
        var indexed = [];
        for (var i = 0; i < list.length; i++) {
            indexed.push({ s: list[i], k: streamPriorityKey(list[i], r), i: i });
        }
        indexed.sort(function(a, b) {
            return (a.k - b.k) || (a.i - b.i);
        });
        var out = [];
        for (var j = 0; j < indexed.length; j++) out.push(indexed[j].s);
        return out;
    }

    window.__vidaaAudio51Score = function(text) {
        var r = audio51Rank(String(text || '').toLowerCase());
        if (r === 0) return 1.5;
        if (r === 1) return 0;
        return -1;
    };

    window.__vidaaDvScore = function(text) {
        var r = dvRank(String(text || '').toLowerCase());
        if (r === 0) return 1.5;
        if (r === 1) return 0.5;
        if (r === 3) return -2;
        return 0;
    };

    var RE_AV1 = /\bav1\b/;
    var RE_DV = /\bdv\b|dolby\s*vision|dovi/;
    var RE_CAM = /\b(hd)?cam(rip)?\b|\btelesync\b|\bhd-?ts\b|\btelecine\b|\bhd-?tc\b/;

    function words() {
        var raw = String(RT.store.get(KEY_WORDS, '') || '');
        var out = [];
        var parts = raw.split(',');
        for (var i = 0; i < parts.length; i++) {
            var w = parts[i].replace(/^\s+|\s+$/g, '').toLowerCase();
            if (w) out.push(w);
        }
        return out;
    }

    // The active rules, read once per filtering pass.
    function rules() {
        return {
            av1: RT.store.getBool(KEY_AV1, false),
            mp4dv: RT.store.getBool(KEY_MP4_DV, false),
            cam: RT.store.getBool(KEY_CAM, false),
            words: words(),
            prio51: RT.store.getBool(KEY_PRIO_51, false),
            prioDv: RT.store.getBool(KEY_PRIO_DV, false)
        };
    }

    function active(r) {
        return r.av1 || r.mp4dv || r.cam || r.words.length > 0 || r.prio51 || r.prioDv;
    }

    function textOf(stream) {
        var hints = stream && stream.behaviorHints;
        return ((stream.name || '') + ' ' + (stream.title || '') + ' ' + (stream.description || '') + ' ' +
            ((hints && hints.filename) || '')).toLowerCase();
    }

    function hidden(stream, r) {
        if (!stream) return false;
        var t = textOf(stream);
        if (r.av1 && RE_AV1.test(t)) return true;
        if (r.mp4dv && S.isMp4(t) && RE_DV.test(t)) return true;
        if (r.cam && RE_CAM.test(t)) return true;
        for (var i = 0; i < r.words.length; i++) if (t.indexOf(r.words[i]) !== -1) return true;
        return false;
    }

    var lastHidden = 0;

    // groups: the core's meta_details.streams — one entry per addon,
    // { addon, content: { type: 'Ready', content: [stream, …] } }. Returns
    // the same array when nothing is hidden, otherwise a filtered copy
    // (the input is never mutated).
    function filterGroups(groups) {
        lastHidden = 0;
        if (!Array.isArray(groups)) return groups;
        var r = rules();
        if (!active(r)) return groups;

        var out = [];
        var kept = 0;
        var removed = 0;
        for (var g = 0; g < groups.length; g++) {
            var group = groups[g];
            var c = group && group.content;
            if (!c || c.type !== 'Ready' || !Array.isArray(c.content)) { out.push(group); continue; }
            var list = [];
            for (var i = 0; i < c.content.length; i++) {
                if (hidden(c.content[i], r)) removed++; else list.push(c.content[i]);
            }
            kept += list.length;
            var changed = list.length !== c.content.length;
            if ((r.prio51 || r.prioDv) && list.length > 1) {
                var sorted = sortByPreferences(list, r);
                for (var si = 0; si < sorted.length; si++) {
                    if (sorted[si] !== list[si]) { changed = true; break; }
                }
                list = sorted;
            }
            if (!changed) { out.push(group); continue; }
            var copy = {};
            for (var k in group) if (Object.prototype.hasOwnProperty.call(group, k)) copy[k] = group[k];
            copy.content = { type: 'Ready', content: list };
            out.push(copy);
        }
        if (removed === 0 && !r.prio51 && !r.prioDv) return groups;
        if (kept === 0) {
            log('Filter would hide all ' + removed + ' streams; showing them');
            return groups;
        }
        lastHidden = removed;
        return out;
    }

    window.__vidaaStreamFilter = {
        filterGroups: filterGroups,
        isHidden: function(stream) { return hidden(stream, rules()); },
        lastHidden: function() { return lastHidden; }
    };

    if (window.__registerCommunityToggle) {
        window.__registerCommunityToggle({
            id: 'hide-av1-streams-toggle',
            lsKey: KEY_AV1,
            defaultValue: false,
            title: 'Hide AV1 Streams',
            description: 'Leave AV1 streams out of the stream list (most VIDAA TVs cannot decode AV1)'
        });
        window.__registerCommunityToggle({
            id: 'hide-mp4-dv-streams-toggle',
            lsKey: KEY_MP4_DV,
            defaultValue: false,
            title: 'Hide Dolby Vision MP4 Streams',
            description: 'Leave Dolby Vision streams in MP4 out of the stream list (they hang or show a black screen; MKV is fine)'
        });
        window.__registerCommunityToggle({
            id: 'hide-cam-streams-toggle',
            lsKey: KEY_CAM,
            defaultValue: false,
            title: 'Hide Cinema Recordings',
            description: 'Leave CAM, Telesync and Telecine copies out of the stream list'
        });
        window.__registerCommunityToggle({
            id: 'prioritize-51-audio-toggle',
            lsKey: KEY_PRIO_51,
            defaultValue: false,
            title: 'Prioritize 5.1 Optical Audio',
            description: 'Sort DDP 5.1 / DD 5.1 / AC3 / DTS streams first for optical 5.1 receivers (keeps cached links on top)'
        });
        window.__registerCommunityToggle({
            id: 'prioritize-dolby-vision-toggle',
            lsKey: KEY_PRIO_DV,
            defaultValue: false,
            title: 'Prioritize Dolby Vision (MKV)',
            description: 'Sort Dolby Vision MKV streams ahead of HDR10 and SDR (keeps cached and 5.1 optical priority)'
        });
    }
})();
