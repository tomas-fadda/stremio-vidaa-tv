// ═══════════════════════════════════════════════════════════
// Track memory: audio and subtitle choice carries through a series
// ═══════════════════════════════════════════════════════════
// Theater saves the audio/subtitle track picked in the player per STREAM
// (core stream state), so reopening the same episode restores it, but the
// next episode is a different stream and falls back to the default languages
// in Settings. Pick Japanese audio or switch subtitles off on episode 1, and
// episode 2 starts with the defaults again.
//
// This module remembers the LANGUAGE picked (or "subtitles off") for the
// series being watched and feeds it to Theater's own automatic track
// selection in place of the default languages, for that series only:
//
//   __vidaaTrackPicked(kind, id, tracks, playerState)
//       called by the player menus' onClick handlers (chunk edits in
//       patches/chunk-edits/player.chunk.js.json); kind is 'sub' or 'audio',
//       id is the picked track id (null = subtitles off), tracks the list
//       the id comes from.
//   __vidaaTrackPrefs(settings, playerState)
//       called by the player's auto-select effect instead of reading the
//       settings directly. Returns the settings unchanged, or a copy whose
//       subtitlesLanguage / audioLanguage are the remembered choice.
//   __vidaaSubGroupRank(group)
//       sort rank for the subtitle menu's language groups: the preferred
//       language first, the secondary one next, then the rest (which stay
//       alphabetical). Saves D-pad presses in long lists.
//
// One series is remembered at a time (the last one a track was picked in);
// movies are never remembered. A stream's own saved track still wins, as
// upstream. Toggle: Settings > Vidaa TV > Remember Tracks Within a Series.
(function() {
    'use strict';

    var RT = window.__vidaaRuntime;
    var log = RT.logger('track-memory');
    var LS_ENABLED = 'stremio_series_track_memory';
    var LS_CHOICE = 'stremio_series_track_choice';
    var LS_AUDIO_ORIG = 'stremio_default_audio_original';

    function isEnabled() {
        return RT.store.getBool(LS_ENABLED, true);
    }

    // The series a player state belongs to, or null for a movie / no item.
    // Theater's player model: metaItem is { ready: { id, … } } once loaded
    // (the raw core shape { content: { id } } is accepted too).
    function seriesId(state) {
        if (!state || !state.seriesInfo) return null;
        var m = state.metaItem;
        var item = m && (m.ready || m.content || m);
        return item && typeof item.id === 'string' ? item.id : null;
    }

    function readChoice() {
        try {
            var c = JSON.parse(RT.store.get(LS_CHOICE, '') || 'null');
            return c && typeof c === 'object' && typeof c.meta === 'string' ? c : null;
        } catch (e) {
            return null;
        }
    }

    function choiceFor(state) {
        if (!isEnabled()) return null;
        var id = seriesId(state);
        var c = id && readChoice();
        return c && c.meta === id ? c : null;
    }

    window.__vidaaTrackPicked = function(kind, id, tracks, playerState) {
        try {
            if (!isEnabled()) return;
            var meta = seriesId(playerState);
            if (!meta) return;
            var c = readChoice();
            if (!c || c.meta !== meta) c = { meta: meta };
            var lang = null;
            if (id !== null && id !== undefined) {
                for (var i = 0; tracks && i < tracks.length; i++) {
                    if (tracks[i] && tracks[i].id === id) { lang = tracks[i].lang; break; }
                }
                // A track without a language cannot be matched on the next episode.
                if (typeof lang !== 'string' || !lang) return;
            }
            if (kind === 'sub') c.sub = lang === null ? { off: true } : { lang: lang };
            else if (kind === 'audio' && lang !== null) c.audio = { lang: lang };
            else return;
            RT.store.set(LS_CHOICE, JSON.stringify(c));
            log('Remembered ' + kind + ' choice for ' + meta + ': ' + (lang === null ? 'off' : lang));
        } catch (e) {
            log.warn('could not remember the track choice:', (e && e.message) || e);
        }
    };

    // The languages the subtitle menu should list first; refreshed on every
    // auto-select pass.
    var preferred = { first: null, second: null };

    window.__vidaaTrackPrefs = function(settings, playerState) {
        var out = settings;
        try {
            var c = settings && choiceFor(playerState);
            var forceOrigAudio = settings && RT.store.getBool(LS_AUDIO_ORIG, false) && !(c && c.audio);
            if ((c && (c.sub || c.audio)) || forceOrigAudio) {
                out = {};
                for (var k in settings) if (Object.prototype.hasOwnProperty.call(settings, k)) out[k] = settings[k];
                if (c && c.sub && c.sub.off) {
                    // Both null is what makes Theater switch subtitles off.
                    out.subtitlesLanguage = null;
                    out.secondarySubtitlesLanguage = null;
                } else if (c && c.sub && c.sub.lang) {
                    out.subtitlesLanguage = c.sub.lang;
                }
                if (c && c.audio && c.audio.lang) {
                    out.audioLanguage = c.audio.lang;
                } else if (forceOrigAudio) {
                    // null leaves track 0 (the stream's original audio) selected.
                    out.audioLanguage = null;
                    out.secondaryAudioLanguage = null;
                }
            }
            preferred.first = (out && out.subtitlesLanguage) || (settings && settings.subtitlesLanguage) || null;
            preferred.second = (out && out.secondarySubtitlesLanguage) || null;
        } catch (e) {
            out = settings;
        }
        return out;
    };

    // ISO 639-2 has two codes for some languages (bibliographic and
    // terminologic); tracks and settings do not always use the same one.
    var ALIASES = {
        fre: 'fra', ger: 'deu', dut: 'nld', gre: 'ell', chi: 'zho', cze: 'ces', rum: 'ron',
        slo: 'slk', per: 'fas', ice: 'isl', mac: 'mkd', may: 'msa', alb: 'sqi', arm: 'hye',
        baq: 'eus', bur: 'mya', geo: 'kat', tib: 'bod', wel: 'cym'
    };
    // ISO 639-1 (two letters) -> the 639-2 code used above.
    var TWO_LETTER = {
        en: 'eng', es: 'spa', pt: 'por', fr: 'fra', de: 'deu', it: 'ita', nl: 'nld', sv: 'swe',
        no: 'nor', nb: 'nob', da: 'dan', fi: 'fin', is: 'isl', pl: 'pol', cs: 'ces', sk: 'slk',
        hu: 'hun', ro: 'ron', bg: 'bul', el: 'ell', tr: 'tur', ru: 'rus', uk: 'ukr', sr: 'srp',
        hr: 'hrv', sl: 'slv', bs: 'bos', mk: 'mkd', sq: 'sqi', lt: 'lit', lv: 'lav', et: 'est',
        he: 'heb', iw: 'heb', ar: 'ara', fa: 'fas', ur: 'urd', hi: 'hin', bn: 'ben', ta: 'tam',
        te: 'tel', ml: 'mal', th: 'tha', vi: 'vie', id: 'ind', ms: 'msa', tl: 'tgl', zh: 'zho',
        ja: 'jpn', ko: 'kor', ca: 'cat', eu: 'eus', gl: 'glg', ga: 'gle', cy: 'cym'
    };
    function norm(lang) {
        var l = String(lang || '').toLowerCase().split(/[-_]/)[0];
        return TWO_LETTER[l] || ALIASES[l] || l;
    }
    function sameLang(a, b) {
        a = norm(a); b = norm(b);
        return !!a && a === b;
    }
    window.__vidaaSameLang = sameLang;

    // Prioritize external addon subtitles (SubDL first) over EMBEDDED MKV tracks,
    // while keeping EMBEDDED tracks intact at the bottom of each language group.
    window.__vidaaIsSubDL = function(track) {
        if (!track) return false;
        var s = ((track.origin || '') + ' ' + (track.tag || '') + ' ' + (track.label || '') + ' ' + (track.id || '') + ' ' + (track.url || '')).toLowerCase();
        return s.indexOf('subdl') !== -1;
    };

    window.__vidaaPickExternalSub = function(tracks, lang, matchFn) {
        if (!Array.isArray(tracks) || !tracks.length) return null;
        var firstMatch = null;
        for (var i = 0; i < tracks.length; i++) {
            var tr = tracks[i];
            if (!tr || !matchFn(tr, lang)) continue;
            if (window.__vidaaIsSubDL(tr)) return tr;
            if (!firstMatch) firstMatch = tr;
        }
        return firstMatch;
    };

    window.__vidaaSortExternalSubs = function(items) {
        if (!Array.isArray(items) || items.length < 2) return items;
        var subdl = [];
        var other = [];
        for (var i = 0; i < items.length; i++) {
            if (window.__vidaaIsSubDL(items[i])) subdl.push(items[i]);
            else other.push(items[i]);
        }
        return subdl.concat(other);
    };

    window.__vidaaSubGroupRank = function(group) {
        var options = (group && group.options) || [];
        var rank = 2;
        for (var i = 0; i < options.length; i++) {
            var lang = options[i] && options[i].lang;
            if (!lang) continue;
            if (preferred.first && sameLang(lang, preferred.first)) return 0;
            if (preferred.second && sameLang(lang, preferred.second)) rank = 1;
        }
        return rank;
    };

    // Extract concise audio format & channel info (e.g. "DDP 5.1 · ATMOS", "TRUEHD 7.1")
    // from a track label or from the stream filename/description.
    function parseAudioTag(rawText) {
        var t = String(rawText || '').toLowerCase();
        if (!t) return null;
        var parts = [];
        if (/\btruehd\b/.test(t)) parts.push('TrueHD');
        else if (/\bdts[\s._-]*hd(?:[\s._-]*ma)?\b/.test(t)) parts.push('DTS-HD MA');
        else if (/\bdts[\s._-]*x\b/.test(t)) parts.push('DTS:X');
        else if (/\bddp\b|\be[\s._-]*ac[\s._-]*3\b|\bdd\+/.test(t)) parts.push('DDP');
        else if (/\bdd\s*5[.\s]?1\b|\bac[\s._-]*3\b|dolby\s*digital/.test(t)) parts.push('DD/AC3');
        else if (/\bdts\b/.test(t)) parts.push('DTS');
        else if (/\baac\b/.test(t)) parts.push('AAC');
        else if (/\bflac\b/.test(t)) parts.push('FLAC');
        else if (/\bopus\b/.test(t)) parts.push('Opus');
        else if (/\blpcm\b|\bpcm\b/.test(t)) parts.push('PCM');

        if (/\b7[.\s]?1\b/.test(t)) parts.push('7.1');
        else if (/\b5[.\s]?1\b/.test(t)) parts.push('5.1');
        else if (/\b2[.\s]?0\b|\bstereo\b|\best[eé]reo\b/.test(t)) parts.push('2.0');

        if (/\batmos\b/.test(t)) parts.push('Atmos');
        return parts.length ? parts.join(' ') : null;
    }

    function streamTextOf(playerState, videoState) {
        var parts = [];
        function addStream(st) {
            if (!st) return;
            if (st.name) parts.push(st.name);
            if (st.title) parts.push(st.title);
            if (st.description) parts.push(st.description);
            if (st.behaviorHints && st.behaviorHints.filename) parts.push(st.behaviorHints.filename);
            if (st.url) parts.push(st.url);
        }
        try { addStream(playerState && playerState.selected && playerState.selected.stream); } catch (e) {}
        try { addStream(videoState && videoState.stream); } catch (e) {}
        try {
            var si = window.__STREAM_INFO__;
            if (si) {
                if (si.audioCodec) parts.push(si.audioCodec);
                if (si.audioChannels) parts.push(String(si.audioChannels));
                if (si.filename) parts.push(si.filename);
            }
        } catch (e) {}
        return parts.join(' ');
    }

    window.__vidaaParseAudioTag = parseAudioTag;

    window.__vidaaFormatAudioOption = function(item, rawTrack, idx, total, playerState, videoState) {
        var baseLabel = (item && item.label) || 'UNKNOWN';
        var rawLabel = rawTrack && typeof rawTrack.label === 'string' ? rawTrack.label.replace(/^\s+|\s+$/g, '') : '';
        var label = baseLabel;
        if (rawLabel && rawLabel.length > baseLabel.length && rawLabel.toLowerCase() !== baseLabel.toLowerCase()) {
            // Preserve descriptive embedded labels (e.g. "English (DDP 5.1 Atmos)").
            label = rawLabel;
        }
        var tag = parseAudioTag(rawLabel);
        if (!tag && (total === 1 || idx === 0)) {
            // VIDAA browsers rarely expose per-track codec on audioTracks[i].label;
            // pull format/channels from the stream metadata for single or primary track.
            tag = parseAudioTag(streamTextOf(playerState, videoState));
        }
        return { label: label, tag: tag || null };
    };

    window.__vidaaTrackMemory = {
        choice: readChoice,
        forget: function() { RT.store.remove(LS_CHOICE); }
    };

    if (window.__registerCommunityToggle) {
        window.__registerCommunityToggle({
            id: 'series-track-memory-toggle',
            lsKey: LS_ENABLED,
            defaultValue: true,
            title: 'Remember Tracks Within a Series',
            description: 'Keep the audio and subtitle language you pick (or subtitles off) for the next episodes of the same series',
            onToggle: function(nowEnabled) {
                if (!nowEnabled) RT.store.remove(LS_CHOICE);
            }
        });
        window.__registerCommunityToggle({
            id: 'default-audio-original-toggle',
            lsKey: LS_AUDIO_ORIG,
            defaultValue: false,
            title: 'Default Audio: Original',
            description: 'Keep the stream original audio track (track 0) by default while keeping your subtitle language preference'
        });
    }
})();
