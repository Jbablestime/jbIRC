export const MAX_BUFFER_MESSAGES = 500;
export const CHANNELS_DRAWER_WIDTH = 256; // w-64
export const USERS_DRAWER_WIDTH = 224; // w-56

export const COMMANDS = [
    { command: '/msg', params: '<nick> <message>', desc: 'Send a private message' },
    { command: '/query', params: '<nick> [message]', desc: 'Open a direct message buffer' },
    { command: '/me', params: '<action>', desc: 'Send an action message' },
    { command: '/notice', params: '<target> <message>', desc: 'Send a notice' },
    { command: '/join', params: '<channel> [key]', desc: 'Join a channel' },
    { command: '/part', params: '[channel] [reason]', desc: 'Leave the current or specified channel' },
    { command: '/nick', params: '<new_nick>', desc: 'Change your nickname' },
    { command: '/topic', params: '[topic]', desc: 'View or set channel topic' },
    { command: '/list', params: '[pattern]', desc: 'Browse channels on this server' },
    { command: '/whois', params: '<nick>', desc: 'Query user information' },
    { command: '/away', params: '[reason]', desc: 'Set or clear away status' },
    { command: '/op', params: '<nick>', desc: 'Give channel operator (+o)' },
    { command: '/deop', params: '<nick>', desc: 'Remove channel operator (-o)' },
    { command: '/voice', params: '<nick>', desc: 'Give voice (+v)' },
    { command: '/devoice', params: '<nick>', desc: 'Remove voice (-v)' },
    { command: '/kick', params: '<nick> [reason]', desc: 'Kick a user from the channel' },
    { command: '/ban', params: '<nick_or_mask>', desc: 'Ban a user/hostmask (+b)' },
    { command: '/unban', params: '<mask>', desc: 'Remove a channel ban (-b)' },
    { command: '/mode', params: '<modes> [args]', desc: 'Change channel or user modes' },
    { command: '/ignore', params: '<nick_or_mask>', desc: 'Hide messages from a user locally' },
    { command: '/unignore', params: '<nick_or_mask>', desc: 'Remove a user from ignore list' },
    { command: '/ctcp', params: '<nick> <command>', desc: 'Send a CTCP request (PING, VERSION, TIME)' },
    { command: '/fav', params: '', desc: 'Toggle favorite status for current buffer' },
    { command: '/clear', params: '', desc: 'Clear the current chat buffer' },
    { command: '/quit', params: '[reason]', desc: 'Disconnect from the server' },
    { command: '/raw', params: '<command>', desc: 'Send a raw IRC command' },
    { command: '/quote', params: '<command>', desc: 'Alias for /raw' },
];

export const THEME_VARS = {
    purple: { text: 'text-purple-500', bg: 'bg-purple-600', border: 'border-purple-500', hex: '#9333ea', selection: 'selection:bg-purple-900' },
    indigo: { text: 'text-indigo-500', bg: 'bg-indigo-600', border: 'border-indigo-500', hex: '#6366f1', selection: 'selection:bg-indigo-900' },
    blue: { text: 'text-blue-500', bg: 'bg-blue-600', border: 'border-blue-500', hex: '#3b82f6', selection: 'selection:bg-blue-900' },
    cyan: { text: 'text-cyan-500', bg: 'bg-cyan-600', border: 'border-cyan-500', hex: '#06b6d4', selection: 'selection:bg-cyan-900' },
    teal: { text: 'text-teal-500', bg: 'bg-teal-600', border: 'border-teal-500', hex: '#14b8a6', selection: 'selection:bg-teal-900' },
    green: { text: 'text-green-500', bg: 'bg-green-600', border: 'border-green-500', hex: '#22c55e', selection: 'selection:bg-green-900' },
    yellow: { text: 'text-yellow-500', bg: 'bg-yellow-600', border: 'border-yellow-500', hex: '#eab308', selection: 'selection:bg-yellow-900' },
    orange: { text: 'text-orange-500', bg: 'bg-orange-600', border: 'border-orange-500', hex: '#f97316', selection: 'selection:bg-orange-900' },
    rose: { text: 'text-rose-500', bg: 'bg-rose-600', border: 'border-rose-500', hex: '#f43f5e', selection: 'selection:bg-rose-900' },
    pink: { text: 'text-pink-500', bg: 'bg-pink-600', border: 'border-pink-500', hex: '#ec4899', selection: 'selection:bg-pink-900' },
};

const MODE_ORDER = { '~': 0, '&': 1, '@': 2, '%': 3, '+': 4, '': 5 };

export const getTopModeRank = (modeStr) => {
    if (!modeStr) return 5;
    let best = 5;
    for (const ch of modeStr) {
        const rank = MODE_ORDER[ch];
        if (rank !== undefined && rank < best) best = rank;
    }
    return best;
};

export const canOpUsers = (myMode) => getTopModeRank(myMode) <= 2;

export const canModerateTarget = (myMode, targetMode, isSelf) => {
    if (isSelf) return false;
    const myRank = getTopModeRank(myMode);
    if (myRank > 3) return false; // Need at least % (halfop)
    const targetRank = getTopModeRank(targetMode);
    return myRank <= 2 ? targetRank >= myRank : targetRank > 3;
};

export const getPrefixColorClass = (modeStr) => {
    const ch = modeStr?.[0] || '';
    if (ch === '~') return 'text-purple-400';
    if (ch === '&') return 'text-rose-400';
    if (ch === '@') return 'text-yellow-500';
    if (ch === '%') return 'text-emerald-400';
    if (ch === '+') return 'text-cyan-400';
    return 'text-gray-500';
};

export const sortUsers = (users) => {
    return [...users].sort((a, b) => {
        const rankA = getTopModeRank(a.mode);
        const rankB = getTopModeRank(b.mode);
        if (rankA !== rankB) return rankA - rankB;
        return a.nick.localeCompare(b.nick, undefined, { sensitivity: 'base' });
    });
};

const NICK_COLORS = [
    'text-cyan-400', 'text-green-400', 'text-emerald-400',
    'text-blue-400', 'text-indigo-400', 'text-purple-400',
    'text-fuchsia-400', 'text-pink-400', 'text-rose-400', 'text-yellow-400',
    'text-orange-400', 'text-lime-400', 'text-teal-400', 'text-sky-400',
    'text-violet-400', 'text-amber-400', 'text-red-400',
];
const nickColorCache = new Map();

export const getNickColor = (nick) => {
    if (!nick) return 'text-gray-400';
    const cached = nickColorCache.get(nick);
    if (cached) return cached;

    let hash = 0;
    for (let i = 0; i < nick.length; i++) {
        hash = nick.charCodeAt(i) + ((hash << 5) - hash);
    }
    const color = NICK_COLORS[Math.abs(hash) % NICK_COLORS.length];
    if (nickColorCache.size > 500) {
        nickColorCache.clear();
    }
    nickColorCache.set(nick, color);
    return color;
};

const stripIrcControlCodes = (text) =>
    (text || '').replace(/\x03(?:\d{1,2}(?:,\d{1,2})?)?|[\x02\x0F\x11\x16\x1D\x1E\x1F\x01]/g, '');

const normalizeDedupTime = (m) => {
    if (m?.isoTime) {
        const dt = new Date(m.isoTime);
        if (!Number.isNaN(dt.getTime())) {
            const hh = String(dt.getHours()).padStart(2, '0');
            const mm = String(dt.getMinutes()).padStart(2, '0');
            return `${hh}:${mm}`;
        }
    }
    const raw = (m?.time || '').trim();
    const ampmMatch = /^(\d{1,2}):(\d{2})\s*([ap]m)$/i.exec(raw);
    if (ampmMatch) {
        let h = parseInt(ampmMatch[1], 10);
        const mins = ampmMatch[2];
        const mer = ampmMatch[3].toLowerCase();
        if (mer === 'pm' && h < 12) h += 12;
        if (mer === 'am' && h === 12) h = 0;
        return `${String(h).padStart(2, '0')}:${mins}`;
    }
    return raw;
};

const getMessageDedupSignature = (m) => {
    const t = normalizeDedupTime(m);
    const nick = (m?.nick || '').toLowerCase();
    const msg = stripIrcControlCodes(m?.message || '');
    return `${t}|${m?.type || 'message'}|${nick}|${msg}`;
};

export const appendCappedMessage = (list, msg) => {
    if (!list || list.length === 0) return [msg];
    if (msg.msgid && list.some((m) => m.msgid === msg.msgid)) {
        return list;
    }
    const sig = getMessageDedupSignature(msg);
    const tail = list[list.length - 1];
    if (tail && (!tail.msgid || !msg.msgid || tail.msgid === msg.msgid) && getMessageDedupSignature(tail) === sig) {
        return list;
    }
    if (list.length >= MAX_BUFFER_MESSAGES) {
        return [...list.slice(list.length - MAX_BUFFER_MESSAGES + 1), msg];
    }
    return [...list, msg];
};

export const prependCappedMessages = (existing, incoming) => {
    if (!incoming || incoming.length === 0) return existing || [];
    const current = existing || [];
    const seenIds = new Set(current.map((m) => m.msgid).filter(Boolean));
    const seenSigs = new Set(current.map(getMessageDedupSignature));
    const fresh = [];
    for (const m of incoming) {
        if (m.msgid && seenIds.has(m.msgid)) continue;
        const sig = getMessageDedupSignature(m);
        if (seenSigs.has(sig)) continue;
        if (m.msgid) seenIds.add(m.msgid);
        seenSigs.add(sig);
        fresh.push(m);
    }
    const merged = [...fresh, ...current];
    if (merged.length > MAX_BUFFER_MESSAGES) {
        return merged.slice(merged.length - MAX_BUFFER_MESSAGES);
    }
    return merged;
};

export const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const NICK_BOUNDARY = '[^a-zA-Z0-9_\\[\\]\\x60\\\\|{}^-]';

export const matchesHighlight = (message, nick, highlightWordsStr) => {
    if (!message) return false;
    const clean = stripIrcControlCodes(message);

    if (nick) {
        const nickRegex = new RegExp('(^|' + NICK_BOUNDARY + ')' + escapeRegex(nick) + '($|' + NICK_BOUNDARY + ')', 'i');
        if (nickRegex.test(clean)) return true;
    }

    if (!highlightWordsStr || !highlightWordsStr.trim()) return false;
    const keywords = highlightWordsStr
        .split(/[,;\r\n]+/)
        .map((w) => w.trim())
        .filter(Boolean);
    if (keywords.length === 0) return false;

    const lowerClean = clean.toLowerCase();
    return keywords.some((kw) => {
        if (kw.includes('*')) {
            const pattern = kw.split('*').map(escapeRegex).join('.*');
            return new RegExp(pattern, 'i').test(clean);
        }
        if (kw.length <= 2 && /^[a-z0-9]+$/i.test(kw)) {
            const shortRegex = new RegExp('(^|' + NICK_BOUNDARY + ')' + escapeRegex(kw) + '($|' + NICK_BOUNDARY + ')', 'i');
            return shortRegex.test(clean);
        }
        return lowerClean.includes(kw.toLowerCase());
    });
};

export const matchesWildcard = (value, pattern) => {
    if (!value || !pattern) return false;
    const regexStr = '^' + pattern.split('*').map(escapeRegex).join('.*') + '$';
    return new RegExp(regexStr, 'i').test(value);
};

export const isIgnoredUser = (nick, hostname, ignoreList) => {
    if (!ignoreList || ignoreList.length === 0) return false;
    const hostMask = nick && hostname ? `${nick}!*@${hostname}` : '';
    return ignoreList.some((entry) => {
        const pat = (entry || '').trim();
        if (!pat) return false;
        if (nick && matchesWildcard(nick, pat)) return true;
        if (hostMask && matchesWildcard(hostMask, pat)) return true;
        return false;
    });
};

export const applyPrefixMode = (existingMode, prefix, adding) => {
    const order = ['~', '&', '@', '%', '+'];
    const set = new Set((existingMode || '').split('').filter(Boolean));
    if (adding) {
        set.add(prefix);
    } else {
        set.delete(prefix);
    }
    return order.filter((p) => set.has(p)).join('');
};

export const formatLastSeen = (timestamp) => {
    if (!timestamp) return 'Unknown';
    const diffSeconds = Math.floor((Date.now() - timestamp) / 1000);
    if (diffSeconds < 60) return 'Just now';
    const diffMinutes = Math.floor(diffSeconds / 60);
    if (diffMinutes < 60) return `${diffMinutes}m ago`;
    const diffHours = Math.floor(diffMinutes / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    return new Date(timestamp).toLocaleDateString();
};

export const playMentionChime = () => {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.09);
        gain.gain.setValueAtTime(0.06, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.17);
        osc.onended = () => ctx.close().catch(() => {});
    } catch {
        // Ignore audio context restrictions
    }
};

export const createServerState = (details, initialCaps = {}, initialStatus = 'connected') => {
    const serverId = details.serverId || `${details.server}:${details.port || 6697}`;
    const rawChannels = Array.isArray(details.channels) ? details.channels.filter(Boolean) : [];
    const buffers = ['System', ...rawChannels.filter((c) => c !== 'System')];
    const bufferUsers = {};
    rawChannels.forEach((ch) => {
        if (ch.startsWith('#') || ch.startsWith('&')) {
            bufferUsers[ch] = [{ nick: details.nick, mode: '' }];
        }
    });

    return {
        id: serverId,
        server: details.server,
        port: details.port || 6697,
        connectionDetails: { ...details, serverId },
        status: initialStatus,
        currentNick: details.nick || '',
        caps: initialCaps || {},
        buffers,
        bufferMessages: {},
        bufferUsers,
        bufferTopics: {},
        channelTopicLocked: {},
        unreadBuffers: [],
        mentionCounts: {},
        lastReadMsgId: {},
        typingUsers: {},
        autoJoined: false,
    };
};
