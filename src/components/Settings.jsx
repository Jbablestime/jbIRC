import React, { useState, useEffect } from 'react';
import { ConfigService } from '../services/ConfigService';
import { ircBridge, isMobilePlatform } from '../services/ircBridge';

const COLORS = {
    purple: '#9333ea',
    indigo: '#6366f1',
    blue: '#3b82f6',
    cyan: '#06b6d4',
    teal: '#14b8a6',
    green: '#22c55e',
    yellow: '#eab308',
    orange: '#f97316',
    rose: '#f43f5e',
    pink: '#ec4899',
};

const APP_VERSION = '2.0.0';
const GITHUB_REPO = 'Jbablestime/jbIRC';

export default function SettingsModal({ isOpen, onClose }) {
    const [activeTab, setActiveTab] = useState('personalization');

    const [themeColor, setThemeColor] = useState('purple');
    const [fontSize, setFontSize] = useState('normal');
    const [showTimestamps, setShowTimestamps] = useState(true);
    const [timestampFormat, setTimestampFormat] = useState('24h');

    const [autoReconnect, setAutoReconnect] = useState(true);
    const [autoLoadHistory, setAutoLoadHistory] = useState(true);
    const [desktopNotifications, setDesktopNotifications] = useState(true);
    const [vibrateOnMention, setVibrateOnMention] = useState(true);
    const [soundOnMention, setSoundOnMention] = useState(false);
    const [typingIndicators, setTypingIndicators] = useState(true);
    const [linkPreviews, setLinkPreviews] = useState(false);
    const [mobileSwipeDrawers, setMobileSwipeDrawers] = useState(true);
    const [joinPartFilter, setJoinPartFilter] = useState('smart');
    const [defaultQuitMessage, setDefaultQuitMessage] = useState('jbIRC');
    const [defaultPartMessage, setDefaultPartMessage] = useState('');
    const [notifStatus, setNotifStatus] = useState('checking');

    const [highlightWords, setHighlightWords] = useState('');
    const [ignoreList, setIgnoreList] = useState([]);
    const [newIgnoreEntry, setNewIgnoreEntry] = useState('');

    const [latestVersion, setLatestVersion] = useState(null);
    const [checkingUpdate, setCheckingUpdate] = useState(false);
    const [updateError, setUpdateError] = useState(null);

    const [favorites, setFavorites] = useState({ servers: [], channels: [] });

    useEffect(() => {
        if (isOpen) {
            const saved = ConfigService.loadSettings();
            setThemeColor(saved.themeColor || 'purple');
            setFontSize(saved.fontSize || 'normal');
            setShowTimestamps(saved.showTimestamps !== undefined ? saved.showTimestamps : true);
            setTimestampFormat(saved.timestampFormat || '24h');

            setAutoReconnect(saved.autoReconnect !== undefined ? saved.autoReconnect : true);
            setAutoLoadHistory(saved.autoLoadHistory !== undefined ? saved.autoLoadHistory : true);
            setDesktopNotifications(saved.desktopNotifications !== undefined ? saved.desktopNotifications : true);
            setVibrateOnMention(saved.vibrateOnMention !== undefined ? saved.vibrateOnMention : true);
            setSoundOnMention(Boolean(saved.soundOnMention));
            setTypingIndicators(saved.typingIndicators !== undefined ? saved.typingIndicators : true);
            setLinkPreviews(Boolean(saved.linkPreviews));
            setMobileSwipeDrawers(saved.mobileSwipeDrawers !== undefined ? saved.mobileSwipeDrawers : true);
            setJoinPartFilter(saved.joinPartFilter || 'smart');
            setDefaultQuitMessage(saved.defaultQuitMessage || 'jbIRC');
            setDefaultPartMessage(saved.defaultPartMessage || '');
            setHighlightWords(saved.highlightWords || '');
            setIgnoreList(Array.isArray(saved.ignoreList) ? saved.ignoreList : []);

            setFavorites(ConfigService.loadFavorites());
            ircBridge.getNotificationPermissionStatus().then(setNotifStatus);
        }
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen) return;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                onClose();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOpen, onClose]);

    useEffect(() => {
        if (isOpen && activeTab === 'about') {
            setCheckingUpdate(true);
            setUpdateError(null);

            fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`)
                .then(res => {
                    if (!res.ok) throw new Error('Failed to fetch release');
                    return res.json();
                })
                .then(data => {
                    setLatestVersion(data.tag_name);
                })
                .catch(err => {
                    console.error('Update check failed:', err);
                    setUpdateError(true);
                })
                .finally(() => {
                    setCheckingUpdate(false);
                });
        }
    }, [isOpen, activeTab]);

    const handleSave = () => {
        ConfigService.saveSettings({
            themeColor,
            fontSize,
            showTimestamps,
            timestampFormat,
            autoReconnect,
            autoLoadHistory,
            desktopNotifications,
            vibrateOnMention,
            soundOnMention,
            typingIndicators,
            linkPreviews,
            mobileSwipeDrawers,
            joinPartFilter,
            defaultQuitMessage: defaultQuitMessage.trim() || 'jbIRC',
            defaultPartMessage: defaultPartMessage.trim(),
            highlightWords,
            ignoreList,
        });
        onClose();
    };

    const handleAddIgnore = (e) => {
        e.preventDefault();
        const val = newIgnoreEntry.trim();
        if (!val) return;
        if (!ignoreList.some(item => item.toLowerCase() === val.toLowerCase())) {
            setIgnoreList(prev => [...prev, val]);
        }
        setNewIgnoreEntry('');
    };

    const toggleDesktopNotifications = async () => {
        const next = !desktopNotifications;
        setDesktopNotifications(next);
        if (next) {
            await ircBridge.requestNotificationPermission();
            const status = await ircBridge.getNotificationPermissionStatus();
            setNotifStatus(status);
        }
    };

    const handleTestNotification = async () => {
        const granted = await ircBridge.requestNotificationPermission();
        const status = await ircBridge.getNotificationPermissionStatus();
        setNotifStatus(status);
        if (granted) {
            await ircBridge.notify({
                title: 'jbIRC',
                body: 'Notifications are enabled for mentions & DMs.',
                vibrate: vibrateOnMention,
            });
        }
    };

    const removeFavoriteServer = (server) => {
        ConfigService.toggleFavoriteServer(server);
        setFavorites(ConfigService.loadFavorites());
    };

    const removeFavoriteChannel = (server, channel) => {
        ConfigService.toggleFavoriteChannel(server, channel);
        setFavorites(ConfigService.loadFavorites());
    };

    if (!isOpen) return null;

    const activeHex = COLORS[themeColor] || COLORS.purple;
    const isMobile = isMobilePlatform();

    const compareVersions = (v1, v2) => {
        if (!v1 || !v2) return 0;
        const p1 = v1.replace(/^v/, '').split('.').map(Number);
        const p2 = v2.replace(/^v/, '').split('.').map(Number);
        for (let i = 0; i < Math.max(p1.length, p2.length); i++) {
            const num1 = p1[i] || 0;
            const num2 = p2[i] || 0;
            if (num1 > num2) return 1;
            if (num1 < num2) return -1;
        }
        return 0;
    };

    const versionDiff = latestVersion ? compareVersions(APP_VERSION, latestVersion) : 0;
    const isDevBuild = versionDiff > 0;
    const isUpdateAvailable = versionDiff < 0;

    const renderToggleRow = (label, subtitle, value, onToggle) => (
        <button
            type="button"
            onClick={onToggle}
            className="w-full text-left flex items-center justify-between p-3.5 min-h-[52px] border transition-all cursor-pointer gap-3 active:scale-[0.99]"
            style={value ? { borderColor: `${activeHex}80`, backgroundColor: `${activeHex}0D` } : { borderColor: '#262626', backgroundColor: '#171717' }}
        >
            <div className="min-w-0">
                <div className={`text-xs uppercase font-bold tracking-wide ${value ? 'text-gray-200' : 'text-neutral-400'}`}>{label}</div>
                {subtitle && <div className="text-[11px] sm:text-[10px] text-neutral-500 mt-0.5 leading-snug">{subtitle}</div>}
            </div>
            <div className="w-10 h-5 sm:h-4 relative border transition-colors shrink-0" style={value ? { borderColor: activeHex, backgroundColor: `${activeHex}33` } : { borderColor: '#404040', backgroundColor: '#0a0a0a' }}>
                <div className="absolute top-[-1px] w-5 h-5 sm:w-4 sm:h-4 transition-all border" style={value ? { right: '-1px', backgroundColor: activeHex, borderColor: activeHex } : { left: '-1px', backgroundColor: '#525252', borderColor: '#737373' }}></div>
            </div>
        </button>
    );

    return (
        <div
            onClick={onClose}
            className="fixed inset-0 z-50 flex items-center justify-center sm:p-4 bg-black/80 backdrop-blur-sm font-mono"
        >
            <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-[840px] h-dvh sm:h-[88dvh] sm:max-h-[620px] bg-neutral-950 sm:border border-neutral-800 shadow-2xl flex flex-col relative overflow-hidden"
            >
                <div className="border-b border-neutral-800 bg-neutral-900/50 shrink-0 safe-top">
                    <div className="h-12 flex items-center justify-between px-4">
                        <div className="flex items-center gap-2 text-gray-100 font-bold tracking-widest text-xs uppercase">
                            Application Settings
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            className="text-neutral-500 hover:text-white hover:bg-red-900/30 w-10 h-10 sm:w-8 sm:h-8 flex items-center justify-center border border-transparent hover:border-red-900 transition-colors"
                            aria-label="Close settings"
                        >
                            ✕
                        </button>
                    </div>
                </div>

                <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
                    <div className="grid grid-cols-5 md:flex md:flex-col md:w-52 bg-neutral-900/20 border-b md:border-b-0 md:border-r border-neutral-800 p-1.5 sm:p-2 md:p-4 gap-1 shrink-0">
                        {[
                            { id: 'personalization', label: 'Personalization', shortLabel: 'Theme' },
                            { id: 'behavior', label: 'Behavior', shortLabel: 'Behavior' },
                            { id: 'filters', label: 'Highlights & Ignores', shortLabel: 'Filters' },
                            { id: 'favorites', label: 'Favorites', shortLabel: 'Saved' },
                            { id: 'about', label: 'About', shortLabel: 'About' },
                        ].map((tab) => (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setActiveTab(tab.id)}
                                className={`md:w-full text-center md:text-left px-1 sm:px-3 md:px-3.5 py-2.5 md:py-3 text-[10px] font-bold uppercase tracking-tight sm:tracking-widest border-b-2 md:border-b-0 md:border-l-2 transition-all truncate ${
                                    activeTab === tab.id
                                        ? 'bg-white/5 text-gray-200'
                                        : 'border-transparent text-neutral-600 hover:text-neutral-300 hover:bg-neutral-900'
                                }`}
                                style={{
                                    borderColor: activeTab === tab.id ? activeHex : 'transparent',
                                    color: activeTab === tab.id ? activeHex : undefined,
                                }}
                            >
                                <span className="md:hidden">{tab.shortLabel}</span>
                                <span className="hidden md:inline">{tab.label}</span>
                            </button>
                        ))}
                    </div>

                    <div className="flex-1 p-4 sm:p-7 overflow-y-auto overscroll-contain bg-black/20">
                        {activeTab === 'personalization' && (
                            <div className="space-y-6 sm:space-y-8">
                                <div>
                                    <h2 className="text-base sm:text-lg text-gray-200 font-bold uppercase tracking-tight mb-1 border-b border-neutral-800 pb-2">Interface Customization</h2>
                                    <p className="text-neutral-600 text-[10px] uppercase tracking-widest mt-2 mb-5 sm:mb-6">Modify local visual parameters.</p>

                                    <div className="space-y-6">
                                        <div className="space-y-2">
                                            <label className="text-[10px] text-neutral-500 uppercase font-bold block tracking-wider">Accent Color</label>
                                            <div className="grid grid-cols-5 sm:flex gap-2.5 sm:flex-wrap max-w-xs sm:max-w-none">
                                                {Object.entries(COLORS).map(([name, hex]) => (
                                                    <button
                                                        type="button"
                                                        key={name}
                                                        onClick={() => setThemeColor(name)}
                                                        className={`h-10 sm:w-8 sm:h-8 border transition-all ${
                                                            themeColor === name
                                                                ? 'shadow-[0_0_10px_rgba(0,0,0,0.5)]'
                                                                : 'border-neutral-800 bg-neutral-900'
                                                        }`}
                                                        style={{
                                                            borderColor: themeColor === name ? hex : undefined,
                                                            backgroundColor: themeColor === name ? `${hex}33` : undefined
                                                        }}
                                                        title={name.charAt(0).toUpperCase() + name.slice(1)}
                                                    >
                                                        {themeColor === name && (
                                                            <div className="w-full h-full flex items-center justify-center">
                                                                <div className="w-1.5 h-1.5" style={{ backgroundColor: hex }}></div>
                                                            </div>
                                                        )}
                                                        {themeColor !== name && <div className="w-full h-full opacity-0 hover:opacity-100" style={{ backgroundColor: `${hex}33` }}></div>}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="space-y-2">
                                            <label className="text-[10px] text-neutral-500 uppercase font-bold block tracking-wider">Font Size</label>
                                            <div className="grid grid-cols-3 gap-2.5 sm:gap-3 sm:max-w-sm">
                                                {['small', 'normal', 'large'].map(size => (
                                                    <button
                                                        type="button"
                                                        key={size}
                                                        onClick={() => setFontSize(size)}
                                                        className={`px-3 py-3 min-h-[44px] text-[10px] font-bold border transition-all uppercase tracking-widest ${
                                                            fontSize === size
                                                                ? ''
                                                                : 'border-neutral-800 bg-neutral-900 text-neutral-500 hover:border-neutral-600 hover:text-neutral-300'
                                                        }`}
                                                        style={fontSize === size ? { borderColor: activeHex, color: activeHex, backgroundColor: `${activeHex}1A` } : {}}
                                                    >
                                                        {size}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="space-y-2">
                                            <label className="text-[10px] text-neutral-500 uppercase font-bold block tracking-wider">Timestamps</label>
                                            {renderToggleRow('Show Timestamps', null, showTimestamps, () => setShowTimestamps(!showTimestamps))}

                                            {showTimestamps && (
                                                <div className="grid grid-cols-2 gap-3 mt-2">
                                                    {['12h', '24h'].map(fmt => (
                                                        <button
                                                            type="button"
                                                            key={fmt}
                                                            onClick={() => setTimestampFormat(fmt)}
                                                            className="px-4 py-2.5 min-h-[44px] text-[10px] font-bold border transition-all uppercase tracking-widest bg-neutral-900 text-neutral-500 border-neutral-800"
                                                            style={timestampFormat === fmt ? { borderColor: activeHex, color: activeHex, backgroundColor: `${activeHex}1A` } : {}}
                                                        >
                                                            {fmt} Format
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {activeTab === 'behavior' && (
                            <div className="space-y-6">
                                <div>
                                    <h2 className="text-base sm:text-lg text-gray-200 font-bold uppercase tracking-tight mb-1 border-b border-neutral-800 pb-2">Client Behavior</h2>
                                    <p className="text-neutral-600 text-[10px] uppercase tracking-widest mt-2 mb-5">Connectivity, history, alerts, and mobile/privacy controls.</p>

                                    <div className="space-y-3">
                                        {renderToggleRow('Auto-Reconnect', 'Automatically reconnect with backoff when dropped', autoReconnect, () => setAutoReconnect(!autoReconnect))}
                                        {renderToggleRow('Auto-Load Chat History', 'Automatically fetch earlier server/local history when opening a channel or DM', autoLoadHistory, () => setAutoLoadHistory(!autoLoadHistory))}
                                        {renderToggleRow('System Notifications', 'OS / Android notifications for @mentions and DMs while backgrounded', desktopNotifications, toggleDesktopNotifications)}

                                        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-neutral-900/60 border border-neutral-800 text-[10px]">
                                            <span className="text-neutral-500 uppercase">
                                                Notification Permission:{' '}
                                                <span className={notifStatus === 'granted' ? 'text-green-400 font-bold' : 'text-amber-400 font-bold'}>
                                                    {notifStatus}
                                                </span>
                                            </span>
                                            <button
                                                type="button"
                                                onClick={handleTestNotification}
                                                className="px-2.5 py-1 border border-neutral-700 text-neutral-300 hover:border-neutral-500 hover:text-white uppercase font-bold"
                                            >
                                                [ Test Alert ]
                                            </button>
                                        </div>

                                        {renderToggleRow('Vibrate on Mention (Mobile)', 'Haptic feedback when mentioned or messaged on mobile', vibrateOnMention, () => setVibrateOnMention(!vibrateOnMention))}
                                        {renderToggleRow('Sound Chime on Mention', 'Play a subtle tone on highlight or DM', soundOnMention, () => setSoundOnMention(!soundOnMention))}
                                        {renderToggleRow('Typing Indicators (IRCv3)', 'Show and send live typing status via +typing tags', typingIndicators, () => setTypingIndicators(!typingIndicators))}
                                        {renderToggleRow('Inline Image Previews', 'Off by default to prevent IP leaks over Tor/proxies', linkPreviews, () => setLinkPreviews(!linkPreviews))}
                                        {isMobile && renderToggleRow('Swipe Gesture Drawers', 'Swipe left/right in chat to open Channels or Users panels', mobileSwipeDrawers, () => setMobileSwipeDrawers(!mobileSwipeDrawers))}
                                    </div>

                                    <div className="mt-6 space-y-2">
                                        <label className="text-[10px] text-neutral-500 uppercase font-bold block tracking-wider">Join / Part / Quit Visibility</label>
                                        <div className="grid grid-cols-3 gap-2 sm:gap-3">
                                            {[
                                                { id: 'show', label: 'Show All', shortLabel: 'Show' },
                                                { id: 'smart', label: 'Smart Filter', shortLabel: 'Smart' },
                                                { id: 'hide', label: 'Hide All', shortLabel: 'Hide' },
                                            ].map(opt => (
                                                <button
                                                    type="button"
                                                    key={opt.id}
                                                    onClick={() => setJoinPartFilter(opt.id)}
                                                    className={`px-2 sm:px-3 py-2.5 min-h-[44px] text-[10px] font-bold border transition-all uppercase tracking-wider sm:tracking-widest whitespace-nowrap ${
                                                        joinPartFilter === opt.id
                                                            ? ''
                                                            : 'border-neutral-800 bg-neutral-900 text-neutral-500 hover:border-neutral-600 hover:text-neutral-300'
                                                    }`}
                                                    style={joinPartFilter === opt.id ? { borderColor: activeHex, color: activeHex, backgroundColor: `${activeHex}1A` } : {}}
                                                >
                                                    <span className="sm:hidden">{opt.shortLabel}</span>
                                                    <span className="hidden sm:inline">{opt.label}</span>
                                                </button>
                                            ))}
                                        </div>
                                        <p className="text-[10px] text-neutral-600">Smart Filter hides join/part/quit noise from users who have not spoken recently.</p>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-6">
                                        <div className="space-y-1">
                                            <label className="text-[10px] text-neutral-500 uppercase font-bold block tracking-wider">Default Quit Message</label>
                                            <input
                                                type="text"
                                                value={defaultQuitMessage}
                                                onChange={(e) => setDefaultQuitMessage(e.target.value)}
                                                placeholder="jbIRC"
                                                className="w-full bg-neutral-900 border border-neutral-800 text-gray-200 text-base sm:text-xs py-2.5 sm:py-2 px-3 focus:outline-none focus:border-neutral-500"
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <label className="text-[10px] text-neutral-500 uppercase font-bold block tracking-wider">Default Part Message</label>
                                            <input
                                                type="text"
                                                value={defaultPartMessage}
                                                onChange={(e) => setDefaultPartMessage(e.target.value)}
                                                placeholder="Optional part reason..."
                                                className="w-full bg-neutral-900 border border-neutral-800 text-gray-200 text-base sm:text-xs py-2.5 sm:py-2 px-3 focus:outline-none focus:border-neutral-500"
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {activeTab === 'filters' && (
                            <div className="space-y-6">
                                <div>
                                    <h2 className="text-base sm:text-lg text-gray-200 font-bold uppercase tracking-tight mb-1 border-b border-neutral-800 pb-2">Highlights & Ignore List</h2>

                                    <div className="mt-5 space-y-2">
                                        <label className="text-[10px] text-neutral-500 uppercase font-bold block tracking-wider">Custom Highlight Keywords</label>
                                        <input
                                            type="text"
                                            value={highlightWords}
                                            onChange={(e) => setHighlightWords(e.target.value)}
                                            placeholder="rust, security, alert* (comma-separated)"
                                            className="w-full bg-neutral-900 border border-neutral-800 text-gray-200 text-base sm:text-xs py-2.5 px-3 focus:outline-none focus:border-neutral-500 placeholder-neutral-700"
                                        />
                                        <p className="text-[10px] text-neutral-600">Your current nickname always highlights automatically. Supports * wildcards.</p>
                                    </div>

                                    <div className="mt-6 space-y-3">
                                        <label className="text-[10px] text-neutral-500 uppercase font-bold block tracking-wider">Ignored Nicks / Hostmasks</label>
                                        <form onSubmit={handleAddIgnore} className="flex gap-2">
                                            <input
                                                type="text"
                                                value={newIgnoreEntry}
                                                onChange={(e) => setNewIgnoreEntry(e.target.value)}
                                                placeholder="spammer or *!*@bad.host"
                                                className="flex-1 min-w-0 bg-neutral-900 border border-neutral-800 text-gray-200 text-base sm:text-xs py-2.5 sm:py-2 px-3 focus:outline-none focus:border-neutral-500 placeholder-neutral-700"
                                            />
                                            <button
                                                type="submit"
                                                className="px-4 py-2 bg-neutral-900 border border-neutral-700 hover:border-neutral-500 text-gray-200 text-[10px] font-bold uppercase shrink-0"
                                            >
                                                Add
                                            </button>
                                        </form>

                                        <div className="space-y-2 max-h-56 overflow-y-auto overscroll-contain">
                                            {ignoreList.length === 0 && <div className="text-xs text-neutral-600 italic p-2">No ignored users. You can also use /ignore &lt;nick&gt; in chat.</div>}
                                            {ignoreList.map((entry) => (
                                                <div key={entry} className="flex justify-between items-center p-3 bg-neutral-900 border border-neutral-800 min-h-[44px]">
                                                    <span className="text-xs text-gray-300 font-mono truncate mr-2">{entry}</span>
                                                    <button
                                                        type="button"
                                                        onClick={() => setIgnoreList(prev => prev.filter(item => item !== entry))}
                                                        className="text-[10px] text-red-500 hover:text-red-400 font-bold uppercase shrink-0 py-1 px-2"
                                                    >
                                                        Unignore
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {activeTab === 'favorites' && (
                            <div className="space-y-8">
                                <div>
                                    <h2 className="text-base sm:text-lg text-gray-200 font-bold uppercase tracking-tight mb-1 border-b border-neutral-800 pb-2">Network Favorites</h2>

                                    <div className="mt-6 space-y-6">
                                        <div className="space-y-2">
                                            <label className="text-[10px] text-neutral-500 uppercase font-bold block tracking-wider">Saved Servers</label>
                                            <div className="space-y-2">
                                                {favorites.servers.length === 0 && <div className="text-xs text-neutral-600 italic p-2">No favorite servers.</div>}
                                                {favorites.servers.map(server => (
                                                    <div key={server} className="flex justify-between items-center p-3 bg-neutral-900 border border-neutral-800 min-h-[44px]">
                                                        <span className="text-xs text-gray-300 font-bold truncate mr-2">{server}</span>
                                                        <button type="button" onClick={() => removeFavoriteServer(server)} className="text-[10px] text-red-500 hover:text-red-400 font-bold uppercase shrink-0 py-1 px-2">Remove</button>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="space-y-2">
                                            <label className="text-[10px] text-neutral-500 uppercase font-bold block tracking-wider">Saved Channels</label>
                                            <div className="space-y-2">
                                                {favorites.channels.length === 0 && <div className="text-xs text-neutral-600 italic p-2">No favorite channels.</div>}
                                                {favorites.channels.map((chan, i) => (
                                                    <div key={`${chan.server}-${chan.name}-${i}`} className="flex justify-between items-center p-3 bg-neutral-900 border border-neutral-800 min-h-[44px]">
                                                        <div className="flex flex-col min-w-0 mr-2">
                                                            <span className="text-xs text-gray-300 font-bold truncate">{chan.name}</span>
                                                            <span className="text-[9px] text-neutral-600 truncate">{chan.server}</span>
                                                        </div>
                                                        <button type="button" onClick={() => removeFavoriteChannel(chan.server, chan.name)} className="text-[10px] text-red-500 hover:text-red-400 font-bold uppercase shrink-0 py-1 px-2">Remove</button>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {activeTab === 'about' && (
                            <div className="space-y-8">
                                <div>
                                    <h2 className="text-base sm:text-lg text-gray-200 font-bold uppercase tracking-tight mb-1 border-b border-neutral-800 pb-2">About jbIRC</h2>
                                    <p className="text-neutral-600 text-[10px] uppercase tracking-widest mt-2 mb-6">jbIRC is a modern, user friendly, privacy-first IRC client (Tauri v2)</p>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
                                        <div className="bg-neutral-900 border border-neutral-800 p-4 rounded-sm flex flex-col justify-between h-24">
                                            <div className="text-[10px] text-neutral-500 uppercase tracking-widest font-bold">Current Version</div>
                                            <div className="text-2xl font-mono text-white tracking-tighter">v{APP_VERSION}</div>
                                            {isDevBuild ? (
                                                <span className="text-[10px] text-purple-400 font-bold uppercase tracking-wide">Dev Build</span>
                                            ) : (
                                                <span className="text-[10px] text-neutral-600 font-bold uppercase tracking-wide"></span>
                                            )}
                                        </div>

                                        <div className="bg-neutral-900 border border-neutral-800 p-4 rounded-sm flex flex-col justify-between h-24 relative overflow-hidden">
                                            <div className="text-[10px] text-neutral-500 uppercase tracking-widest font-bold z-10">Latest Release</div>

                                            {checkingUpdate ? (
                                                <div className="text-xs text-neutral-400 animate-pulse font-mono z-10">Checking...</div>
                                            ) : updateError ? (
                                                <div className="text-xs text-red-500 font-mono z-10">Check Failed</div>
                                            ) : (
                                                <div className="flex flex-col z-10">
                                                    <div className="text-2xl font-mono text-white tracking-tighter">{latestVersion || 'Unknown'}</div>
                                                    {isUpdateAvailable ? (
                                                        <span className="text-[10px] text-green-400 font-bold uppercase tracking-wide">Update Available</span>
                                                    ) : (
                                                        <span className="text-[10px] text-neutral-600 font-bold uppercase tracking-wide">Up to date</span>
                                                    )}
                                                </div>
                                            )}

                                            {isUpdateAvailable && (
                                                <div className="absolute -bottom-4 -right-4 w-20 h-20 bg-green-500/10 blur-xl rounded-full"></div>
                                            )}
                                            {isDevBuild && (
                                                <div className="absolute -bottom-4 -right-4 w-20 h-20 bg-purple-500/10 blur-xl rounded-full"></div>
                                            )}
                                        </div>
                                    </div>

                                    {isUpdateAvailable && (
                                        <div className="p-4 bg-neutral-900 border border-green-900/50 rounded-sm relative overflow-hidden group">
                                            <div className="absolute top-0 left-0 w-1 h-full bg-green-500"></div>
                                            <div className="relative z-10">
                                                <h3 className="text-green-400 font-bold text-sm uppercase tracking-wide mb-1 flex items-center gap-2">
                                                    <span className="animate-pulse">●</span> New Version Available
                                                </h3>
                                                <p className="text-neutral-400 text-xs mb-3 max-w-md">
                                                    A new version of jbIRC has been released. Check the repository for the latest changes and features.
                                                </p>
                                                <button
                                                    type="button"
                                                    onClick={() => ircBridge.openExternal(`https://github.com/${GITHUB_REPO}/releases/latest`)}
                                                    className="inline-flex items-center gap-2 px-4 py-2 bg-green-600 hover:bg-green-500 text-white text-[10px] font-bold uppercase tracking-widest rounded-sm transition-colors"
                                                >
                                                    View Release
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                    {isDevBuild && (
                                        <div className="p-4 bg-neutral-900 border border-purple-900/50 rounded-sm relative overflow-hidden group">
                                            <div className="absolute top-0 left-0 w-1 h-full bg-purple-500"></div>
                                            <div className="relative z-10">
                                                <h3 className="text-purple-400 font-bold text-sm uppercase tracking-wide mb-1 flex items-center gap-2">
                                                    <span className="animate-pulse">●</span> Developer Build
                                                </h3>
                                                <p className="text-neutral-400 text-xs mb-3 max-w-md">
                                                    You are running a version ahead of the latest release. This is likely a development environment or a nightly build.
                                                </p>
                                            </div>
                                        </div>
                                    )}

                                    {!isUpdateAvailable && !isDevBuild && !checkingUpdate && latestVersion && (
                                        <div className="p-4 bg-neutral-900 border border-neutral-800 rounded-sm">
                                            <div className="flex items-center gap-3 text-neutral-400">
                                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-green-500 shrink-0">
                                                    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                                                    <polyline points="22 4 12 14.01 9 11.01"></polyline>
                                                </svg>
                                                <span className="text-xs">You are running the latest version of jbIRC.</span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                <div className="p-3 sm:p-4 border-t border-neutral-800 bg-neutral-900/50 grid grid-cols-2 sm:flex sm:justify-end gap-2.5 sm:gap-3 shrink-0 safe-bottom">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-5 py-3 sm:py-2.5 min-h-[44px] border border-neutral-800 sm:border-transparent hover:border-red-900 bg-transparent text-[11px] sm:text-[10px] font-bold uppercase tracking-widest text-neutral-400 sm:text-neutral-500 hover:text-red-500 transition-all"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        onClick={handleSave}
                        className="px-4 sm:px-8 py-3 sm:py-2.5 min-h-[44px] bg-neutral-900 border border-neutral-700 text-gray-200 text-[11px] sm:text-[10px] font-bold uppercase tracking-widest shadow-lg transition-all active:scale-95 hover:text-white"
                        style={{ borderColor: 'transparent', boxShadow: `0 0 0 1px ${activeHex}40` }}
                        onMouseEnter={(e) => { e.currentTarget.style.borderColor = activeHex; e.currentTarget.style.color = activeHex; }}
                        onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'transparent'; e.currentTarget.style.color = '#e5e7eb'; }}
                    >
                        [ Save Config ]
                    </button>
                </div>
            </div>
        </div>
    );
}
