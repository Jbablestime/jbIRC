import React, { useState, useEffect, useRef, useCallback, useMemo, memo, lazy, Suspense } from 'react';
import { ConfigService } from '../services/ConfigService';
import { ircBridge, isMobilePlatform } from '../services/ircBridge';
import { FormattedIrcText, MIRC_COLORS, extractImageUrls } from '../utils/ircFormatting';
import ChannelListModal from './ChannelListModal';
import ConnectServerModal from './ConnectServerModal';
import {
    COMMANDS,
    THEME_VARS,
    CHANNELS_DRAWER_WIDTH,
    USERS_DRAWER_WIDTH,
    sortUsers,
    getNickColor,
    getTopModeRank,
    canOpUsers,
    canModerateTarget,
    getPrefixColorClass,
    appendCappedMessage,
    prependCappedMessages,
    matchesHighlight,
    isIgnoredUser,
    applyPrefixMode,
    formatLastSeen,
    playMentionChime,
    createServerState,
} from '../utils/chatHelpers';

const SettingsModal = lazy(() => import('./Settings'));

let lastViewportWidth = 0;
let maxViewportHeight = 0;

const updateViewportBaseline = () => {
    if (typeof window === 'undefined') return { w: 0, h: 0 };
    const w = window.visualViewport?.width ?? window.innerWidth;
    const h = window.visualViewport?.height ?? window.innerHeight;
    if (lastViewportWidth === 0 || Math.abs(w - lastViewportWidth) > 50) {
        lastViewportWidth = w;
        maxViewportHeight = h;
    } else if (h > maxViewportHeight) {
        maxViewportHeight = h;
    }
    return { w, h };
};

const isKeyboardOpen = () => {
    if (typeof window === 'undefined') return false;
    const { h } = updateViewportBaseline();
    return maxViewportHeight > 0 && h < maxViewportHeight - 120;
};

const MessageRow = memo(function MessageRow({
    msg,
    showTimestamps,
    currentNick,
    highlightWords,
    themeHex,
    showLinkPreviews,
    isSearchMatch,
    isActiveSearchMatch,
    onUserClick,
    onJoinInvite,
}) {
    const mentioned =
        (msg.type === 'message' || msg.type === 'action' || msg.type === 'notice') &&
        msg.nick !== currentNick &&
        matchesHighlight(msg.message, currentNick, highlightWords);
    const imageUrls = useMemo(
        () => (showLinkPreviews && msg.type === 'message' ? extractImageUrls(msg.message) : []),
        [showLinkPreviews, msg.type, msg.message]
    );

    return (
        <div
            data-msg-id={msg.id}
            className={`flex hover:bg-neutral-900/50 -mx-2 px-2 ${msg.type === 'system' || msg.type === 'invite' ? 'text-neutral-500' : ''} ${mentioned ? 'border-l-2' : ''} ${isActiveSearchMatch ? 'bg-neutral-800/80 ring-1 ring-neutral-500' : isSearchMatch ? 'bg-neutral-900/70' : ''}`}
            style={mentioned ? { borderColor: themeHex, backgroundColor: `${themeHex}26` } : undefined}
        >
            {showTimestamps && (
                <span className="text-neutral-600 mr-2.5 sm:mr-3 select-none w-[46px] text-right shrink-0 tabular-nums">
                    {msg.time}
                </span>
            )}

            <div className="flex-1 min-w-0 break-words overflow-hidden">
                {msg.type === 'invite' ? (
                    <span className="inline-flex flex-wrap items-center gap-2">
                        <span>* {msg.nick} {msg.message}</span>
                        {msg.extra && (
                            <button
                                type="button"
                                onClick={() => onJoinInvite(msg.extra)}
                                className="px-1.5 py-0.5 text-[10px] border border-neutral-700 bg-neutral-900 text-gray-200 hover:border-neutral-500 hover:text-white"
                            >
                                [ Join {msg.extra} ]
                            </button>
                        )}
                    </span>
                ) : msg.type === 'system' ? (
                    <span>* {msg.nick} <FormattedIrcText text={msg.message} /></span>
                ) : msg.type === 'action' ? (
                    <span className="italic text-gray-300">
                        * <span className={`font-bold ${getNickColor(msg.nick || '')}`}>{msg.nick}</span> <FormattedIrcText text={msg.message} />
                    </span>
                ) : msg.type === 'notice' ? (
                    <span className="text-amber-300">
                        -<span className="font-bold">{msg.nick}</span>- <FormattedIrcText text={msg.message} />
                    </span>
                ) : (
                    <>
                        <span
                            className={`font-bold mr-2 cursor-pointer hover:underline decoration-neutral-500 underline-offset-2 ${getNickColor(msg.nick || '')}`}
                            onClick={(e) => onUserClick(e, msg.nick)}
                        >
                            &lt;{msg.nick}&gt;
                        </span>
                        <span className="text-gray-200">
                            <FormattedIrcText text={msg.message} suppressUrls={imageUrls} />
                        </span>
                        {imageUrls.length > 0 && (
                            <div className="flex flex-col gap-2 mt-1 mb-1.5 items-start">
                                {imageUrls.map((url) => (
                                    <div key={url} className="max-w-full sm:max-w-[560px]">
                                        <a
                                            href={url}
                                            onClick={(e) => {
                                                e.preventDefault();
                                                ircBridge.openExternal(url);
                                            }}
                                            className="block text-[10px] leading-tight text-neutral-500 hover:text-neutral-200 underline decoration-neutral-700 hover:decoration-neutral-400 truncate mb-1 transition-colors"
                                            title={`Open ${url}`}
                                        >
                                            {url}
                                        </a>
                                        <button
                                            type="button"
                                            onClick={() => ircBridge.openExternal(url)}
                                            className="block border border-neutral-800 bg-neutral-950 p-1.5 hover:border-neutral-600 transition-colors max-w-full"
                                            title={`Open ${url}`}
                                        >
                                            <img
                                                src={url}
                                                alt=""
                                                loading="lazy"
                                                className="max-h-80 sm:max-h-96 max-w-full object-contain"
                                            />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
});

const ChatInput = memo(function ChatInput({
    currentNick,
    activeBuffer,
    themeHex,
    users,
    onSubmitText,
    prefillSignal,
    onTypingActivity,
}) {
    const [inputText, setInputText] = useState('');
    const [showAutocomplete, setShowAutocomplete] = useState(false);
    const [filteredCommands, setFilteredCommands] = useState([]);
    const [selectedIndex, setSelectedIndex] = useState(0);
    const [showColorPicker, setShowColorPicker] = useState(false);
    const [pendingPasteLines, setPendingPasteLines] = useState(null);

    const inputRef = useRef(null);
    const historyRef = useRef([]);
    const historyIndexRef = useRef(-1);
    const tabStateRef = useRef(null);

    useEffect(() => {
        if (prefillSignal && prefillSignal.text) {
            setInputText(prefillSignal.text);
            setShowAutocomplete(false);
            tabStateRef.current = null;
            inputRef.current?.focus();
        }
    }, [prefillSignal]);

    useEffect(() => {
        setShowAutocomplete(false);
        setShowColorPicker(false);
        setPendingPasteLines(null);
        tabStateRef.current = null;
    }, [activeBuffer]);

    const insertCodeAtCursor = (codeStr) => {
        const el = inputRef.current;
        const start = el?.selectionStart ?? inputText.length;
        const end = el?.selectionEnd ?? inputText.length;
        const nextText = inputText.slice(0, start) + codeStr + inputText.slice(end);
        setInputText(nextText);
        setShowColorPicker(false);
        requestAnimationFrame(() => {
            if (inputRef.current) {
                inputRef.current.focus();
                const pos = start + codeStr.length;
                inputRef.current.setSelectionRange(pos, pos);
            }
        });
    };

    const handleInputChange = (e) => {
        const val = e.target.value;
        setInputText(val);
        tabStateRef.current = null;
        historyIndexRef.current = -1;

        if (!val.trim()) {
            onTypingActivity?.('done');
        } else if (!val.startsWith('/')) {
            onTypingActivity?.('active');
        }

        if (val.startsWith('/')) {
            const commandPart = val.split(' ')[0].toLowerCase();
            if (!val.includes(' ')) {
                const matches = COMMANDS.filter(c => c.command.startsWith(commandPart));
                setFilteredCommands(matches);
                setShowAutocomplete(matches.length > 0);
                setSelectedIndex(0);
            } else {
                setShowAutocomplete(false);
            }
        } else {
            setShowAutocomplete(false);
        }
    };

    const executeCommand = (cmdObj) => {
        setInputText(`${cmdObj.command} `);
        setShowAutocomplete(false);
        inputRef.current?.focus();
    };

    const handleNickTabComplete = () => {
        if (!users || users.length === 0) return;

        if (tabStateRef.current) {
            const { prefix, suffix, matches, index, atStart } = tabStateRef.current;
            const nextIndex = (index + 1) % matches.length;
            const matchNick = matches[nextIndex];
            const sep = atStart ? ': ' : ' ';
            const nextText = `${prefix}${matchNick}${sep}${suffix}`;
            tabStateRef.current.index = nextIndex;
            setInputText(nextText);
            return;
        }

        const el = inputRef.current;
        const cursorPos = el?.selectionStart ?? inputText.length;
        const beforeCursor = inputText.slice(0, cursorPos);
        const afterCursor = inputText.slice(cursorPos);

        const lastSpace = beforeCursor.lastIndexOf(' ');
        const prefix = lastSpace === -1 ? '' : beforeCursor.slice(0, lastSpace + 1);
        const token = beforeCursor.slice(lastSpace + 1);
        if (!token) return;

        const lowerToken = token.toLowerCase();
        const matches = users
            .map((u) => u.nick)
            .filter((n) => n.toLowerCase().startsWith(lowerToken));
        if (matches.length === 0) return;

        const atStart = lastSpace === -1;
        const sep = atStart ? ': ' : ' ';
        const nextText = `${prefix}${matches[0]}${sep}${afterCursor.trimStart()}`;
        tabStateRef.current = {
            prefix,
            suffix: afterCursor.trimStart(),
            matches,
            index: 0,
            atStart,
        };
        setInputText(nextText);
    };

    const handlePaste = (e) => {
        const pasted = e.clipboardData?.getData('text') || '';
        const lines = pasted.split(/\r?\n/).map(l => l.trimEnd()).filter(Boolean);
        if (lines.length >= 3) {
            e.preventDefault();
            setPendingPasteLines(lines);
        }
    };

    const confirmMultiPaste = async () => {
        if (!pendingPasteLines || pendingPasteLines.length === 0) return;
        const lines = pendingPasteLines;
        setPendingPasteLines(null);
        for (const line of lines) {
            await onSubmitText(line);
        }
    };

    const handleKeyDown = (e) => {
        if (e.ctrlKey && !e.altKey && !e.metaKey) {
            const keyLower = e.key.toLowerCase();
            if (keyLower === 'b') {
                e.preventDefault();
                insertCodeAtCursor('\x02');
                return;
            }
            if (keyLower === 'i') {
                e.preventDefault();
                insertCodeAtCursor('\x1D');
                return;
            }
            if (keyLower === 'u') {
                e.preventDefault();
                insertCodeAtCursor('\x1F');
                return;
            }
            if (keyLower === 'k') {
                e.preventDefault();
                setShowColorPicker(v => !v);
                return;
            }
        }

        if (showAutocomplete && filteredCommands.length > 0) {
            if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIndex(prev => (prev > 0 ? prev - 1 : filteredCommands.length - 1));
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIndex(prev => (prev < filteredCommands.length - 1 ? prev + 1 : 0));
            } else if (e.key === 'Tab' || e.key === 'Enter') {
                e.preventDefault();
                executeCommand(filteredCommands[selectedIndex]);
            } else if (e.key === 'Escape') {
                setShowAutocomplete(false);
            }
            return;
        }

        if (e.key === 'Escape' && showColorPicker) {
            e.preventDefault();
            setShowColorPicker(false);
            return;
        }

        if (e.key === 'Tab') {
            e.preventDefault();
            handleNickTabComplete();
        } else if (e.key === 'ArrowUp' && !e.altKey) {
            const hist = historyRef.current;
            if (hist.length === 0) return;
            e.preventDefault();
            const nextIdx = historyIndexRef.current === -1
                ? hist.length - 1
                : Math.max(0, historyIndexRef.current - 1);
            historyIndexRef.current = nextIdx;
            setInputText(hist[nextIdx]);
        } else if (e.key === 'ArrowDown' && !e.altKey) {
            const hist = historyRef.current;
            if (historyIndexRef.current === -1) return;
            e.preventDefault();
            if (historyIndexRef.current >= hist.length - 1) {
                historyIndexRef.current = -1;
                setInputText('');
            } else {
                const nextIdx = historyIndexRef.current + 1;
                historyIndexRef.current = nextIdx;
                setInputText(hist[nextIdx]);
            }
        }
    };

    const handleFormSubmit = (e) => {
        e.preventDefault();
        if (!inputText.trim() || showAutocomplete) return;
        const rawText = inputText;
        const trimmed = rawText.trim();
        if (historyRef.current[historyRef.current.length - 1] !== trimmed) {
            historyRef.current = [...historyRef.current.slice(-49), trimmed];
        }
        historyIndexRef.current = -1;
        tabStateRef.current = null;
        setShowColorPicker(false);
        setInputText('');
        onTypingActivity?.('done');
        onSubmitText(rawText);
    };

    return (
        <div className="relative safe-bottom">
            {pendingPasteLines && (
                <div className="bg-neutral-950 border-t border-neutral-800 px-3 py-2 flex items-center justify-between gap-3 text-xs font-mono">
                    <span className="text-yellow-400 truncate">
                        Multi-line paste detected ({pendingPasteLines.length} lines) — send to {activeBuffer}?
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                        <button
                            type="button"
                            onClick={confirmMultiPaste}
                            className="px-2.5 py-1 border border-green-800 bg-green-950/30 text-green-400 hover:text-white text-[10px] uppercase"
                        >
                            Send All
                        </button>
                        <button
                            type="button"
                            onClick={() => setPendingPasteLines(null)}
                            className="px-2.5 py-1 border border-neutral-700 text-neutral-400 hover:text-white text-[10px] uppercase"
                        >
                            Cancel
                        </button>
                    </div>
                </div>
            )}

            {showColorPicker && (
                <div className="absolute bottom-full right-2 mb-1 bg-neutral-950 border border-neutral-700 p-2 shadow-2xl z-50 font-mono">
                    <div className="text-[10px] text-neutral-500 uppercase mb-1.5 flex justify-between gap-4">
                        <span>mIRC Color (Ctrl+K)</span>
                        <button type="button" onClick={() => insertCodeAtCursor('\x0F')} className="text-neutral-400 hover:text-white">Reset</button>
                    </div>
                    <div className="grid grid-cols-8 gap-1">
                        {Array.from({ length: 16 }, (_, idx) => (
                            <button
                                key={idx}
                                type="button"
                                onClick={() => insertCodeAtCursor(`\x03${String(idx).padStart(2, '0')}`)}
                                className="w-5 h-5 border border-neutral-700 hover:scale-110 transition-transform"
                                style={{ backgroundColor: MIRC_COLORS[idx] }}
                                title={`Color ${idx}`}
                            />
                        ))}
                    </div>
                </div>
            )}

            {showAutocomplete && (
                <div className="absolute bottom-full left-2 right-2 sm:right-auto mb-1 sm:w-96 bg-neutral-900 border border-neutral-700 shadow-2xl rounded-t overflow-hidden z-50">
                    <div className="bg-neutral-950 px-2 py-1 text-[10px] text-neutral-500 uppercase font-bold border-b border-neutral-800 flex justify-between">
                        <span>Command Completion</span>
                        <span>[TAB] to select</span>
                    </div>
                    <div className="max-h-60 overflow-y-auto">
                        {filteredCommands.map((cmd, idx) => (
                            <div
                                key={cmd.command}
                                onClick={() => executeCommand(cmd)}
                                className={`px-3 py-2 cursor-pointer flex flex-col border-l-2 transition-colors ${
                                    idx === selectedIndex
                                        ? 'bg-neutral-800'
                                        : 'border-transparent hover:bg-neutral-800/50'
                                }`}
                                style={{ borderColor: idx === selectedIndex ? themeHex : 'transparent' }}
                            >
                                <div className="flex items-center gap-2">
                                    <span className={`font-bold font-mono ${idx === selectedIndex ? '' : 'text-gray-300'}`} style={{ color: idx === selectedIndex ? themeHex : undefined }}>
                                        {cmd.command}
                                    </span>
                                    <span className="text-xs text-neutral-500 font-mono">
                                        {cmd.params}
                                    </span>
                                </div>
                                <span className="text-xs text-neutral-400">
                                    {cmd.desc}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            <div className="h-11 px-2 bg-neutral-950 border-t border-neutral-800 flex items-center shrink-0">
                <form onSubmit={handleFormSubmit} className="flex items-center gap-2 w-full h-full">
                    <span className="font-mono pl-1 hidden sm:block shrink-0 leading-none" style={{ color: themeHex }}>{currentNick} &gt;</span>
                    <input
                        ref={inputRef}
                        type="text"
                        value={inputText}
                        onChange={handleInputChange}
                        onKeyDown={handleKeyDown}
                        onPaste={handlePaste}
                        className="flex-1 min-w-0 bg-transparent outline-none border-none focus:ring-0 text-white font-mono text-base sm:text-sm placeholder-neutral-600 ml-1 sm:ml-0"
                        placeholder={`Message ${activeBuffer}...`}
                        autoFocus={!isMobilePlatform()}
                    />
                    <button
                        type="button"
                        onClick={() => setShowColorPicker(v => !v)}
                        className="hidden sm:block text-[10px] font-mono px-1.5 py-0.5 border border-neutral-800 text-neutral-500 hover:text-neutral-200 hover:border-neutral-600 shrink-0"
                        title="Insert mIRC formatting (Ctrl+B / Ctrl+I / Ctrl+U / Ctrl+K)"
                    >
                        Fmt
                    </button>
                    <button
                        type="submit"
                        className="sm:hidden px-3 py-1 text-xs font-mono font-bold border border-neutral-800 text-gray-300 rounded shrink-0"
                        style={{ borderColor: `${themeHex}66`, color: themeHex }}
                    >
                        SEND
                    </button>
                </form>
            </div>
        </div>
    );
});

export default function Chat({ connectionDetails, isConnected, onDisconnect }) {
    const initialServerId = connectionDetails.serverId || `${connectionDetails.server}:${connectionDetails.port || 6697}`;

    const [settings, setSettings] = useState(() => ConfigService.loadSettings());
    const theme = THEME_VARS[settings.themeColor] || THEME_VARS.purple;
    const [favorites, setFavorites] = useState(() => ConfigService.loadFavorites());

    const [servers, setServers] = useState(() => ({
        [initialServerId]: createServerState(connectionDetails, connectionDetails.initialCaps || {}, 'connected'),
    }));
    const [serverOrder, setServerOrder] = useState([initialServerId]);
    const [activeLocation, setActiveLocation] = useState(() => {
        const firstChan = Array.isArray(connectionDetails.channels) && connectionDetails.channels.length > 0
            ? connectionDetails.channels[0]
            : 'System';
        return { serverId: initialServerId, buffer: firstChan };
    });

    const [joinPromptServerId, setJoinPromptServerId] = useState(null);
    const [joinChannelName, setJoinChannelName] = useState('');
    const [prefillSignal, setPrefillSignal] = useState(null);

    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const [connectModalOpen, setConnectModalOpen] = useState(false);
    const [connectModalError, setConnectModalError] = useState('');
    const pendingAddServerIdRef = useRef('');

    const [listModalOpen, setListModalOpen] = useState(false);
    const [listModalServerId, setListModalServerId] = useState(initialServerId);
    const [listModalChannels, setListModalChannels] = useState([]);
    const [listModalLoading, setListModalLoading] = useState(false);

    const [searchOpen, setSearchOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [searchMatchIdx, setSearchMatchIdx] = useState(0);
    const searchInputRef = useRef(null);

    const [editingTopic, setEditingTopic] = useState(false);
    const [topicDraft, setTopicDraft] = useState('');

    const [logsModalOpen, setLogsModalOpen] = useState(false);
    const [logsContent, setLogsContent] = useState('');
    const [historyLoading, setHistoryLoading] = useState(false);
    const [historyNotice, setHistoryNotice] = useState('');
    const [mobileChannelsOpen, setMobileChannelsOpen] = useState(false);
    const [mobileUsersOpen, setMobileUsersOpen] = useState(false);
    const [userPopup, setUserPopup] = useState(null);

    const scrollContainerRef = useRef(null);
    const userMetaRef = useRef({});
    const serversRef = useRef(servers);
    const serverOrderRef = useRef(serverOrder);
    const activeLocationRef = useRef(activeLocation);
    const settingsRef = useRef(settings);
    const activeBatchesRef = useRef({});
    const chathistoryQueueRef = useRef({});
    const autoLoadedBuffersRef = useRef({});
    const localHistoryOffsetRef = useRef({});
    const localHistoryInFlightRef = useRef({});
    const serverHistoryExhaustedRef = useRef({});
    const historyTimeoutRef = useRef(null);
    const userPopupRef = useRef(null);
    const suppressAutoScrollRef = useRef(false);
    const lastTypingSentRef = useRef(0);
    const msgIdRef = useRef(1);
    const scrollRafRef = useRef(null);
    const forceScrollRef = useRef(true);
    const dragStateRef = useRef(null);

    const channelsWrapperRef = useRef(null);
    const channelsBackdropRef = useRef(null);
    const channelsPanelRef = useRef(null);
    const usersWrapperRef = useRef(null);
    const usersBackdropRef = useRef(null);
    const usersPanelRef = useRef(null);

    useEffect(() => { serversRef.current = servers; }, [servers]);
    useEffect(() => { serverOrderRef.current = serverOrder; }, [serverOrder]);
    useEffect(() => { settingsRef.current = settings; }, [settings]);

    useEffect(() => {
        activeLocationRef.current = activeLocation;
        forceScrollRef.current = true;
        suppressAutoScrollRef.current = false;
        setEditingTopic(false);
        setHistoryLoading(false);
        setHistoryNotice('');
    }, [activeLocation]);

    // Sync initial server state if Auth reconnects from intro screen
    useEffect(() => {
        if (!connectionDetails.server) return;
        const sid = connectionDetails.serverId || `${connectionDetails.server}:${connectionDetails.port || 6697}`;
        setServers((prev) => {
            if (prev[sid]) {
                return {
                    ...prev,
                    [sid]: {
                        ...prev[sid],
                        connectionDetails,
                        caps: connectionDetails.initialCaps || prev[sid].caps,
                        currentNick: connectionDetails.nick || prev[sid].currentNick,
                    },
                };
            }
            return {
                [sid]: createServerState(connectionDetails, connectionDetails.initialCaps || {}, 'connected'),
            };
        });
        setServerOrder((prev) => (prev.includes(sid) ? prev : [sid]));
        if (!serversRef.current[sid]) {
            const firstChan = Array.isArray(connectionDetails.channels) && connectionDetails.channels.length > 0
                ? connectionDetails.channels[0]
                : 'System';
            setActiveLocation({ serverId: sid, buffer: firstChan });
        }
        if (connectionDetails.nick) {
            userMetaRef.current[sid] = userMetaRef.current[sid] || {};
            userMetaRef.current[sid][connectionDetails.nick] = {
                hostname: 'jbIRC',
                lastSeen: Date.now(),
            };
        }
    }, [connectionDetails.server, connectionDetails.serverId, connectionDetails.channels]);

    useEffect(() => {
        updateViewportBaseline();
        const onViewportChange = () => updateViewportBaseline();
        window.addEventListener('resize', onViewportChange);
        window.visualViewport?.addEventListener('resize', onViewportChange);
        const handleSettingsChange = () => setSettings(ConfigService.loadSettings());
        const handleFavoritesChange = () => setFavorites(ConfigService.loadFavorites());
        window.addEventListener('jbirc-settings-changed', handleSettingsChange);
        window.addEventListener('jbirc-favorites-changed', handleFavoritesChange);

        if (settingsRef.current.desktopNotifications) {
            ircBridge.requestNotificationPermission().catch(() => {});
        }

        return () => {
            window.removeEventListener('resize', onViewportChange);
            window.visualViewport?.removeEventListener('resize', onViewportChange);
            window.removeEventListener('jbirc-settings-changed', handleSettingsChange);
            window.removeEventListener('jbirc-favorites-changed', handleFavoritesChange);
        };
    }, []);

    // Expire stale typing indicators
    useEffect(() => {
        const timer = setInterval(() => {
            const now = Date.now();
            setServers((prev) => {
                let changed = false;
                const next = { ...prev };
                Object.keys(next).forEach((sid) => {
                    const srv = next[sid];
                    const tMap = srv.typingUsers || {};
                    let srvChanged = false;
                    const nextTMap = { ...tMap };
                    Object.keys(nextTMap).forEach((buf) => {
                        const entries = Object.entries(nextTMap[buf] || {}).filter(([, exp]) => exp > now);
                        if (entries.length !== Object.keys(nextTMap[buf] || {}).length) {
                            srvChanged = true;
                            if (entries.length === 0) {
                                delete nextTMap[buf];
                            } else {
                                nextTMap[buf] = Object.fromEntries(entries);
                            }
                        }
                    });
                    if (srvChanged) {
                        changed = true;
                        next[sid] = { ...srv, typingUsers: nextTMap };
                    }
                });
                return changed ? next : prev;
            });
        }, 2000);
        return () => clearInterval(timer);
    }, []);

    // Auto-join saved favorite channels on newly connected servers
    useEffect(() => {
        if (!isConnected) return;
        const savedFavs = ConfigService.loadFavorites();
        Object.values(servers).forEach((srv) => {
            if (srv.status !== 'connected' || srv.autoJoined) return;
            const serverFavs = savedFavs.channels.filter((fav) => fav.server === srv.server);
            setServers((prev) => ({
                ...prev,
                [srv.id]: prev[srv.id] ? { ...prev[srv.id], autoJoined: true } : prev[srv.id],
            }));
            serverFavs.forEach((fav) => {
                const alreadyIn = (srv.connectionDetails.channels || []).includes(fav.name);
                if (!alreadyIn && fav.name !== 'System') {
                    ircBridge.sendMessage({
                        serverId: srv.id,
                        target: 'System',
                        message: `/join ${fav.name}`,
                    }).catch((err) => console.error('Failed to auto-join favorite:', err));
                }
            });
        });
    }, [isConnected, servers]);

    const getTimeString = useCallback(() => {
        const is12Hour = settingsRef.current.timestampFormat === '12h';
        return new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            hour12: is12Hour,
        });
    }, []);

    const activeServer = servers[activeLocation.serverId] || servers[serverOrder[0]] || null;
    const activeBuffer = activeLocation.buffer || 'System';
    const currentMessages = activeServer?.bufferMessages?.[activeBuffer] || [];
    const currentUsers = activeServer?.bufferUsers?.[activeBuffer] || [];

    const switchLocation = useCallback((serverId, bufferName) => {
        const prevLoc = activeLocationRef.current;
        const prevSrv = serversRef.current[prevLoc.serverId];
        if (prevSrv) {
            const prevMsgs = prevSrv.bufferMessages?.[prevLoc.buffer] || [];
            const lastMsg = prevMsgs[prevMsgs.length - 1];
            setServers((prev) => {
                const s = prev[prevLoc.serverId];
                if (!s || !lastMsg) return prev;
                return {
                    ...prev,
                    [prevLoc.serverId]: {
                        ...s,
                        lastReadMsgId: { ...s.lastReadMsgId, [prevLoc.buffer]: lastMsg.id },
                    },
                };
            });
        }

        setActiveLocation({ serverId, buffer: bufferName });
        setMobileChannelsOpen(false);
        setServers((prev) => {
            const s = prev[serverId];
            if (!s) return prev;
            const nextUnread = s.unreadBuffers.filter((b) => b !== bufferName);
            const nextMentions = { ...s.mentionCounts };
            delete nextMentions[bufferName];
            const msgs = s.bufferMessages?.[bufferName] || [];
            const newest = msgs[msgs.length - 1];
            if (s.caps?.readMarker && newest?.isoTime && bufferName !== 'System') {
                ircBridge.sendMessage({
                    serverId,
                    target: bufferName,
                    message: `/markread ${bufferName} ${newest.isoTime}`,
                }).catch(() => {});
            }
            return {
                ...prev,
                [serverId]: {
                    ...s,
                    unreadBuffers: nextUnread,
                    mentionCounts: nextMentions,
                },
            };
        });
    }, []);

    // Global keyboard shortcuts: Ctrl+F search & Alt+Up/Down buffer navigation
    useEffect(() => {
        const onGlobalKey = (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
                e.preventDefault();
                setSearchOpen(true);
                requestAnimationFrame(() => searchInputRef.current?.focus());
            } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                e.preventDefault();
                const flat = [];
                serverOrderRef.current.forEach((sid) => {
                    const s = serversRef.current[sid];
                    if (s) {
                        s.buffers.forEach((buf) => flat.push({ serverId: sid, buffer: buf }));
                    }
                });
                if (flat.length === 0) return;
                const idx = flat.findIndex(
                    (loc) => loc.serverId === activeLocationRef.current.serverId && loc.buffer === activeLocationRef.current.buffer
                );
                const delta = e.key === 'ArrowUp' ? -1 : 1;
                const next = flat[(idx + delta + flat.length) % flat.length];
                switchLocation(next.serverId, next.buffer);
            }
        };
        window.addEventListener('keydown', onGlobalKey);
        return () => window.removeEventListener('keydown', onGlobalKey);
    }, [switchLocation]);

    // Auto scroll on new messages
    useEffect(() => {
        const el = scrollContainerRef.current;
        if (!el) return;
        if (suppressAutoScrollRef.current) {
            suppressAutoScrollRef.current = false;
            return;
        }
        const isNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        if (!forceScrollRef.current && !isNearBottom) return;
        forceScrollRef.current = false;

        if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = requestAnimationFrame(() => {
            if (scrollContainerRef.current) {
                scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
            }
        });
    }, [currentMessages, activeLocation.serverId, activeBuffer]);

    useEffect(() => {
        return () => {
            if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
            if (historyTimeoutRef.current) clearTimeout(historyTimeoutRef.current);
        };
    }, []);

    // Listen for status updates (reconnects, multi-server handshake completion)
    useEffect(() => {
        const unlisten = ircBridge.onStatus((payload) => {
            const sid = payload?.serverId || serverOrderRef.current[0];
            if (!sid) return;
            const state = payload?.state;
            if (!state) return;

            if (sid === pendingAddServerIdRef.current) {
                if (state === 'connected') {
                    pendingAddServerIdRef.current = '';
                    setConnectModalOpen(false);
                    setConnectModalError('');
                } else if (state === 'error') {
                    setConnectModalError((payload.message || 'Connection failed').replace(/^ERROR:\s*/i, ''));
                }
            }

            setServers((prev) => {
                const srv = prev[sid];
                if (!srv) return prev;
                return {
                    ...prev,
                    [sid]: {
                        ...srv,
                        status: state === 'status' ? srv.status : state,
                        currentNick: payload.nick || srv.currentNick,
                        caps: payload.caps ? { ...srv.caps, ...payload.caps } : srv.caps,
                    },
                };
            });
        });
        return () => unlisten();
    }, []);

    // Listen for all incoming IRC protocol events across all servers
    useEffect(() => {
        const handleIncoming = (msg) => {
            if (!msg) return;
            const sid = msg.serverId || activeLocationRef.current.serverId || serverOrderRef.current[0];
            const srvSnapshot = serversRef.current[sid];
            if (!srvSnapshot) return;

            const myNick = srvSnapshot.currentNick;
            const curLoc = activeLocationRef.current;
            const cfg = settingsRef.current;

            userMetaRef.current[sid] = userMetaRef.current[sid] || {};
            if (msg.nick && msg.nick !== 'System' && msg.nick !== 'Server' && msg.nick !== 'LIST') {
                const prevMeta = userMetaRef.current[sid][msg.nick] || {};
                const spokeNow = msg.type === 'message' || msg.type === 'action';
                userMetaRef.current[sid][msg.nick] = {
                    ...prevMeta,
                    hostname: msg.hostname || prevMeta.hostname || 'unknown',
                    account: msg.account !== undefined ? msg.account : prevMeta.account,
                    away: msg.away !== undefined ? msg.away : prevMeta.away,
                    lastSeen: Date.now(),
                    lastSpokeAt: spokeNow ? Date.now() : prevMeta.lastSpokeAt,
                };
            }

            // BATCH start / end
            if (msg.type === 'batch_start' && msg.batchId) {
                activeBatchesRef.current[`${sid}:${msg.batchId}`] = {
                    type: (msg.batchType || msg.message || '').toLowerCase(),
                    target: msg.target,
                    historyMessages: [],
                };
                return;
            }
            if (msg.type === 'batch_end' && msg.batchId) {
                const batchKey = `${sid}:${msg.batchId}`;
                const batch = activeBatchesRef.current[batchKey];
                delete activeBatchesRef.current[batchKey];
                if (batch && batch.type === 'chathistory') {
                    if (historyTimeoutRef.current) {
                        clearTimeout(historyTimeoutRef.current);
                        historyTimeoutRef.current = null;
                    }
                    const fallbackBuf = batch.target || (curLoc.serverId === sid ? curLoc.buffer : null);
                    const qKey = fallbackBuf ? `${sid}:${fallbackBuf.toLowerCase()}` : null;
                    const queuedEntry = qKey ? chathistoryQueueRef.current[qKey] : null;
                    const queuedBuf = queuedEntry?.bufferName || null;
                    const isAutoLoad = Boolean(queuedEntry?.auto);
                    if (qKey) delete chathistoryQueueRef.current[qKey];

                    if (batch.historyMessages.length > 0 && (queuedBuf || batch.target)) {
                        const destBuf = queuedBuf || batch.target;
                        if (isAutoLoad) {
                            forceScrollRef.current = true;
                        } else {
                            suppressAutoScrollRef.current = true;
                        }
                        setHistoryLoading(false);
                        setHistoryNotice('');
                        setServers((prev) => {
                            const s = prev[sid];
                            if (!s) return prev;
                            const existing = s.bufferMessages[destBuf] || [];
                            const nextMsgs = queuedBuf
                                ? prependCappedMessages(existing, batch.historyMessages)
                                : batch.historyMessages.reduce((acc, m) => appendCappedMessage(acc, m), existing);
                            return {
                                ...prev,
                                [sid]: {
                                    ...s,
                                    bufferMessages: { ...s.bufferMessages, [destBuf]: nextMsgs },
                                },
                            };
                        });
                    } else if (queuedBuf) {
                        serverHistoryExhaustedRef.current[qKey] = true;
                        loadLocalBufferHistory(sid, queuedBuf, { auto: isAutoLoad });
                    }
                }
                return;
            }

            if (msg.extra === 'chathistory_fail') {
                const qKey = `${sid}:${curLoc.buffer.toLowerCase()}`;
                const queuedEntry = chathistoryQueueRef.current[qKey];
                if (queuedEntry) {
                    if (historyTimeoutRef.current) {
                        clearTimeout(historyTimeoutRef.current);
                        historyTimeoutRef.current = null;
                    }
                    delete chathistoryQueueRef.current[qKey];
                    serverHistoryExhaustedRef.current[qKey] = true;
                    loadLocalBufferHistory(sid, queuedEntry.bufferName, { auto: Boolean(queuedEntry.auto) });
                    return;
                }
            }

            // Channel LIST modal events
            if (msg.type === 'list_item') {
                setListModalChannels((prev) => [
                    ...prev,
                    {
                        channel: msg.extra || msg.target,
                        users: msg.channelCount ?? 0,
                        topic: msg.message || '',
                    },
                ]);
                return;
            }
            if (msg.type === 'list_end') {
                setListModalLoading(false);
                return;
            }

            // IRCv3 typing indicator
            if (msg.type === 'typing' && msg.target && msg.nick) {
                const state = msg.message;
                const destBuf = msg.target === myNick ? msg.nick : msg.target;
                setServers((prev) => {
                    const s = prev[sid];
                    if (!s) return prev;
                    const bufTypers = { ...(s.typingUsers?.[destBuf] || {}) };
                    if (state === 'done') {
                        delete bufTypers[msg.nick];
                    } else {
                        bufTypers[msg.nick] = Date.now() + 5500;
                    }
                    return {
                        ...prev,
                        [sid]: {
                            ...s,
                            typingUsers: { ...s.typingUsers, [destBuf]: bufTypers },
                        },
                    };
                });
                return;
            }

            // IRCv3 away-notify / account-notify
            if (msg.type === 'away' && msg.nick) {
                setServers((prev) => {
                    const s = prev[sid];
                    if (!s) return prev;
                    const nextUsers = { ...s.bufferUsers };
                    Object.keys(nextUsers).forEach((buf) => {
                        nextUsers[buf] = (nextUsers[buf] || []).map((u) =>
                            u.nick === msg.nick ? { ...u, away: Boolean(msg.away), awayReason: msg.message || '' } : u
                        );
                    });
                    return { ...prev, [sid]: { ...s, bufferUsers: nextUsers } };
                });
                return;
            }
            if (msg.type === 'account' && msg.nick) {
                setServers((prev) => {
                    const s = prev[sid];
                    if (!s) return prev;
                    const nextUsers = { ...s.bufferUsers };
                    Object.keys(nextUsers).forEach((buf) => {
                        nextUsers[buf] = (nextUsers[buf] || []).map((u) =>
                            u.nick === msg.nick ? { ...u, account: msg.account || null } : u
                        );
                    });
                    return { ...prev, [sid]: { ...s, bufferUsers: nextUsers } };
                });
                return;
            }

            // WHO / WHOIS live user metadata sync
            if (msg.type === 'who_user' && msg.nick) {
                const prevMeta = userMetaRef.current[sid][msg.nick] || {};
                userMetaRef.current[sid][msg.nick] = {
                    ...prevMeta,
                    hostname: msg.hostname || prevMeta.hostname || 'unknown',
                    away: msg.away !== undefined ? Boolean(msg.away) : prevMeta.away,
                };
                setServers((prev) => {
                    const s = prev[sid];
                    if (!s) return prev;
                    const nextUsers = { ...s.bufferUsers };
                    const targetBufs = msg.target ? [msg.target] : Object.keys(nextUsers);
                    targetBufs.forEach((buf) => {
                        if (!nextUsers[buf]) return;
                        nextUsers[buf] = sortUsers(
                            nextUsers[buf].map((u) => {
                                if (u.nick !== msg.nick) return u;
                                return {
                                    ...u,
                                    hostname: msg.hostname || u.hostname,
                                    away: msg.away !== undefined ? Boolean(msg.away) : u.away,
                                    mode: msg.extra && (!u.mode || msg.extra.length > u.mode.length) ? msg.extra : u.mode,
                                };
                            })
                        );
                    });
                    return { ...prev, [sid]: { ...s, bufferUsers: nextUsers } };
                });
                return;
            }

            // Channel mode flags (e.g. +t topic lock)
            if (msg.type === 'channel_mode' && msg.target && msg.extra) {
                const flags = msg.extra.split(/\s+/)[0] || '';
                const tLocked = flags.includes('t') && !flags.startsWith('-');
                setServers((prev) => {
                    const s = prev[sid];
                    if (!s) return prev;
                    return {
                        ...prev,
                        [sid]: {
                            ...s,
                            channelTopicLocked: { ...s.channelTopicLocked, [msg.target]: tLocked },
                        },
                    };
                });
                return;
            }

            // NAMES list (preserve known away/account/host metadata)
            if (msg.type === 'names' && msg.target && Array.isArray(msg.users)) {
                msg.users.forEach((u) => {
                    if (u.hostname) {
                        const prevMeta = userMetaRef.current[sid][u.nick] || {};
                        userMetaRef.current[sid][u.nick] = { ...prevMeta, hostname: u.hostname };
                    }
                });
                setServers((prev) => {
                    const s = prev[sid];
                    if (!s) return prev;
                    const prevByNick = new Map((s.bufferUsers[msg.target] || []).map((u) => [u.nick, u]));
                    const merged = msg.users.map((u) => {
                        const old = prevByNick.get(u.nick);
                        const meta = userMetaRef.current[sid]?.[u.nick];
                        return {
                            ...u,
                            hostname: u.hostname || old?.hostname || meta?.hostname || null,
                            away: u.away ?? old?.away ?? meta?.away ?? false,
                            awayReason: old?.awayReason || '',
                            account: u.account ?? old?.account ?? meta?.account ?? null,
                        };
                    });
                    return {
                        ...prev,
                        [sid]: {
                            ...s,
                            bufferUsers: { ...s.bufferUsers, [msg.target]: sortUsers(merged) },
                        },
                    };
                });
                return;
            }

            // TOPIC updates
            if (msg.type === 'topic' && msg.target) {
                setServers((prev) => {
                    const s = prev[sid];
                    if (!s) return prev;
                    return {
                        ...prev,
                        [sid]: {
                            ...s,
                            bufferTopics: { ...s.bufferTopics, [msg.target]: msg.message || '' },
                        },
                    };
                });
                return;
            }

            // MODE updates (user prefixes + channel +t/-t topic lock)
            if (msg.type === 'mode' && msg.target) {
                const modeTokens = (msg.message || '').replace(/^sets mode\s+/i, '').split(/\s+/)[0] || '';
                let nextTopicLocked = null;
                let adding = true;
                for (const ch of modeTokens) {
                    if (ch === '+') adding = true;
                    else if (ch === '-') adding = false;
                    else if (ch === 't') nextTopicLocked = adding;
                }
                if ((Array.isArray(msg.modeChanges) && msg.modeChanges.length > 0) || nextTopicLocked !== null) {
                    setServers((prev) => {
                        const s = prev[sid];
                        if (!s) return prev;
                        let nextUsers = s.bufferUsers;
                        if (s.bufferUsers[msg.target] && Array.isArray(msg.modeChanges) && msg.modeChanges.length > 0) {
                            const updated = s.bufferUsers[msg.target].map((u) => {
                                let nextMode = u.mode || '';
                                msg.modeChanges.forEach((mc) => {
                                    if (mc.nick === u.nick) {
                                        nextMode = applyPrefixMode(nextMode, mc.prefix, mc.adding);
                                    }
                                });
                                return nextMode !== u.mode ? { ...u, mode: nextMode } : u;
                            });
                            nextUsers = { ...s.bufferUsers, [msg.target]: sortUsers(updated) };
                        }
                        const nextLocks = nextTopicLocked !== null
                            ? { ...s.channelTopicLocked, [msg.target]: nextTopicLocked }
                            : s.channelTopicLocked;
                        return {
                            ...prev,
                            [sid]: {
                                ...s,
                                bufferUsers: nextUsers,
                                channelTopicLocked: nextLocks,
                            },
                        };
                    });
                }
            }

            // Ignore list check on user messages/actions/notices/invites
            if (['message', 'action', 'notice', 'invite'].includes(msg.type)) {
                if (isIgnoredUser(msg.nick, msg.hostname, cfg.ignoreList)) {
                    return;
                }
            }

            // NICK changes across server
            if (msg.type === 'nick') {
                const oldNick = msg.nick;
                const newNick = msg.target;
                if (oldNick && newNick && userMetaRef.current[sid]?.[oldNick]) {
                    userMetaRef.current[sid][newNick] = {
                        ...userMetaRef.current[sid][oldNick],
                        lastSeen: Date.now(),
                    };
                }
                const showJoinPart = cfg.joinPartFilter === 'show' || (cfg.joinPartFilter === 'smart' && oldNick === myNick);
                setServers((prev) => {
                    const s = prev[sid];
                    if (!s) return prev;
                    const nextNick = oldNick === myNick && newNick ? newNick : s.currentNick;
                    const nextUsers = { ...s.bufferUsers };
                    const nextMessages = { ...s.bufferMessages };
                    const affected = Object.keys(nextUsers).filter((buf) =>
                        (nextUsers[buf] || []).some((u) => u.nick === oldNick)
                    );
                    affected.forEach((buf) => {
                        nextUsers[buf] = sortUsers(
                            nextUsers[buf].map((u) => (u.nick === oldNick ? { ...u, nick: newNick } : u))
                        );
                        if (showJoinPart || (Date.now() - (userMetaRef.current[sid]?.[oldNick]?.lastSpokeAt || 0) < 600000)) {
                            nextMessages[buf] = appendCappedMessage(nextMessages[buf], {
                                ...msg,
                                id: `${msgIdRef.current++}-${buf}`,
                                type: 'system',
                                target: buf,
                            });
                        }
                    });
                    return {
                        ...prev,
                        [sid]: {
                            ...s,
                            currentNick: nextNick,
                            bufferUsers: nextUsers,
                            bufferMessages: nextMessages,
                        },
                    };
                });
                return;
            }

            const shouldShowMembershipEvent = (nick) => {
                if (nick === myNick) return true;
                if (cfg.joinPartFilter === 'hide') return false;
                if (cfg.joinPartFilter === 'show') return true;
                const spokeAt = userMetaRef.current[sid]?.[nick]?.lastSpokeAt || 0;
                return Date.now() - spokeAt < 10 * 60 * 1000;
            };

            // QUIT across affected buffers
            if (msg.type === 'quit') {
                const showLine = shouldShowMembershipEvent(msg.nick);
                setServers((prev) => {
                    const s = prev[sid];
                    if (!s) return prev;
                    const nextUsers = { ...s.bufferUsers };
                    const nextMessages = { ...s.bufferMessages };
                    const affected = Object.keys(nextUsers).filter((buf) =>
                        (nextUsers[buf] || []).some((u) => u.nick === msg.nick)
                    );
                    affected.forEach((buf) => {
                        nextUsers[buf] = nextUsers[buf].filter((u) => u.nick !== msg.nick);
                        if (showLine) {
                            nextMessages[buf] = appendCappedMessage(nextMessages[buf], {
                                ...msg,
                                id: `${msgIdRef.current++}-${buf}`,
                                type: 'system',
                                target: buf,
                            });
                        }
                    });
                    return {
                        ...prev,
                        [sid]: { ...s, bufferUsers: nextUsers, bufferMessages: nextMessages },
                    };
                });
                return;
            }

            let targetBuffer = msg.target;
            if (msg.type === 'part' && msg.nick === myNick) {
                setServers((prev) => {
                    const s = prev[sid];
                    if (!s) return prev;
                    return { ...prev, [sid]: { ...s, buffers: s.buffers.filter((b) => b !== targetBuffer) } };
                });
                if (curLoc.serverId === sid && curLoc.buffer === targetBuffer) {
                    setActiveLocation({ serverId: sid, buffer: 'System' });
                }
                return;
            }

            const isDm = targetBuffer === myNick && msg.type !== 'notice';
            if (targetBuffer === myNick) {
                targetBuffer = msg.nick;
            }
            if (!targetBuffer && msg.type === 'status') {
                targetBuffer = curLoc.serverId === sid ? curLoc.buffer : 'System';
            }
            if (!targetBuffer) return;

            const isMembership = msg.type === 'join' || msg.type === 'part' || msg.type === 'kick';
            const displayType = (msg.type === 'join' || msg.type === 'part' || msg.type === 'kick' || msg.type === 'mode')
                ? 'system'
                : msg.type;
            const displayMsg = { ...msg, type: displayType, id: msgIdRef.current++ };

            // Buffer batched chathistory prepend requests cleanly
            if (msg.batchId && activeBatchesRef.current[`${sid}:${msg.batchId}`]?.type === 'chathistory') {
                const batchEntry = activeBatchesRef.current[`${sid}:${msg.batchId}`];
                const qKey = `${sid}:${targetBuffer.toLowerCase()}`;
                if (chathistoryQueueRef.current[qKey]) {
                    batchEntry.target = chathistoryQueueRef.current[qKey].bufferName;
                    batchEntry.historyMessages.push(displayMsg);
                    return;
                }
            }

            const isViewingNow = curLoc.serverId === sid && curLoc.buffer === targetBuffer;
            const isBatchReplay = Boolean(msg.batchId);
            const isMention =
                !isBatchReplay &&
                (msg.type === 'message' || msg.type === 'action' || msg.type === 'notice') &&
                msg.nick !== myNick &&
                (matchesHighlight(msg.message, myNick, cfg.highlightWords) || isDm);

            if (isMention && cfg.desktopNotifications && (document.hidden || !isViewingNow)) {
                ircBridge.requestAttention();
                ircBridge.notify({
                    title: `${msg.nick} (${targetBuffer})`,
                    body: msg.message.slice(0, 140),
                    vibrate: cfg.vibrateOnMention !== false,
                });
            } else if (isMention && cfg.vibrateOnMention !== false && (document.hidden || !isViewingNow)) {
                navigator.vibrate?.(45);
            }
            if (isMention && cfg.soundOnMention && (document.hidden || !isViewingNow)) {
                playMentionChime();
            }

            setServers((prev) => {
                const s = prev[sid];
                if (!s) return prev;
                const nextBuffers = s.buffers.includes(targetBuffer) ? s.buffers : [...s.buffers, targetBuffer];
                const nextMessages = { ...s.bufferMessages };
                if (!isMembership || msg.type === 'kick' || shouldShowMembershipEvent(msg.nick)) {
                    nextMessages[targetBuffer] = appendCappedMessage(nextMessages[targetBuffer], displayMsg);
                }

                const nextUnread = (!isViewingNow && !isBatchReplay && !isMembership)
                    ? (s.unreadBuffers.includes(targetBuffer) ? s.unreadBuffers : [...s.unreadBuffers, targetBuffer])
                    : s.unreadBuffers;
                const nextMentions = { ...s.mentionCounts };
                if (isMention && !isViewingNow) {
                    nextMentions[targetBuffer] = (nextMentions[targetBuffer] || 0) + 1;
                }

                const nextUsers = { ...s.bufferUsers };
                if (msg.type === 'part' || msg.type === 'kick') {
                    nextUsers[targetBuffer] = (nextUsers[targetBuffer] || []).filter((u) => u.nick !== msg.nick);
                } else if (msg.type === 'join') {
                    const list = nextUsers[targetBuffer] || [];
                    const meta = userMetaRef.current[sid]?.[msg.nick];
                    if (!list.find((u) => u.nick === msg.nick)) {
                        nextUsers[targetBuffer] = sortUsers([
                            ...list,
                            {
                                nick: msg.nick,
                                mode: '',
                                hostname: msg.hostname || meta?.hostname || null,
                                account: msg.account || meta?.account || null,
                                away: meta?.away || false,
                            },
                        ]);
                    }
                } else if (msg.nick && msg.type !== 'system' && msg.type !== 'status' && msg.type !== 'notice' && msg.type !== 'invite') {
                    const list = nextUsers[targetBuffer] || [];
                    if (!list.find((u) => u.nick === msg.nick)) {
                        nextUsers[targetBuffer] = sortUsers([...list, { nick: msg.nick, mode: '' }]);
                    }
                }

                // Clear typing indicator when user sends a real message
                const nextTyping = { ...s.typingUsers };
                if ((msg.type === 'message' || msg.type === 'action') && nextTyping[targetBuffer]?.[msg.nick]) {
                    const copy = { ...nextTyping[targetBuffer] };
                    delete copy[msg.nick];
                    nextTyping[targetBuffer] = copy;
                }

                return {
                    ...prev,
                    [sid]: {
                        ...s,
                        buffers: nextBuffers,
                        bufferMessages: nextMessages,
                        bufferUsers: nextUsers,
                        unreadBuffers: nextUnread,
                        mentionCounts: nextMentions,
                        typingUsers: nextTyping,
                    },
                };
            });
        };

        const unlisten = ircBridge.onMessage(handleIncoming);
        return () => unlisten();
    }, []);

    const handleUserClick = useCallback((e, nick) => {
        if (!nick || nick === 'System' || nick === 'Server' || nick === 'Topic' || nick === 'WHOIS' || nick === 'MOTD') return;
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        let left = rect.left;
        if (left + 240 > window.innerWidth) left = window.innerWidth - 250;
        if (left < 10) left = 10;

        let top = rect.bottom + 8;
        let placement = 'bottom';
        if (top + 210 > window.innerHeight) {
            top = rect.top - 195;
            placement = 'top';
        }
        if (top < 10) top = 10;

        const sid = activeLocationRef.current.serverId;
        const buf = activeLocationRef.current.buffer;
        const meta = userMetaRef.current[sid]?.[nick];
        const chanUser = (serversRef.current[sid]?.bufferUsers?.[buf] || []).find((u) => u.nick === nick);

        setUserPopup({
            nick,
            serverId: sid,
            buffer: buf,
            x: left,
            y: top,
            placement,
            hostname: meta?.hostname || 'Unknown',
            account: chanUser?.account || meta?.account || null,
            away: chanUser?.away || meta?.away || false,
            awayReason: chanUser?.awayReason || '',
            mode: chanUser?.mode || '',
            lastSeen: meta?.lastSeen || null,
        });
    }, []);

    const closeBuffer = (sid, bufferName, e) => {
        e?.stopPropagation();
        if (bufferName === 'System') return;
        if (bufferName.startsWith('#') || bufferName.startsWith('&')) {
            const partReason = settingsRef.current.defaultPartMessage || '';
            ircBridge.sendMessage({
                serverId: sid,
                target: bufferName,
                message: partReason ? `/part ${bufferName} ${partReason}` : `/part ${bufferName}`,
            }).catch((err) => console.error('Part error:', err));
        }
        setServers((prev) => {
            const s = prev[sid];
            if (!s) return prev;
            return {
                ...prev,
                [sid]: {
                    ...s,
                    buffers: s.buffers.filter((b) => b !== bufferName),
                    unreadBuffers: s.unreadBuffers.filter((b) => b !== bufferName),
                },
            };
        });
        if (activeLocationRef.current.serverId === sid && activeLocationRef.current.buffer === bufferName) {
            setActiveLocation({ serverId: sid, buffer: 'System' });
        }
    };

    const disconnectServerTab = async (sid, e) => {
        e?.stopPropagation();
        if (serverOrderRef.current.length <= 1) {
            onDisconnect();
            return;
        }
        await ircBridge.disconnect(sid).catch(() => {});
        setServers((prev) => {
            const next = { ...prev };
            delete next[sid];
            return next;
        });
        setServerOrder((prev) => {
            const remaining = prev.filter((id) => id !== sid);
            if (activeLocationRef.current.serverId === sid && remaining.length > 0) {
                setActiveLocation({ serverId: remaining[0], buffer: 'System' });
            }
            return remaining;
        });
    };

    const handleQuickJoin = (sid, e) => {
        e.preventDefault();
        const target = joinChannelName.trim();
        if (!target) return;
        setJoinChannelName('');
        setJoinPromptServerId(null);
        setServers((prev) => {
            const s = prev[sid];
            if (!s) return prev;
            return {
                ...prev,
                [sid]: {
                    ...s,
                    buffers: s.buffers.includes(target) ? s.buffers : [...s.buffers, target],
                },
            };
        });
        switchLocation(sid, target);
        if (target.startsWith('#') || target.startsWith('&')) {
            ircBridge.sendMessage({ serverId: sid, target: 'System', message: `/join ${target}` })
                .catch((err) => console.error('Join error:', err));
        }
    };

    const clickFavorite = (sid, bufferName) => {
        const srv = serversRef.current[sid];
        if (srv && !srv.buffers.includes(bufferName)) {
            setServers((prev) => ({
                ...prev,
                [sid]: { ...prev[sid], buffers: [...prev[sid].buffers, bufferName] },
            }));
            if (bufferName.startsWith('#') || bufferName.startsWith('&')) {
                ircBridge.sendMessage({ serverId: sid, target: 'System', message: `/join ${bufferName}` })
                    .catch((err) => console.error('Join error:', err));
            }
        }
        switchLocation(sid, bufferName);
    };

    const handleAddServerConnect = async (details) => {
        const uniqueId = details.serverId || `${details.server}:${details.port}:${Date.now()}`;
        const req = { ...details, serverId: uniqueId };
        pendingAddServerIdRef.current = uniqueId;
        setConnectModalError('');

        setServers((prev) => ({
            ...prev,
            [uniqueId]: createServerState(req, {}, 'connecting'),
        }));
        setServerOrder((prev) => (prev.includes(uniqueId) ? prev : [...prev, uniqueId]));
        setActiveLocation({ serverId: uniqueId, buffer: Array.isArray(req.channels) && req.channels[0] ? req.channels[0] : 'System' });

        try {
            await ircBridge.connect(req);
        } catch (err) {
            const msg = typeof err === 'string' ? err : (err?.message || 'Connection failed');
            setConnectModalError(msg);
        }
    };

    const handleTypingActivity = useCallback((state) => {
        if (!settingsRef.current.typingIndicators) return;
        const loc = activeLocationRef.current;
        const srv = serversRef.current[loc.serverId];
        if (!srv || !srv.caps?.messageTags || loc.buffer === 'System') return;
        const now = Date.now();
        if (state === 'active' && now - lastTypingSentRef.current < 3500) return;
        if (state === 'active') lastTypingSentRef.current = now;
        ircBridge.sendMessage({
            serverId: loc.serverId,
            target: loc.buffer,
            message: `/typing ${state}`,
        }).catch(() => {});
    }, []);

    const handleSubmitText = useCallback(async (rawText) => {
        const trimmed = rawText.trim();
        if (!trimmed) return;

        const { serverId: sid, buffer: targetBuf } = activeLocationRef.current;
        const srv = serversRef.current[sid];
        if (!srv) return;
        const myNick = srv.currentNick;
        const serverName = srv.server;
        const timeStr = getTimeString();
        const echoCap = Boolean(srv.caps?.echoMessage);
        forceScrollRef.current = true;

        const appendLocalSystem = (buf, text, nick = 'System', type = 'system') => {
            setServers((prev) => {
                const s = prev[sid];
                if (!s) return prev;
                return {
                    ...prev,
                    [sid]: {
                        ...s,
                        bufferMessages: {
                            ...s.bufferMessages,
                            [buf]: appendCappedMessage(s.bufferMessages[buf], {
                                id: msgIdRef.current++,
                                nick,
                                message: text,
                                time: timeStr,
                                type,
                            }),
                        },
                    },
                };
            });
        };

        if (trimmed === '/clear') {
            setServers((prev) => ({
                ...prev,
                [sid]: {
                    ...prev[sid],
                    bufferMessages: { ...prev[sid].bufferMessages, [targetBuf]: [] },
                },
            }));
            return;
        }

        if (trimmed === '/fav') {
            if (targetBuf === 'System') return;
            const wasFav = ConfigService.loadFavorites().channels.some(
                (c) => c.server === serverName && c.name === targetBuf
            );
            ConfigService.toggleFavoriteChannel(serverName, targetBuf);
            appendLocalSystem(targetBuf, `${targetBuf} ${wasFav ? 'removed from' : 'added to'} favorites.`);
            return;
        }

        if (trimmed === '/ignore' || trimmed.startsWith('/ignore ')) {
            const entry = trimmed.slice(7).trim();
            if (!entry) return;
            const cur = ConfigService.loadSettings();
            const list = Array.isArray(cur.ignoreList) ? [...cur.ignoreList] : [];
            if (!list.some((x) => x.toLowerCase() === entry.toLowerCase())) {
                list.push(entry);
                ConfigService.saveSettings({ ...cur, ignoreList: list });
            }
            appendLocalSystem(targetBuf, `Added '${entry}' to local ignore list.`);
            return;
        }

        if (trimmed === '/unignore' || trimmed.startsWith('/unignore ')) {
            const entry = trimmed.slice(9).trim();
            if (!entry) return;
            const cur = ConfigService.loadSettings();
            const list = (cur.ignoreList || []).filter((x) => x.toLowerCase() !== entry.toLowerCase());
            ConfigService.saveSettings({ ...cur, ignoreList: list });
            appendLocalSystem(targetBuf, `Removed '${entry}' from ignore list.`);
            return;
        }

        if (trimmed === '/list' || trimmed.startsWith('/list ')) {
            setListModalServerId(sid);
            setListModalChannels([]);
            setListModalLoading(true);
            setListModalOpen(true);
        } else if (trimmed.startsWith('/msg ')) {
            const parts = trimmed.split(/\s+/);
            if (parts.length >= 3) {
                const targetNick = parts[1];
                const msgContent = trimmed.slice(trimmed.indexOf(targetNick) + targetNick.length).trim();
                setServers((prev) => ({
                    ...prev,
                    [sid]: {
                        ...prev[sid],
                        buffers: prev[sid].buffers.includes(targetNick) ? prev[sid].buffers : [...prev[sid].buffers, targetNick],
                    },
                }));
                if (!echoCap) appendLocalSystem(targetNick, msgContent, myNick, 'message');
            }
        } else if (trimmed.startsWith('/query ') || trimmed.startsWith('/q ')) {
            const parts = trimmed.split(/\s+/);
            if (parts.length >= 2) {
                const targetNick = parts[1];
                setServers((prev) => ({
                    ...prev,
                    [sid]: {
                        ...prev[sid],
                        buffers: prev[sid].buffers.includes(targetNick) ? prev[sid].buffers : [...prev[sid].buffers, targetNick],
                    },
                }));
                switchLocation(sid, targetNick);
                if (parts.length < 3) return;
                const msgContent = trimmed.slice(trimmed.indexOf(targetNick) + targetNick.length).trim();
                if (!echoCap) appendLocalSystem(targetNick, msgContent, myNick, 'message');
            } else {
                return;
            }
        } else if (trimmed.startsWith('/notice ')) {
            const parts = trimmed.split(/\s+/);
            if (parts.length >= 3 && !echoCap) {
                const noticeTarget = parts[1];
                const msgContent = trimmed.slice(trimmed.indexOf(noticeTarget) + noticeTarget.length).trim();
                const displayTarget = noticeTarget !== 'System' ? noticeTarget : targetBuf;
                if (displayTarget && displayTarget !== 'System') {
                    appendLocalSystem(displayTarget, msgContent, myNick, 'notice');
                }
            }
        } else if (trimmed.startsWith('/join ') || trimmed.startsWith('/j ')) {
            const parts = trimmed.split(/\s+/);
            if (parts.length >= 2) {
                const channel = parts[1];
                setServers((prev) => ({
                    ...prev,
                    [sid]: {
                        ...prev[sid],
                        buffers: prev[sid].buffers.includes(channel) ? prev[sid].buffers : [...prev[sid].buffers, channel],
                    },
                }));
                switchLocation(sid, channel);
            }
        } else if (trimmed === '/part' || trimmed.startsWith('/part ')) {
            const parts = trimmed.split(/\s+/);
            const target = parts.length >= 2 && (parts[1].startsWith('#') || parts[1].startsWith('&'))
                ? parts[1]
                : targetBuf;
            if (target !== 'System') {
                setServers((prev) => ({
                    ...prev,
                    [sid]: { ...prev[sid], buffers: prev[sid].buffers.filter((b) => b !== target) },
                }));
                if (targetBuf === target) switchLocation(sid, 'System');
            }
        } else if (trimmed.startsWith('/nick ')) {
            const parts = trimmed.split(/\s+/);
            if (parts.length >= 2) {
                const newNick = parts[1];
                setServers((prev) => {
                    const s = prev[sid];
                    if (!s) return prev;
                    const nextUsers = { ...s.bufferUsers };
                    Object.keys(nextUsers).forEach((k) => {
                        nextUsers[k] = sortUsers(nextUsers[k].map((u) => (u.nick === myNick ? { ...u, nick: newNick } : u)));
                    });
                    return { ...prev, [sid]: { ...s, currentNick: newNick, bufferUsers: nextUsers } };
                });
                appendLocalSystem(targetBuf, `You are now known as ${newNick}`);
            }
        } else if (trimmed.startsWith('/me ')) {
            if (targetBuf !== 'System' && !echoCap) {
                appendLocalSystem(targetBuf, trimmed.slice(4), myNick, 'action');
            }
        } else if (!trimmed.startsWith('/')) {
            if (targetBuf !== 'System' && !echoCap) {
                appendLocalSystem(targetBuf, rawText, myNick, 'message');
            }
        }

        try {
            await ircBridge.sendMessage({ serverId: sid, target: targetBuf, message: trimmed });
        } catch (err) {
            const errMsg = typeof err === 'string' ? err : (err?.message || 'Failed to send message');
            appendLocalSystem(targetBuf, `Send failed: ${errMsg}`);
        }
    }, [getTimeString, switchLocation]);

    const loadLocalBufferHistory = useCallback(async (sid, bufferName, { auto = false } = {}) => {
        const srv = serversRef.current[sid];
        if (!srv || !bufferName || bufferName === 'System') {
            setHistoryLoading(false);
            return;
        }
        const offsetKey = `${sid}:${bufferName.toLowerCase()}`;
        if (localHistoryInFlightRef.current[offsetKey]) {
            return;
        }
        localHistoryInFlightRef.current[offsetKey] = true;
        const currentOffset = localHistoryOffsetRef.current[offsetKey] || 0;
        try {
            const entries = await ircBridge.readBufferHistory({
                target: bufferName,
                myNick: srv.currentNick,
                limit: 40,
                offset: currentOffset,
            });
            if (!entries || entries.length === 0) {
                if (!auto) setHistoryNotice('No earlier messages found.');
                return;
            }
            localHistoryOffsetRef.current[offsetKey] = currentOffset + entries.length;
            const formatted = entries.map((e) => ({
                ...e,
                id: msgIdRef.current++,
            }));
            if (auto) {
                forceScrollRef.current = true;
            } else {
                suppressAutoScrollRef.current = true;
            }
            setServers((prev) => {
                const s = prev[sid];
                if (!s) return prev;
                const existing = s.bufferMessages[bufferName] || [];
                return {
                    ...prev,
                    [sid]: {
                        ...s,
                        bufferMessages: {
                            ...s.bufferMessages,
                            [bufferName]: prependCappedMessages(existing, formatted),
                        },
                    },
                };
            });
            setHistoryNotice('');
        } catch {
            if (!auto) setHistoryNotice('Could not read local history.');
        } finally {
            delete localHistoryInFlightRef.current[offsetKey];
            setHistoryLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!userPopup) return;
        const onPointerDown = (e) => {
            if (userPopupRef.current && !userPopupRef.current.contains(e.target)) {
                setUserPopup(null);
            }
        };
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                setUserPopup(null);
            }
        };
        document.addEventListener('pointerdown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown, true);
            document.removeEventListener('keydown', onKeyDown, true);
        };
    }, [userPopup]);

    const requestBufferHistory = useCallback((srv, bufferName, { auto = false } = {}) => {
        if (!srv || !bufferName || bufferName === 'System') return;
        const qKey = `${srv.id}:${bufferName.toLowerCase()}`;
        setHistoryLoading(true);
        if (!auto) setHistoryNotice('');

        if (srv.caps?.chathistory && !serverHistoryExhaustedRef.current[qKey]) {
            const msgs = srv.bufferMessages?.[bufferName] || [];
            const oldestServerMsg = msgs.find((m) => m.isoTime && m.type !== 'system');
            const selector = oldestServerMsg?.isoTime || '*';
            chathistoryQueueRef.current[qKey] = { bufferName, auto };
            if (historyTimeoutRef.current) clearTimeout(historyTimeoutRef.current);
            historyTimeoutRef.current = setTimeout(() => {
                const pending = chathistoryQueueRef.current[qKey];
                if (pending) {
                    delete chathistoryQueueRef.current[qKey];
                    serverHistoryExhaustedRef.current[qKey] = true;
                    loadLocalBufferHistory(srv.id, pending.bufferName, { auto: Boolean(pending.auto) });
                }
            }, 2200);

            ircBridge.sendMessage({
                serverId: srv.id,
                target: bufferName,
                message: `/chathistory ${bufferName} ${selector} 50`,
            }).catch(() => {
                if (historyTimeoutRef.current) {
                    clearTimeout(historyTimeoutRef.current);
                    historyTimeoutRef.current = null;
                }
                delete chathistoryQueueRef.current[qKey];
                loadLocalBufferHistory(srv.id, bufferName, { auto });
            });
        } else {
            loadLocalBufferHistory(srv.id, bufferName, { auto });
        }
    }, [loadLocalBufferHistory]);

    const handleLoadEarlierHistory = () => {
        if (!activeServer || activeBuffer === 'System' || historyLoading) return;
        requestBufferHistory(activeServer, activeBuffer, { auto: false });
    };

    // Auto-load chat history on opening a buffer when enabled in Settings -> Behavior
    useEffect(() => {
        if (!settings.autoLoadHistory || !activeServer || activeBuffer === 'System') return;
        if (activeServer.status !== 'connected') return;
        const autoKey = `${activeServer.id}:${activeBuffer.toLowerCase()}`;
        if (autoLoadedBuffersRef.current[autoKey]) return;
        autoLoadedBuffersRef.current[autoKey] = true;
        requestBufferHistory(activeServer, activeBuffer, { auto: true });
    }, [settings.autoLoadHistory, activeServer?.id, activeServer?.status, activeBuffer, requestBufferHistory]);

    const handleSaveTopicEdit = (e) => {
        e.preventDefault();
        if (!activeServer || activeBuffer === 'System') return;
        const nextTopic = topicDraft.trim();
        setEditingTopic(false);
        ircBridge.sendMessage({
            serverId: activeServer.id,
            target: activeBuffer,
            message: `/topic ${nextTopic}`,
        }).catch(() => {});
    };

    // Search matches in active buffer
    const searchMatches = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!searchOpen || !q) return [];
        return currentMessages
            .filter((m) =>
                (m.message && m.message.toLowerCase().includes(q)) ||
                (m.nick && m.nick.toLowerCase().includes(q))
            )
            .map((m) => m.id);
    }, [searchOpen, searchQuery, currentMessages]);

    const activeSearchMatchId = searchMatches.length > 0
        ? searchMatches[searchMatchIdx % searchMatches.length]
        : null;

    useEffect(() => {
        if (activeSearchMatchId == null || !scrollContainerRef.current) return;
        const el = scrollContainerRef.current.querySelector(`[data-msg-id="${CSS.escape(String(activeSearchMatchId))}"]`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, [activeSearchMatchId, searchMatchIdx]);

    const handleOpenLogs = async (e) => {
        e.preventDefault();
        try {
            const res = await ircBridge.openLogs();
            if (!res?.opened) {
                const text = await ircBridge.readLogs(400);
                setLogsContent(text || 'No chat logs recorded yet.');
                setLogsModalOpen(true);
            }
        } catch {
            const text = await ircBridge.readLogs(400).catch(() => '');
            setLogsContent(text || 'No chat logs recorded yet.');
            setLogsModalOpen(true);
        }
    };

    const handleClearLogs = async () => {
        try {
            await ircBridge.clearLogs();
            setLogsContent('Logs cleared.');
        } catch (err) {
            console.error('Failed to clear logs:', err);
        }
    };

    // Swipe drawer gestures
    const clearDragStyles = useCallback(() => {
        [
            channelsWrapperRef.current,
            channelsBackdropRef.current,
            channelsPanelRef.current,
            usersWrapperRef.current,
            usersBackdropRef.current,
            usersPanelRef.current,
        ].forEach((el) => {
            if (!el) return;
            el.style.transitionDuration = '';
            el.style.transform = '';
            el.style.opacity = '';
            el.style.pointerEvents = '';
        });
    }, []);

    const handleTouchStart = useCallback((e) => {
        if (window.innerWidth >= 768 || settingsRef.current.mobileSwipeDrawers === false || userPopup || isSettingsOpen || logsModalOpen || listModalOpen || connectModalOpen || isKeyboardOpen()) {
            dragStateRef.current = null;
            return;
        }
        if (e.touches.length !== 1) {
            dragStateRef.current = null;
            return;
        }
        const touch = e.touches[0];
        dragStateRef.current = {
            startX: touch.clientX,
            startY: touch.clientY,
            lastX: touch.clientX,
            startTime: Date.now(),
            mode: null,
            progress: mobileChannelsOpen || mobileUsersOpen ? 1 : 0,
        };
    }, [userPopup, isSettingsOpen, logsModalOpen, listModalOpen, connectModalOpen, mobileChannelsOpen, mobileUsersOpen]);

    const handleTouchMove = useCallback((e) => {
        const drag = dragStateRef.current;
        if (!drag || e.touches.length !== 1) return;
        if (isKeyboardOpen()) {
            clearDragStyles();
            dragStateRef.current = null;
            return;
        }

        const touch = e.touches[0];
        const dx = touch.clientX - drag.startX;
        const dy = touch.clientY - drag.startY;
        drag.lastX = touch.clientX;

        if (!drag.mode) {
            if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
            if (Math.abs(dy) > Math.abs(dx) * 1.1) {
                dragStateRef.current = null;
                return;
            }

            if (mobileChannelsOpen && dx < 0) {
                drag.mode = 'close-channels';
            } else if (mobileUsersOpen && dx > 0) {
                drag.mode = 'close-users';
            } else if (!mobileChannelsOpen && !mobileUsersOpen) {
                drag.mode = dx > 0 ? 'open-channels' : 'open-users';
            } else {
                dragStateRef.current = null;
                return;
            }

            const wrapper = drag.mode.includes('channels') ? channelsWrapperRef.current : usersWrapperRef.current;
            const backdrop = drag.mode.includes('channels') ? channelsBackdropRef.current : usersBackdropRef.current;
            const panel = drag.mode.includes('channels') ? channelsPanelRef.current : usersPanelRef.current;
            if (wrapper) {
                wrapper.style.transitionDuration = '0ms';
                wrapper.style.opacity = '1';
                wrapper.style.pointerEvents = 'auto';
            }
            if (backdrop) backdrop.style.transitionDuration = '0ms';
            if (panel) panel.style.transitionDuration = '0ms';
        }

        if (drag.mode === 'open-channels') {
            const offset = Math.max(0, Math.min(CHANNELS_DRAWER_WIDTH, dx));
            drag.progress = offset / CHANNELS_DRAWER_WIDTH;
            if (channelsPanelRef.current) channelsPanelRef.current.style.transform = `translate3d(${offset - CHANNELS_DRAWER_WIDTH}px, 0, 0)`;
            if (channelsBackdropRef.current) channelsBackdropRef.current.style.opacity = String(drag.progress);
        } else if (drag.mode === 'close-channels') {
            const offset = Math.min(0, Math.max(-CHANNELS_DRAWER_WIDTH, dx));
            drag.progress = 1 + offset / CHANNELS_DRAWER_WIDTH;
            if (channelsPanelRef.current) channelsPanelRef.current.style.transform = `translate3d(${offset}px, 0, 0)`;
            if (channelsBackdropRef.current) channelsBackdropRef.current.style.opacity = String(drag.progress);
        } else if (drag.mode === 'open-users') {
            const offset = Math.min(0, Math.max(-USERS_DRAWER_WIDTH, dx));
            drag.progress = -offset / USERS_DRAWER_WIDTH;
            if (usersPanelRef.current) usersPanelRef.current.style.transform = `translate3d(${USERS_DRAWER_WIDTH + offset}px, 0, 0)`;
            if (usersBackdropRef.current) usersBackdropRef.current.style.opacity = String(drag.progress);
        } else if (drag.mode === 'close-users') {
            const offset = Math.max(0, Math.min(USERS_DRAWER_WIDTH, dx));
            drag.progress = 1 - offset / USERS_DRAWER_WIDTH;
            if (usersPanelRef.current) usersPanelRef.current.style.transform = `translate3d(${offset}px, 0, 0)`;
            if (usersBackdropRef.current) usersBackdropRef.current.style.opacity = String(drag.progress);
        }
    }, [clearDragStyles, mobileChannelsOpen, mobileUsersOpen]);

    const handleTouchEnd = useCallback(() => {
        const drag = dragStateRef.current;
        dragStateRef.current = null;
        if (!drag || !drag.mode) {
            clearDragStyles();
            return;
        }
        const dx = drag.lastX - drag.startX;
        const elapsed = Math.max(1, Date.now() - drag.startTime);
        const fastFlick = Math.abs(dx) > 36 && Math.abs(dx) / elapsed > 0.35;
        clearDragStyles();

        if (drag.mode === 'open-channels') setMobileChannelsOpen(drag.progress > 0.35 || (fastFlick && dx > 0));
        else if (drag.mode === 'close-channels') setMobileChannelsOpen(!(drag.progress < 0.65 || (fastFlick && dx < 0)));
        else if (drag.mode === 'open-users') setMobileUsersOpen(drag.progress > 0.35 || (fastFlick && dx < 0));
        else if (drag.mode === 'close-users') setMobileUsersOpen(!(drag.progress < 0.65 || (fastFlick && dx > 0)));
    }, [clearDragStyles]);

    const handleTouchCancel = useCallback(() => {
        dragStateRef.current = null;
        clearDragStyles();
    }, [clearDragStyles]);

    const fontSizes = { small: 'text-xs', normal: 'text-[13px]', large: 'text-sm' };
    const typingList = activeServer ? Object.keys(activeServer.typingUsers?.[activeBuffer] || {}) : [];
    const activeTopic = activeServer?.bufferTopics?.[activeBuffer] || '';
    const lastReadId = activeServer?.lastReadMsgId?.[activeBuffer] ?? null;

    const renderChannelsSidebar = () => (
        <div className="w-64 md:w-56 bg-neutral-900 border-r border-neutral-800 flex flex-col h-full">
            <div className="h-10 flex justify-between items-center px-3 bg-neutral-900 border-b border-neutral-800 font-semibold text-gray-100 tracking-wide shrink-0">
                <span className="text-xs uppercase tracking-widest text-neutral-400">Networks</span>
                <button
                    type="button"
                    onClick={() => { setConnectModalError(''); setConnectModalOpen(true); }}
                    className="text-[10px] font-mono px-2 py-0.5 border border-neutral-700 text-neutral-300 hover:border-neutral-500 hover:text-white uppercase"
                    title="Connect to another IRC server"
                >
                    + Server
                </button>
            </div>

            <div className="flex-1 overflow-y-auto py-2 space-y-4">
                {serverOrder.map((sid) => {
                    const srv = servers[sid];
                    if (!srv) return null;
                    const srvFavs = favorites.channels.filter((c) => c.server === srv.server).map((c) => c.name);
                    const regularBuffers = srv.buffers.filter((b) => !srvFavs.includes(b));
                    const isSrvFav = favorites.servers.includes(srv.server);
                    const statusColor =
                        srv.status === 'connected'
                            ? theme.hex
                            : srv.status === 'reconnecting' || srv.status === 'connecting'
                                ? '#eab308'
                                : '#ef4444';

                    return (
                        <div key={sid}>
                            <div className="px-3 py-1.5 flex items-center justify-between gap-1 text-xs font-semibold text-gray-200 border-b border-neutral-800/60 mx-1">
                                <button
                                    type="button"
                                    onClick={() => switchLocation(sid, 'System')}
                                    className="flex items-center truncate min-w-0 flex-1 text-left"
                                >
                                    <span
                                        className="w-2 h-2 rounded-full mr-2 shrink-0"
                                        style={{ backgroundColor: statusColor, boxShadow: `0 0 6px ${statusColor}99` }}
                                    />
                                    <span className="truncate">{srv.server}</span>
                                </button>
                                <div className="flex items-center gap-1 shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setListModalServerId(sid);
                                            setListModalChannels([]);
                                            setListModalLoading(true);
                                            setListModalOpen(true);
                                            ircBridge.sendMessage({ serverId: sid, target: 'System', message: '/list' }).catch(() => setListModalLoading(false));
                                        }}
                                        className="text-[10px] text-neutral-500 hover:text-white px-1"
                                        title="Browse channels (/list)"
                                    >
                                        ≡
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setJoinPromptServerId((cur) => (cur === sid ? null : sid))}
                                        className="text-xs text-neutral-500 hover:text-white px-1 leading-none"
                                        title="Join channel or query"
                                    >
                                        {joinPromptServerId === sid ? '−' : '+'}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => ConfigService.toggleFavoriteServer(srv.server)}
                                        className={isSrvFav ? 'text-yellow-500 hover:text-yellow-400 text-[11px]' : 'text-neutral-600 hover:text-yellow-500 text-[11px]'}
                                        title={isSrvFav ? 'Unfavorite Server' : 'Favorite Server'}
                                    >
                                        {isSrvFav ? '★' : '☆'}
                                    </button>
                                    {serverOrder.length > 1 && (
                                        <button
                                            type="button"
                                            onClick={(e) => disconnectServerTab(sid, e)}
                                            className="text-[11px] text-neutral-600 hover:text-red-400 px-0.5 leading-none"
                                            title="Disconnect server"
                                        >
                                            ×
                                        </button>
                                    )}
                                </div>
                            </div>

                            {joinPromptServerId === sid && (
                                <form onSubmit={(e) => handleQuickJoin(sid, e)} className="mx-2 mt-1.5 mb-1 flex gap-1">
                                    <input
                                        type="text"
                                        value={joinChannelName}
                                        onChange={(e) => setJoinChannelName(e.target.value)}
                                        placeholder="#channel or nick"
                                        autoFocus
                                        className="flex-1 min-w-0 bg-neutral-950 border border-neutral-800 focus:border-neutral-600 px-2 py-1 text-xs font-mono text-white outline-none"
                                    />
                                    <button
                                        type="submit"
                                        className="px-2 py-1 text-[10px] font-mono uppercase bg-neutral-950 border border-neutral-800 hover:border-neutral-600 text-neutral-300 hover:text-white"
                                    >
                                        Go
                                    </button>
                                </form>
                            )}

                            <div className="mt-1">
                                {srvFavs.map((buffer) => {
                                    const isOpen = srv.buffers.includes(buffer);
                                    const isActive = activeLocation.serverId === sid && activeBuffer === buffer;
                                    const isUnread = srv.unreadBuffers.includes(buffer);
                                    const mentions = srv.mentionCounts[buffer] || 0;
                                    return (
                                        <div
                                            key={`fav-${sid}-${buffer}`}
                                            onClick={() => clickFavorite(sid, buffer)}
                                            className={`mx-2 px-3 py-1 mb-0.5 flex justify-between items-center cursor-pointer transition-colors group ${
                                                isActive
                                                    ? 'bg-neutral-800 text-white border-l-2'
                                                    : 'text-gray-400 hover:bg-neutral-800 hover:text-gray-200 border-l-2 border-transparent'
                                            } ${!isOpen ? 'opacity-60 hover:opacity-100' : ''}`}
                                            style={{ borderColor: isActive ? theme.hex : 'transparent' }}
                                        >
                                            <span className={`font-mono truncate flex-1 ${isUnread ? 'text-white font-bold' : ''}`}>
                                                {buffer}
                                            </span>
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        ConfigService.toggleFavoriteChannel(srv.server, buffer);
                                                    }}
                                                    className="text-[10px] text-yellow-500 hover:text-yellow-400"
                                                >
                                                    ★
                                                </button>
                                                {mentions > 0 ? (
                                                    <span className="px-1.5 py-0.2 text-[9px] font-bold text-white rounded-sm" style={{ backgroundColor: theme.hex }}>
                                                        {mentions}
                                                    </span>
                                                ) : isUnread ? (
                                                    <div className="w-2 h-2 rounded-full" style={{ backgroundColor: theme.hex }} />
                                                ) : null}
                                            </div>
                                        </div>
                                    );
                                })}

                                {regularBuffers.map((buffer) => {
                                    const isActive = activeLocation.serverId === sid && activeBuffer === buffer;
                                    const isUnread = srv.unreadBuffers.includes(buffer);
                                    const mentions = srv.mentionCounts[buffer] || 0;
                                    return (
                                        <div
                                            key={`${sid}-${buffer}`}
                                            onClick={() => switchLocation(sid, buffer)}
                                            className={`mx-2 px-3 py-1 mb-0.5 flex justify-between items-center cursor-pointer transition-colors group ${
                                                isActive
                                                    ? 'bg-neutral-800 text-white border-l-2'
                                                    : 'text-gray-400 hover:bg-neutral-800 hover:text-gray-200 border-l-2 border-transparent'
                                            }`}
                                            style={{ borderColor: isActive ? theme.hex : 'transparent' }}
                                        >
                                            <span className={`font-mono truncate flex-1 ${isUnread ? 'text-white font-bold' : ''}`}>
                                                {buffer}
                                            </span>
                                            <div className="flex items-center gap-1.5">
                                                {buffer !== 'System' && (
                                                    <>
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                ConfigService.toggleFavoriteChannel(srv.server, buffer);
                                                            }}
                                                            className="text-[10px] text-neutral-600 md:opacity-0 md:group-hover:opacity-100 hover:text-yellow-500 transition-all"
                                                            title="Favorite"
                                                        >
                                                            ☆
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={(e) => closeBuffer(sid, buffer, e)}
                                                            className="text-[11px] text-neutral-600 md:opacity-0 md:group-hover:opacity-100 hover:text-red-400 transition-all leading-none"
                                                            title={buffer.startsWith('#') || buffer.startsWith('&') ? 'Part channel' : 'Close query'}
                                                        >
                                                            ×
                                                        </button>
                                                    </>
                                                )}
                                                {mentions > 0 ? (
                                                    <span className="px-1.5 py-0.2 text-[9px] font-bold text-white rounded-sm" style={{ backgroundColor: theme.hex }}>
                                                        {mentions}
                                                    </span>
                                                ) : isUnread ? (
                                                    <div className="w-2 h-2 rounded-full" style={{ backgroundColor: theme.hex }} />
                                                ) : null}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    );
                })}
            </div>

            <div className="bg-neutral-950 border-t border-neutral-800 shrink-0 safe-bottom">
                <div className="h-11 px-3 flex items-center justify-between gap-2">
                    <span className="font-mono font-bold truncate leading-none" style={{ color: theme.hex }}>
                        {activeServer?.currentNick || ''}
                    </span>
                    <button
                        type="button"
                        onClick={onDisconnect}
                        className="flex items-center justify-center text-xs font-bold leading-none text-red-500 hover:text-red-400 cursor-pointer shrink-0 py-1"
                        title="Disconnect all servers"
                    >
                        QUIT
                    </button>
                </div>
            </div>
        </div>
    );

    const renderUsersSidebar = () => (
        <div className="w-56 md:w-48 bg-neutral-900 border-l border-neutral-800 flex flex-col h-full">
            <div className="h-10 flex items-center justify-between px-4 bg-neutral-900 border-b border-neutral-800 text-xs font-bold text-neutral-500 uppercase tracking-widest shrink-0">
                <span>Users ({currentUsers.length})</span>
                <button
                    type="button"
                    onClick={() => setMobileUsersOpen(false)}
                    className="md:hidden text-neutral-400 hover:text-white"
                    aria-label="Close users panel"
                >
                    ✕
                </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2 font-mono text-xs safe-bottom">
                {currentUsers.map((u) => (
                    <div
                        onClick={(e) => handleUserClick(e, u.nick)}
                        key={u.nick}
                        className={`px-2 py-1.5 md:py-1 text-gray-400 hover:bg-neutral-800 hover:text-gray-200 cursor-pointer rounded flex justify-between items-center gap-1 group ${u.away ? 'opacity-50' : ''}`}
                        title={[
                            u.away ? `Away${u.awayReason ? `: ${u.awayReason}` : ''}` : 'Online',
                            u.account ? `Account: ${u.account}` : null,
                            u.hostname ? `Host: ${u.hostname}` : null,
                        ].filter(Boolean).join(' • ')}
                    >
                        <span className="truncate">
                            <span className={`${getPrefixColorClass(u.mode)} mr-1 font-bold`}>
                                {u.mode?.[0] || ''}
                            </span>
                            {u.nick}
                        </span>
                        {u.away && (
                            <span className="text-[9px] text-neutral-600 shrink-0 uppercase">away</span>
                        )}
                    </div>
                ))}
            </div>
        </div>
    );

    const livePopupServer = userPopup ? servers[userPopup.serverId] : null;
    const livePopupUsers = userPopup ? (livePopupServer?.bufferUsers?.[userPopup.buffer] || []) : [];
    const livePopupTargetUser = userPopup ? livePopupUsers.find((u) => u.nick === userPopup.nick) : null;
    const livePopupMyUser = userPopup ? livePopupUsers.find((u) => u.nick === livePopupServer?.currentNick) : null;
    const livePopupMeta = userPopup ? userMetaRef.current[userPopup.serverId]?.[userPopup.nick] : null;

    const popupHost = livePopupTargetUser?.hostname || livePopupMeta?.hostname || userPopup?.hostname || 'Unknown';
    const popupAccount = livePopupTargetUser?.account || livePopupMeta?.account || userPopup?.account || null;
    const popupAway = livePopupTargetUser?.away ?? livePopupMeta?.away ?? userPopup?.away ?? false;
    const popupAwayReason = livePopupTargetUser?.awayReason || userPopup?.awayReason || '';
    const popupTargetMode = livePopupTargetUser?.mode ?? userPopup?.mode ?? '';
    const popupMyMode = livePopupMyUser?.mode || '';
    const isPopupSelf = Boolean(userPopup && livePopupServer?.currentNick && userPopup.nick.toLowerCase() === livePopupServer.currentNick.toLowerCase());

    const isPopupIgnored = userPopup
        ? isIgnoredUser(userPopup.nick, popupHost, settings.ignoreList)
        : false;
    const isPopupChannel = Boolean(userPopup && (userPopup.buffer.startsWith('#') || userPopup.buffer.startsWith('&')));
    const canOpInPopup = isPopupChannel && !isPopupSelf && canOpUsers(popupMyMode) && getTopModeRank(popupTargetMode) >= getTopModeRank(popupMyMode);
    const canModerateInPopup = isPopupChannel && canModerateTarget(popupMyMode, popupTargetMode, isPopupSelf);
    const banMask = popupHost && popupHost !== 'Unknown' ? `*!*@${popupHost}` : userPopup?.nick;

    const activeMyUser = currentUsers.find((u) => u.nick === activeServer?.currentNick);
    const canEditActiveTopic =
        (activeBuffer.startsWith('#') || activeBuffer.startsWith('&')) &&
        (!activeServer?.channelTopicLocked?.[activeBuffer] || getTopModeRank(activeMyUser?.mode) <= 3);

    return (
        <div
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onTouchCancel={handleTouchCancel}
            className={`flex h-full bg-black text-gray-300 font-sans ${fontSizes[settings.fontSize] || 'text-[13px]'} overflow-hidden ${theme.selection} selection:text-white relative`}
        >
            {isSettingsOpen && (
                <Suspense fallback={null}>
                    <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
                </Suspense>
            )}

            <ConnectServerModal
                isOpen={connectModalOpen}
                onClose={() => setConnectModalOpen(false)}
                onConnect={handleAddServerConnect}
                connectionError={connectModalError}
                onClearError={() => setConnectModalError('')}
            />

            <ChannelListModal
                isOpen={listModalOpen}
                onClose={() => setListModalOpen(false)}
                channels={listModalChannels}
                loading={listModalLoading}
                serverLabel={servers[listModalServerId]?.server || ''}
                onRefresh={() => {
                    setListModalChannels([]);
                    setListModalLoading(true);
                    ircBridge.sendMessage({ serverId: listModalServerId, target: 'System', message: '/list' })
                        .catch(() => setListModalLoading(false));
                }}
                onJoinChannel={(chan) => {
                    setServers((prev) => {
                        const s = prev[listModalServerId];
                        if (!s) return prev;
                        return {
                            ...prev,
                            [listModalServerId]: {
                                ...s,
                                buffers: s.buffers.includes(chan) ? s.buffers : [...s.buffers, chan],
                            },
                        };
                    });
                    switchLocation(listModalServerId, chan);
                    ircBridge.sendMessage({ serverId: listModalServerId, target: 'System', message: `/join ${chan}` }).catch(() => {});
                }}
            />

            {logsModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/80 backdrop-blur-sm font-mono">
                    <div className="w-full max-w-2xl h-[80dvh] bg-neutral-950 border border-neutral-800 shadow-2xl flex flex-col">
                        <div className="h-11 border-b border-neutral-800 bg-neutral-900/60 flex items-center justify-between px-4 shrink-0">
                            <span className="text-xs font-bold uppercase tracking-widest text-gray-200">Chat History Logs</span>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={handleClearLogs}
                                    className="text-[10px] px-2.5 py-1 border border-red-900/60 text-red-400 hover:bg-red-900/40 uppercase"
                                >
                                    Clear
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setLogsModalOpen(false)}
                                    className="text-neutral-400 hover:text-white px-2 py-1"
                                >
                                    ✕
                                </button>
                            </div>
                        </div>
                        <pre className="flex-1 overflow-auto p-3 text-[11px] leading-5 text-neutral-300 whitespace-pre-wrap break-words font-mono">
                            {logsContent}
                        </pre>
                    </div>
                </div>
            )}

            {userPopup && (
                <>
                    <div
                        className="fixed inset-0 z-[55] cursor-default"
                        onPointerDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setUserPopup(null);
                        }}
                    />
                    <div
                        ref={userPopupRef}
                        className="fixed z-[60] bg-neutral-950 border border-neutral-800 shadow-2xl p-3 w-60 rounded-sm"
                        style={{ top: userPopup.y, left: userPopup.x }}
                    >
                        <div className={`absolute left-4 w-3 h-3 bg-neutral-950 border-neutral-800 transform rotate-45 ${
                            userPopup.placement === 'top' ? '-bottom-1.5 border-b border-r' : '-top-1.5 border-t border-l'
                        }`} />

                        <div className="flex items-center justify-between mb-2 border-b border-neutral-800 pb-1.5 relative z-10">
                            <span className={`font-bold font-mono text-sm truncate ${getNickColor(userPopup.nick)}`}>{userPopup.nick}</span>
                            <div className={`text-[9px] bg-neutral-900 border px-1 py-0.5 rounded uppercase shrink-0 ${popupAway ? 'border-amber-900/60 text-amber-400' : 'border-neutral-800 text-neutral-400'}`}>
                                {popupAway ? 'AWAY' : 'ONLINE'}
                            </div>
                        </div>

                        <div className="space-y-1 text-[10px] font-mono relative z-10">
                            <div className="flex justify-between">
                                <span className="text-neutral-500">Host:</span>
                                <span className="text-neutral-300 truncate max-w-[130px]" title={popupHost}>{popupHost}</span>
                            </div>
                            {popupAccount && (
                                <div className="flex justify-between">
                                    <span className="text-neutral-500">Account:</span>
                                    <span className="text-cyan-400 truncate max-w-[130px]">{popupAccount}</span>
                                </div>
                            )}
                            {popupAway && popupAwayReason && (
                                <div className="flex justify-between">
                                    <span className="text-neutral-500">Away:</span>
                                    <span className="text-yellow-400 truncate max-w-[130px]" title={popupAwayReason}>{popupAwayReason}</span>
                                </div>
                            )}
                            <div className="flex justify-between">
                                <span className="text-neutral-500">Seen:</span>
                                <span className="text-green-400">{formatLastSeen(livePopupMeta?.lastSeen || userPopup.lastSeen)}</span>
                            </div>
                        </div>

                        <div className="mt-2.5 pt-2 border-t border-neutral-800 grid grid-cols-3 gap-1.5 relative z-10">
                            {!isPopupSelf && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setPrefillSignal({ text: `/msg ${userPopup.nick} `, id: Date.now() });
                                        setUserPopup(null);
                                    }}
                                    className="text-[9px] uppercase font-bold px-1.5 py-1 bg-neutral-900 border border-neutral-800 hover:border-neutral-500 hover:text-white rounded-sm"
                                >
                                    Message
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => {
                                    ircBridge.sendMessage({ serverId: userPopup.serverId, target: userPopup.buffer, message: `/whois ${userPopup.nick}` }).catch(() => {});
                                    setUserPopup(null);
                                }}
                                className="text-[9px] uppercase font-bold px-1.5 py-1 bg-neutral-900 border border-neutral-800 hover:border-neutral-500 hover:text-white rounded-sm"
                            >
                                WHOIS
                            </button>
                            {!isPopupSelf && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        handleSubmitText(`${isPopupIgnored ? '/unignore' : '/ignore'} ${userPopup.nick}`);
                                        setUserPopup(null);
                                    }}
                                    className="text-[9px] uppercase font-bold px-1.5 py-1 bg-neutral-900 border border-neutral-800 hover:border-red-700 hover:text-red-300 rounded-sm"
                                >
                                    {isPopupIgnored ? 'Unignore' : 'Ignore'}
                                </button>
                            )}

                            {canOpInPopup && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        const cmd = popupTargetMode.includes('@') ? '/deop' : '/op';
                                        ircBridge.sendMessage({ serverId: userPopup.serverId, target: userPopup.buffer, message: `${cmd} ${userPopup.nick}` }).catch(() => {});
                                        setUserPopup(null);
                                    }}
                                    className="text-[9px] uppercase font-bold px-1.5 py-1 bg-neutral-900 border border-neutral-800 hover:border-yellow-700 hover:text-yellow-300 rounded-sm"
                                >
                                    {popupTargetMode.includes('@') ? 'Deop' : 'Op'}
                                </button>
                            )}
                            {canModerateInPopup && (
                                <>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const cmd = popupTargetMode.includes('+') ? '/devoice' : '/voice';
                                            ircBridge.sendMessage({ serverId: userPopup.serverId, target: userPopup.buffer, message: `${cmd} ${userPopup.nick}` }).catch(() => {});
                                            setUserPopup(null);
                                        }}
                                        className="text-[9px] uppercase font-bold px-1.5 py-1 bg-neutral-900 border border-neutral-800 hover:border-cyan-700 hover:text-cyan-300 rounded-sm"
                                    >
                                        {popupTargetMode.includes('+') ? 'Devoice' : 'Voice'}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            ircBridge.sendMessage({ serverId: userPopup.serverId, target: userPopup.buffer, message: `/kick ${userPopup.nick}` }).catch(() => {});
                                            setUserPopup(null);
                                        }}
                                        className="text-[9px] uppercase font-bold px-1.5 py-1 bg-neutral-900 border border-neutral-800 hover:border-red-700 hover:text-red-300 rounded-sm"
                                    >
                                        Kick
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            ircBridge.sendMessage({ serverId: userPopup.serverId, target: userPopup.buffer, message: `/ban ${banMask}` }).catch(() => {});
                                            setUserPopup(null);
                                        }}
                                        className="text-[9px] uppercase font-bold px-1.5 py-1 bg-neutral-900 border border-neutral-800 hover:border-red-700 hover:text-red-400 rounded-sm"
                                    >
                                        Ban
                                    </button>
                                </>
                            )}
                        </div>
                    </div>
                </>
            )}

            {/* Desktop Left Sidebar */}
            <div className="hidden md:flex shrink-0 h-full">
                {renderChannelsSidebar()}
            </div>

            {/* Mobile Channels Drawer */}
            <div
                ref={channelsWrapperRef}
                className={`fixed inset-0 z-40 flex md:hidden transition-opacity duration-200 ${
                    mobileChannelsOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
                }`}
                aria-hidden={!mobileChannelsOpen}
            >
                <div
                    ref={channelsBackdropRef}
                    className="fixed inset-0 bg-black/70 transition-opacity duration-200"
                    onClick={() => setMobileChannelsOpen(false)}
                />
                <div
                    ref={channelsPanelRef}
                    className={`relative z-50 h-full will-change-transform transition-transform duration-200 ease-out ${
                        mobileChannelsOpen ? 'translate-x-0' : '-translate-x-full'
                    }`}
                >
                    {renderChannelsSidebar()}
                </div>
            </div>

            {/* Main Chat Column */}
            <div className="flex-1 flex flex-col min-w-0 bg-black">
                <div className="h-10 border-b border-neutral-800 flex justify-between items-center px-3 sm:px-4 bg-neutral-950 shrink-0 gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                        <button
                            type="button"
                            onClick={() => setMobileChannelsOpen(true)}
                            className="md:hidden text-neutral-400 hover:text-white p-1 -ml-1 relative"
                            aria-label="Open channels drawer"
                        >
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                            </svg>
                            {Object.values(servers).some((s) => s.unreadBuffers.length > 0) && (
                                <span className="absolute top-0.5 right-0.5 w-2 h-2 rounded-full" style={{ backgroundColor: theme.hex }} />
                            )}
                        </button>
                        <span className="font-mono text-gray-300 font-bold truncate">{activeBuffer}</span>
                        {activeServer && (
                            <span className="hidden sm:inline text-[10px] font-mono text-neutral-600 truncate">
                                // {activeServer.server}
                            </span>
                        )}
                    </div>

                    <div className="flex gap-2 sm:gap-2.5 items-center shrink-0">
                        <button
                            type="button"
                            onClick={() => {
                                setSearchOpen((v) => !v);
                                if (!searchOpen) requestAnimationFrame(() => searchInputRef.current?.focus());
                            }}
                            className={`text-neutral-500 hover:text-white transition-colors p-1 ${searchOpen ? 'text-white' : ''}`}
                            title="Search buffer (Ctrl+F)"
                        >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <circle cx="11" cy="11" r="7" />
                                <path strokeLinecap="round" d="M21 21l-4.35-4.35" />
                            </svg>
                        </button>

                        <button
                            type="button"
                            onClick={() => setMobileUsersOpen(true)}
                            className="md:hidden text-neutral-400 hover:text-white text-xs font-mono border border-neutral-800 px-2 py-1 rounded"
                            title="Users"
                        >
                            {currentUsers.length} usr
                        </button>

                        <button
                            type="button"
                            onClick={() => setIsSettingsOpen(true)}
                            className="text-neutral-500 hover:text-white transition-colors p-1"
                            title="Settings"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.1a2 2 0 0 1-1-1.72v-.51a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"></path>
                                <circle cx="12" cy="12" r="3"></circle>
                            </svg>
                        </button>

                        <button
                            type="button"
                            className="group border h-[26px] flex items-center border-red-900/50 bg-red-950/20 px-2.5 sm:px-5 rounded text-[11px] sm:text-xs text-red-500 hover:bg-red-900 hover:text-white hover:border-red-500 transition-all uppercase tracking-wider font-mono"
                            onClick={handleOpenLogs}
                        >
                            <span className="hidden sm:inline">[ Open Logs ]</span>
                            <span className="sm:hidden">[ Logs ]</span>
                        </button>
                    </div>
                </div>

                {(activeTopic || editingTopic) && (activeBuffer.startsWith('#') || activeBuffer.startsWith('&')) && (
                    <div className="bg-neutral-950 border-b border-neutral-800 px-4 py-1 text-[11px] font-mono text-neutral-400 shrink-0">
                        {editingTopic ? (
                            <form onSubmit={handleSaveTopicEdit} className="flex items-center gap-2">
                                <input
                                    type="text"
                                    value={topicDraft}
                                    onChange={(e) => setTopicDraft(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === 'Escape') setEditingTopic(false); }}
                                    autoFocus
                                    className="flex-1 bg-neutral-900 border border-neutral-700 px-2 py-0.5 text-[11px] text-white outline-none"
                                />
                                <button type="submit" className="text-[10px] text-green-400 hover:text-white uppercase">Save</button>
                                <button type="button" onClick={() => setEditingTopic(false)} className="text-[10px] text-neutral-500 hover:text-white uppercase">Cancel</button>
                            </form>
                        ) : (
                            <div
                                onClick={() => {
                                    if (!canEditActiveTopic) return;
                                    setTopicDraft(activeTopic);
                                    setEditingTopic(true);
                                }}
                                className={`truncate transition-colors ${canEditActiveTopic ? 'cursor-pointer hover:text-neutral-200' : ''}`}
                                title={canEditActiveTopic ? `${activeTopic}\n(Click to edit topic)` : activeTopic}
                            >
                                <FormattedIrcText text={activeTopic} />
                            </div>
                        )}
                    </div>
                )}

                {searchOpen && (
                    <div className="bg-neutral-950 border-b border-neutral-800 px-3 py-1.5 flex items-center gap-2 text-xs font-mono shrink-0">
                        <input
                            ref={searchInputRef}
                            type="text"
                            value={searchQuery}
                            onChange={(e) => { setSearchQuery(e.target.value); setSearchMatchIdx(0); }}
                            onKeyDown={(e) => {
                                if (e.key === 'Escape') setSearchOpen(false);
                                else if (e.key === 'Enter' && searchMatches.length > 0) {
                                    setSearchMatchIdx((i) => (i + (e.shiftKey ? -1 : 1) + searchMatches.length) % searchMatches.length);
                                }
                            }}
                            placeholder="Search messages..."
                            className="flex-1 bg-neutral-900 border border-neutral-800 focus:border-neutral-600 px-2.5 py-1 text-xs text-white outline-none"
                        />
                        <span className="text-[10px] text-neutral-500 tabular-nums shrink-0">
                            {searchMatches.length > 0 ? `${(searchMatchIdx % searchMatches.length) + 1}/${searchMatches.length}` : '0/0'}
                        </span>
                        <button
                            type="button"
                            onClick={() => searchMatches.length > 0 && setSearchMatchIdx((i) => (i - 1 + searchMatches.length) % searchMatches.length)}
                            className="px-1.5 py-0.5 border border-neutral-800 text-neutral-400 hover:text-white text-[10px]"
                        >
                            ↑
                        </button>
                        <button
                            type="button"
                            onClick={() => searchMatches.length > 0 && setSearchMatchIdx((i) => (i + 1) % searchMatches.length)}
                            className="px-1.5 py-0.5 border border-neutral-800 text-neutral-400 hover:text-white text-[10px]"
                        >
                            ↓
                        </button>
                        <button
                            type="button"
                            onClick={() => setSearchOpen(false)}
                            className="text-neutral-400 hover:text-white px-1"
                        >
                            ✕
                        </button>
                    </div>
                )}

                <div
                    ref={scrollContainerRef}
                    style={{ touchAction: 'pan-y' }}
                    className="flex-1 overflow-y-auto p-2 sm:p-3 font-mono leading-6 flex flex-col"
                >
                    <div className="mt-auto">
                        {activeBuffer !== 'System' && (
                            <div className="mb-2 text-center">
                                <button
                                    type="button"
                                    disabled={historyLoading}
                                    onClick={handleLoadEarlierHistory}
                                    className="text-[10px] px-3 py-1 border border-neutral-800 text-neutral-500 hover:text-neutral-200 hover:border-neutral-600 transition-colors uppercase disabled:opacity-50"
                                >
                                    {historyLoading ? '[ Loading History... ]' : '[ Load Earlier History ]'}
                                </button>
                                {historyNotice && (
                                    <div className="text-[10px] text-neutral-600 mt-1">{historyNotice}</div>
                                )}
                            </div>
                        )}

                        <div className="mb-4 text-neutral-500 text-center text-xs opacity-50">
                            --- Beginning of history for {activeBuffer} ---
                        </div>

                        {currentMessages.map((msg, i) => {
                            const prevMsg = i > 0 ? currentMessages[i - 1] : null;
                            const showUnreadDivider = lastReadId && prevMsg?.id === lastReadId;
                            return (
                                <React.Fragment key={msg.id ?? i}>
                                    {showUnreadDivider && (
                                        <div className="my-2 flex items-center gap-2 text-[10px] uppercase tracking-widest" style={{ color: theme.hex }}>
                                            <div className="flex-1 border-t" style={{ borderColor: `${theme.hex}66` }} />
                                            <span>New messages</span>
                                            <div className="flex-1 border-t" style={{ borderColor: `${theme.hex}66` }} />
                                        </div>
                                    )}
                                    <MessageRow
                                        msg={msg}
                                        showTimestamps={settings.showTimestamps}
                                        currentNick={activeServer?.currentNick || ''}
                                        highlightWords={settings.highlightWords || ''}
                                        themeHex={theme.hex}
                                        showLinkPreviews={Boolean(settings.linkPreviews)}
                                        isSearchMatch={searchMatches.includes(msg.id)}
                                        isActiveSearchMatch={activeSearchMatchId === msg.id}
                                        onUserClick={handleUserClick}
                                        onJoinInvite={(chan) => {
                                            if (activeServer) {
                                                setServers((prev) => ({
                                                    ...prev,
                                                    [activeServer.id]: {
                                                        ...prev[activeServer.id],
                                                        buffers: prev[activeServer.id].buffers.includes(chan)
                                                            ? prev[activeServer.id].buffers
                                                            : [...prev[activeServer.id].buffers, chan],
                                                    },
                                                }));
                                                switchLocation(activeServer.id, chan);
                                                ircBridge.sendMessage({ serverId: activeServer.id, target: 'System', message: `/join ${chan}` }).catch(() => {});
                                            }
                                        }}
                                    />
                                </React.Fragment>
                            );
                        })}
                    </div>
                </div>

                {typingList.length > 0 && settings.typingIndicators && (
                    <div className="px-3 py-0.5 text-[10px] font-mono text-neutral-500 bg-black truncate">
                        {typingList.length === 1
                            ? `${typingList[0]} is typing...`
                            : typingList.length === 2
                                ? `${typingList[0]} and ${typingList[1]} are typing...`
                                : `${typingList.slice(0, 2).join(', ')} and ${typingList.length - 2} more are typing...`}
                    </div>
                )}

                <ChatInput
                    currentNick={activeServer?.currentNick || ''}
                    activeBuffer={activeBuffer}
                    themeHex={theme.hex}
                    users={currentUsers}
                    onSubmitText={handleSubmitText}
                    prefillSignal={prefillSignal}
                    onTypingActivity={handleTypingActivity}
                />
            </div>

            {/* Desktop Right Sidebar */}
            <div className="hidden md:flex shrink-0 h-full">
                {renderUsersSidebar()}
            </div>

            {/* Mobile Users Drawer */}
            <div
                ref={usersWrapperRef}
                className={`fixed inset-0 z-40 flex justify-end md:hidden transition-opacity duration-200 ${
                    mobileUsersOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
                }`}
                aria-hidden={!mobileUsersOpen}
            >
                <div
                    ref={usersBackdropRef}
                    className="fixed inset-0 bg-black/70 transition-opacity duration-200"
                    onClick={() => setMobileUsersOpen(false)}
                />
                <div
                    ref={usersPanelRef}
                    className={`relative z-50 h-full will-change-transform transition-transform duration-200 ease-out ${
                        mobileUsersOpen ? 'translate-x-0' : 'translate-x-full'
                    }`}
                >
                    {renderUsersSidebar()}
                </div>
            </div>
        </div>
    );
}
