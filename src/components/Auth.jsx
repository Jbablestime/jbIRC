import React, { useState, useEffect } from 'react';
import { ConfigService } from '../services/ConfigService';

const THEME_VARS = {
    purple: { text: 'text-purple-500', bg: 'bg-purple-600', hoverBg: 'hover:bg-purple-500', border: 'border-purple-600', focus: 'focus:ring-purple-500 focus:border-purple-500', hex: '#9333ea' },
    indigo: { text: 'text-indigo-500', bg: 'bg-indigo-600', hoverBg: 'hover:bg-indigo-500', border: 'border-indigo-600', focus: 'focus:ring-indigo-500 focus:border-indigo-500', hex: '#6366f1' },
    blue: { text: 'text-blue-500', bg: 'bg-blue-600', hoverBg: 'hover:bg-blue-500', border: 'border-blue-600', focus: 'focus:ring-blue-500 focus:border-blue-500', hex: '#3b82f6' },
    cyan: { text: 'text-cyan-500', bg: 'bg-cyan-600', hoverBg: 'hover:bg-cyan-500', border: 'border-cyan-600', focus: 'focus:ring-cyan-500 focus:border-cyan-500', hex: '#06b6d4' },
    teal: { text: 'text-teal-500', bg: 'bg-teal-600', hoverBg: 'hover:bg-teal-500', border: 'border-teal-600', focus: 'focus:ring-teal-500 focus:border-teal-500', hex: '#14b8a6' },
    green: { text: 'text-green-500', bg: 'bg-green-600', hoverBg: 'hover:bg-green-500', border: 'border-green-600', focus: 'focus:ring-green-500 focus:border-green-500', hex: '#22c55e' },
    yellow: { text: 'text-yellow-500', bg: 'bg-yellow-600', hoverBg: 'hover:bg-yellow-500', border: 'border-yellow-600', focus: 'focus:ring-yellow-500 focus:border-yellow-500', hex: '#eab308' },
    orange: { text: 'text-orange-500', bg: 'bg-orange-600', hoverBg: 'hover:bg-orange-500', border: 'border-orange-600', focus: 'focus:ring-orange-500 focus:border-orange-500', hex: '#f97316' },
    rose: { text: 'text-rose-500', bg: 'bg-rose-600', hoverBg: 'hover:bg-rose-500', border: 'border-rose-600', focus: 'focus:ring-rose-500 focus:border-rose-500', hex: '#f43f5e' },
    pink: { text: 'text-pink-500', bg: 'bg-pink-600', hoverBg: 'hover:bg-pink-500', border: 'border-pink-600', focus: 'focus:ring-pink-500 focus:border-pink-500', hex: '#ec4899' },
};

export default function Intro({ onConnect, connectionError, onClearError, onCancel = null }) {
    const [proxyDropdownOpen, setProxyDropdownOpen] = useState(false);
    const [advancedOpen, setAdvancedOpen] = useState(false);

    const [formData, setFormData] = useState({
        nick: '',
        altNick: '',
        server: 'thepiratesplunder.org',
        port: 6697,
        channels: '#TPP',
        tls: true,
        allowInvalidCerts: true,
        client: 'jbIRC',
        serverPassword: '',
        saslMechanism: 'PLAIN',
        saslPassword: '',
        saslAccount: '',
        clientCertPem: '',
        clientKeyPem: '',
        autoReconnect: true,
        performCommands: '',
    });

    const [proxyConfig, setProxyConfig] = useState({
        enabled: false,
        type: 'SOCKS5',
        host: '127.0.0.1',
        port: 9050,
    });

    const [saslEnabled, setSaslEnabled] = useState(false);
    const [status, setStatus] = useState('READY TO INITIALIZE...');
    const [themeColor, setThemeColor] = useState('purple');

    useEffect(() => {
        const savedConn = ConfigService.loadConnection();
        const savedSettings = ConfigService.loadSettings();
        if (savedConn) {
            const loadedNick = savedConn.nick || '';
            const loadedSasl = Boolean(savedConn.saslEnabled);
            setFormData(prev => ({
                ...prev,
                nick: loadedNick,
                altNick: savedConn.altNick || '',
                server: savedConn.server || 'thepiratesplunder.org',
                port: savedConn.port || 6697,
                channels: Array.isArray(savedConn.channels) ? savedConn.channels.join(', ') : (savedConn.channels || '#TPP'),
                tls: savedConn.tls !== undefined ? savedConn.tls : true,
                allowInvalidCerts: savedConn.allowInvalidCerts !== undefined ? Boolean(savedConn.allowInvalidCerts) : true,
                saslMechanism: savedConn.saslMechanism || 'PLAIN',
                saslAccount: loadedSasl ? loadedNick : (savedConn.saslAccount || loadedNick),
                saslPassword: savedConn.saslPassword || '',
                autoReconnect: savedConn.autoReconnect !== undefined ? Boolean(savedConn.autoReconnect) : (savedSettings.autoReconnect ?? true),
                performCommands: Array.isArray(savedConn.performCommands)
                    ? savedConn.performCommands.join('\n')
                    : (savedConn.performCommands || ''),
            }));

            if (savedConn.proxy) setProxyConfig(savedConn.proxy);
            if (loadedSasl) setSaslEnabled(true);

            setStatus('CONFIGURATION LOADED.');
        } else {
            setStatus('READY TO INITIALIZE...');
        }

        const loadTheme = () => {
            const savedSettings = ConfigService.loadSettings();
            if (savedSettings && savedSettings.themeColor) {
                setThemeColor(savedSettings.themeColor);
            }
        };

        loadTheme();
        window.addEventListener('jbirc-settings-changed', loadTheme);

        return () => window.removeEventListener('jbirc-settings-changed', loadTheme);
    }, []);

    const themeStyles = THEME_VARS[themeColor] || THEME_VARS.purple;

    const handleChange = (e) => {
        const { name, value, type, checked } = e.target;
        if (connectionError && onClearError) onClearError();

        setFormData(prev => {
            const newData = {
                ...prev,
                [name]: type === 'checkbox' ? checked : value
            };

            if (name === 'nick') {
                newData.saslAccount = value;
            } else if (name === 'saslAccount') {
                newData.nick = value;
            }

            return newData;
        });

        setStatus(`INPUT_UPDATE: ${name.toUpperCase()}`);
    };

    const handleProxyChange = (e) => {
        const { name, value } = e.target;
        if (connectionError && onClearError) onClearError();
        setProxyConfig(prev => ({ ...prev, [name]: value }));
        setStatus(`PROXY_CONFIG: ${name.toUpperCase()}`);
    };

    const toggleTor = () => {
        const newState = !proxyConfig.enabled;
        setProxyDropdownOpen(false);
        setProxyConfig(prev => ({
            ...prev,
            enabled: newState,
            type: newState ? 'TOR' : prev.type,
            host: newState ? '127.0.0.1' : prev.host,
            port: newState ? 9050 : prev.port,
        }));
        setStatus(newState ? 'MODULE_LOADED: TOR_SOCKS5' : 'MODULE_UNLOADED: PROXY');
    };

    const toggleSasl = () => {
        const newState = !saslEnabled;
        setSaslEnabled(newState);

        if (newState) {
            setFormData(prev => ({ ...prev, saslAccount: prev.nick }));
        }

        setStatus(newState ? 'MODULE_LOADED: SASL_AUTH' : 'MODULE_UNLOADED: AUTH');
    };

    const handlePemFileLoad = (fieldName) => (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === 'string') {
                setFormData(prev => ({ ...prev, [fieldName]: reader.result }));
                setStatus(`LOADED_${fieldName.toUpperCase()}`);
            }
        };
        reader.readAsText(file);
    };

    const handleSubmit = (e) => {
        e.preventDefault();
        const trimmedNick = formData.nick.trim();
        const trimmedServer = formData.server.trim();
        if (!trimmedNick || !trimmedServer) {
            setStatus('ERROR: MISSING_REQUIRED_FIELDS');
            return;
        }

        const parsedPort = parseInt(formData.port, 10);
        if (!parsedPort || parsedPort < 1 || parsedPort > 65535) {
            setStatus('ERROR: INVALID_PORT');
            return;
        }

        setStatus(proxyConfig.enabled ? 'ESTABLISHING_SECURE_TUNNEL...' : 'INITIATING_HANDSHAKE...');
        const channelArray = formData.channels
            .split(',')
            .map(c => c.trim())
            .filter(Boolean);

        const performArray = (formData.performCommands || '')
            .split(/\r?\n/)
            .map(line => line.trim())
            .filter(Boolean);
        const appSettings = ConfigService.loadSettings();

        const connectData = {
            ...formData,
            nick: trimmedNick,
            altNick: (formData.altNick || '').trim(),
            server: trimmedServer,
            port: parsedPort,
            channels: channelArray,
            proxy: {
                ...proxyConfig,
                host: proxyConfig.host.trim(),
                port: parseInt(proxyConfig.port, 10) || 9050,
            },
            saslEnabled,
            saslMechanism: formData.saslMechanism || 'PLAIN',
            saslAccount: (formData.saslAccount || trimmedNick).trim(),
            autoReconnect: Boolean(formData.autoReconnect),
            performCommands: performArray,
            quitMessage: appSettings.defaultQuitMessage || 'jbIRC',
        };

        ConfigService.saveConnection(connectData);
        onConnect(connectData);
    };

    return (
        <div className="h-full bg-black text-gray-400 font-mono overflow-y-auto relative safe-bottom">
            <div className="min-h-full flex items-center justify-center p-3 sm:p-4">
                <div className="w-full max-w-lg border border-neutral-800 bg-neutral-950 shadow-2xl relative z-10">
                    <div className="bg-neutral-900 border-b border-neutral-800 px-4 py-2 flex justify-between items-center text-xs tracking-widest">
                        <span>{onCancel ? 'jbIRC // ADD SERVER' : 'jbIRC'}</span>
                        <div className="flex items-center gap-2">
                            <div className={`w-2 h-2 rounded-full border ${proxyConfig.enabled ? 'bg-orange-500 border-orange-500' : 'bg-red-500/20 border-red-500'} transition-colors duration-500`}></div>
                            <div className={`w-2 h-2 rounded-full border ${saslEnabled ? 'bg-cyan-500 border-cyan-500' : 'bg-yellow-500/20 border-yellow-500'} transition-colors duration-500`}></div>
                            <div className="w-2 h-2 rounded-full bg-green-500 border border-green-500 animate-pulse"></div>
                            {onCancel && (
                                <button
                                    type="button"
                                    onClick={onCancel}
                                    className="ml-2 text-neutral-400 hover:text-white font-bold px-1"
                                    aria-label="Close"
                                >
                                    ✕
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="p-5 sm:p-8">
                        <div className="mb-6 sm:mb-8 text-center">
                            <h1 className="text-xl sm:text-2xl text-gray-100 font-bold tracking-tight mb-2">
                                SYSTEM ACCESS
                            </h1>
                            <div className="text-[11px] sm:text-xs text-neutral-600">
                                SECURE CONNECTION PROTOCOL // IRC-V3
                            </div>
                        </div>

                        {connectionError && (
                            <div className="mb-5 p-3 border border-red-900/70 bg-red-950/30 text-red-400 text-xs flex items-start justify-between gap-2">
                                <span className="break-words">{connectionError}</span>
                                {onClearError && (
                                    <button
                                        type="button"
                                        onClick={onClearError}
                                        className="text-red-500 hover:text-red-300 shrink-0 font-bold"
                                        aria-label="Dismiss error"
                                    >
                                        ✕
                                    </button>
                                )}
                            </div>
                        )}

                        <form onSubmit={handleSubmit} className="space-y-5 sm:space-y-6">
                            <div className="space-y-1">
                                <label className={`text-xs font-bold uppercase transition-colors duration-300 ${saslEnabled ? 'text-cyan-500' : 'text-neutral-500'}`}>
                                    Nickname {saslEnabled && '(SASL)'}
                                </label>
                                <div className="relative group">
                                    <span className={`absolute left-3 top-2.5 transition-colors duration-300 ${saslEnabled ? 'text-cyan-600' : 'text-neutral-600'}`}>@</span>
                                    <input
                                        name="nick"
                                        value={formData.nick}
                                        onChange={handleChange}
                                        placeholder="Enter alias..."
                                        autoCapitalize="none"
                                        autoCorrect="off"
                                        className={`w-full bg-neutral-900 border pl-8 pr-4 py-2 text-base sm:text-sm focus:outline-none transition-all placeholder-neutral-700 focus:ring-1 ${
                                            saslEnabled
                                            ? 'border-cyan-500 text-cyan-50 shadow-[0_0_8px_rgba(6,182,212,0.15)] focus:ring-cyan-500 focus:border-cyan-500'
                                            : `border-neutral-800 text-gray-200 ${themeStyles.focus}`
                                        }`}
                                        autoFocus
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-3 gap-3 sm:gap-4">
                                <div className="col-span-2 space-y-1">
                                    <label className="text-xs font-bold text-neutral-500 uppercase">Target Host</label>
                                    <input
                                        name="server"
                                        value={formData.server}
                                        onChange={handleChange}
                                        autoCapitalize="none"
                                        autoCorrect="off"
                                        className={`w-full bg-neutral-900 border border-neutral-800 text-gray-200 px-3 sm:px-4 py-2 text-base sm:text-sm focus:outline-none focus:ring-1 transition-all ${themeStyles.focus}`}
                                    />
                                </div>
                                <div className="space-y-1">
                                    <label className="text-xs font-bold text-neutral-500 uppercase">Port</label>
                                    <input
                                        name="port"
                                        type="number"
                                        inputMode="numeric"
                                        value={formData.port}
                                        onChange={handleChange}
                                        className={`w-full bg-neutral-900 border border-neutral-800 text-gray-200 px-2 sm:px-4 py-2 text-base sm:text-sm text-center focus:outline-none focus:ring-1 transition-all ${themeStyles.focus}`}
                                    />
                                </div>
                            </div>

                            <div className="space-y-1">
                                <label className="text-xs font-bold text-neutral-500 uppercase">Channels</label>
                                <input
                                    name="channels"
                                    value={formData.channels}
                                    onChange={handleChange}
                                    placeholder="#channel1, #channel2"
                                    autoCapitalize="none"
                                    autoCorrect="off"
                                    className={`w-full bg-neutral-900 border border-neutral-800 text-gray-200 px-3 sm:px-4 py-2 text-base sm:text-sm focus:outline-none focus:ring-1 transition-all placeholder-neutral-700 ${themeStyles.focus}`}
                                />
                            </div>

                            <div className={`border border-dashed border-neutral-800 p-4 relative mt-6 transition-all duration-300 ${saslEnabled ? 'bg-cyan-950/10 border-cyan-900/50' : ''}`}>
                                <div className="absolute -top-2 left-3 bg-neutral-950 px-2 text-[10px] text-neutral-500 font-bold uppercase tracking-wider flex items-center gap-2">
                                    Authentication
                                    {saslEnabled && <span className="text-cyan-500 animate-pulse">● SASL READY</span>}
                                </div>

                                <div className="flex justify-between items-center gap-2">
                                    <span className={`text-xs transition-colors duration-300 ${saslEnabled ? 'text-cyan-400' : 'text-neutral-400'}`}>
                                        Authenticate via SASL?
                                    </span>
                                    <button
                                        type="button"
                                        onClick={toggleSasl}
                                        className={`cursor-pointer text-[10px] px-2 py-1 border transition-all duration-300 shrink-0 hover:shadow-[0_0_10px_rgba(0,0,0,0.5)] ${
                                            saslEnabled
                                            ? 'border-cyan-500 text-cyan-500 bg-cyan-500/10 shadow-[0_0_8px_rgba(6,182,212,0.2)]'
                                            : 'border-neutral-700 text-neutral-500 hover:text-neutral-300 hover:border-neutral-500'
                                        }`}
                                    >
                                        {saslEnabled ? '[ DISABLE_AUTH ]' : '[ ENABLE_SASL ]'}
                                    </button>
                                </div>

                                <div className={`grid transition-all duration-300 ease-in-out ${saslEnabled ? 'grid-rows-[1fr] opacity-100 mt-4' : 'grid-rows-[0fr] opacity-0 mt-0 pointer-events-none'}`}>
                                    <div className="overflow-hidden min-h-0">
                                        <div className="space-y-3">
                                            <div className="grid grid-cols-2 gap-2">
                                                {['PLAIN', 'EXTERNAL'].map((mech) => (
                                                    <button
                                                        key={mech}
                                                        type="button"
                                                        onClick={() => {
                                                            setFormData(prev => ({ ...prev, saslMechanism: mech }));
                                                            setStatus(`SASL_MECH: ${mech}`);
                                                        }}
                                                        className={`cursor-pointer py-1.5 text-[10px] font-mono border transition-all duration-300 ${
                                                            formData.saslMechanism === mech
                                                                ? 'border-cyan-500 text-cyan-400 bg-cyan-500/10 shadow-[0_0_8px_rgba(6,182,212,0.18)]'
                                                                : 'border-neutral-800 text-neutral-500 bg-neutral-900 hover:text-neutral-300 hover:border-neutral-600'
                                                        }`}
                                                    >
                                                        {mech === 'EXTERNAL' ? '[ CERTFP_EXTERNAL ]' : '[ PLAIN_AUTH ]'}
                                                    </button>
                                                ))}
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-[10px] text-cyan-600 font-bold uppercase flex items-center gap-2">
                                                    Account Name {formData.saslMechanism === 'EXTERNAL' && '(Optional)'}
                                                </label>
                                                <input
                                                    name="saslAccount"
                                                    value={formData.saslAccount}
                                                    onChange={handleChange}
                                                    placeholder="Mirrors nickname..."
                                                    autoCapitalize="none"
                                                    autoCorrect="off"
                                                    className="w-full bg-neutral-900 border border-cyan-500/50 text-cyan-100 text-sm sm:text-xs py-2 px-2 focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-500/30 placeholder-cyan-900/50 transition-all"
                                                />
                                            </div>
                                            {formData.saslMechanism === 'EXTERNAL' ? (
                                                <>
                                                    <div className="space-y-1">
                                                        <div className="flex justify-between items-center">
                                                            <label className="text-[10px] text-neutral-600 uppercase">Client Cert (PEM)</label>
                                                            <label className="text-[10px] px-1.5 py-0.5 border border-cyan-900/60 text-cyan-500 hover:border-cyan-500 hover:text-cyan-300 cursor-pointer transition-colors">
                                                                [ LOAD_CERT ]
                                                                <input type="file" accept=".pem,.crt" onChange={handlePemFileLoad('clientCertPem')} className="hidden" />
                                                            </label>
                                                        </div>
                                                        <textarea
                                                            name="clientCertPem"
                                                            rows={2}
                                                            value={formData.clientCertPem}
                                                            onChange={handleChange}
                                                            placeholder="-----BEGIN CERTIFICATE-----..."
                                                            className="w-full bg-neutral-900 border border-neutral-800 text-gray-300 text-sm sm:text-xs py-2 px-2 focus:outline-none focus:border-cyan-500 placeholder-neutral-700 transition-all"
                                                        />
                                                    </div>
                                                    <div className="space-y-1">
                                                        <div className="flex justify-between items-center">
                                                            <label className="text-[10px] text-neutral-600 uppercase">Private Key (PEM)</label>
                                                            <label className="text-[10px] px-1.5 py-0.5 border border-cyan-900/60 text-cyan-500 hover:border-cyan-500 hover:text-cyan-300 cursor-pointer transition-colors">
                                                                [ LOAD_KEY ]
                                                                <input type="file" accept=".pem,.key" onChange={handlePemFileLoad('clientKeyPem')} className="hidden" />
                                                            </label>
                                                        </div>
                                                        <textarea
                                                            name="clientKeyPem"
                                                            rows={2}
                                                            value={formData.clientKeyPem}
                                                            onChange={handleChange}
                                                            placeholder="-----BEGIN PRIVATE KEY-----..."
                                                            className="w-full bg-neutral-900 border border-neutral-800 text-gray-300 text-sm sm:text-xs py-2 px-2 focus:outline-none focus:border-cyan-500 placeholder-neutral-700 transition-all"
                                                        />
                                                    </div>
                                                </>
                                            ) : (
                                                <div className="space-y-1">
                                                    <label className="text-[10px] text-neutral-600 uppercase">SASL Password</label>
                                                    <input
                                                        name="saslPassword"
                                                        type="password"
                                                        value={formData.saslPassword}
                                                        onChange={handleChange}
                                                        className="w-full bg-neutral-900 border border-neutral-800 text-gray-300 text-sm sm:text-xs py-2 px-2 focus:outline-none focus:border-cyan-500 transition-all"
                                                    />
                                                </div>
                                            )}
                                            <div className="space-y-1">
                                                <label className="text-[10px] text-neutral-600 uppercase">Server Password (Optional / ZNC)</label>
                                                <input
                                                    name="serverPassword"
                                                    type="password"
                                                    value={formData.serverPassword}
                                                    onChange={handleChange}
                                                    placeholder="PASS..."
                                                    className="w-full bg-neutral-900 border border-neutral-800 text-gray-300 text-sm sm:text-xs py-2 px-2 focus:outline-none focus:border-cyan-500 placeholder-neutral-700 transition-all"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className={`border border-dashed border-neutral-800 p-4 relative mt-6 transition-all duration-300 ${proxyConfig.enabled ? 'bg-orange-950/10 border-orange-900/50' : ''}`}>
                                <div className="absolute -top-2 left-3 bg-neutral-950 px-2 text-[10px] text-neutral-500 font-bold uppercase tracking-wider flex items-center gap-2">
                                    Network Routing
                                    {proxyConfig.enabled && <span className="text-orange-500 animate-pulse">● ACTIVE</span>}
                                </div>

                                <div className="flex justify-between items-center gap-2">
                                    <span className={`text-xs transition-colors duration-300 ${proxyConfig.enabled ? 'text-orange-400' : 'text-neutral-400'}`}>
                                        Route traffic via Proxy/Tor?
                                    </span>
                                    <button
                                        type="button"
                                        onClick={toggleTor}
                                        className={`cursor-pointer text-[10px] px-2 py-1 border transition-all duration-300 shrink-0 hover:shadow-[0_0_10px_rgba(0,0,0,0.5)] ${
                                            proxyConfig.enabled
                                            ? 'border-orange-500 text-orange-500 bg-orange-500/10 shadow-[0_0_8px_rgba(249,115,22,0.2)]'
                                            : 'border-neutral-700 text-neutral-500 hover:text-neutral-300 hover:border-neutral-500'
                                        }`}
                                    >
                                        {proxyConfig.enabled ? '[ DISABLE_PROXY ]' : '[ LOAD_TOR_PRESET ]'}
                                    </button>
                                </div>

                                <div className={`grid transition-all duration-300 ease-in-out ${proxyConfig.enabled ? 'grid-rows-[1fr] opacity-100 mt-4' : 'grid-rows-[0fr] opacity-0 mt-0 pointer-events-none'}`}>
                                    <div className={`${proxyConfig.enabled ? 'overflow-visible' : 'overflow-hidden'} min-h-0`}>
                                        <div className="grid grid-cols-3 gap-3">
                                            <div className="space-y-1 relative">
                                                <label className="text-[10px] text-neutral-600 uppercase">Type</label>
                                                <div className="relative group">
                                                    <button
                                                        type="button"
                                                        onClick={() => setProxyDropdownOpen(!proxyDropdownOpen)}
                                                        className={`w-full bg-neutral-900 border text-left text-xs py-2 px-3 flex items-center justify-between transition-colors focus:outline-none ${
                                                            proxyDropdownOpen
                                                                ? 'border-orange-500 text-orange-500'
                                                                : 'border-neutral-800 text-gray-300 hover:border-neutral-600'
                                                        }`}
                                                    >
                                                        <span className="font-mono">{proxyConfig.type}</span>
                                                        <svg
                                                            className={`w-3 h-3 transition-transform duration-300 ease-in-out ${proxyDropdownOpen ? 'rotate-180 text-orange-500' : 'text-neutral-500'}`}
                                                            fill="none" viewBox="0 0 24 24" stroke="currentColor"
                                                        >
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                                        </svg>
                                                    </button>

                                                    {proxyDropdownOpen && (
                                                        <div
                                                            className="fixed inset-0 z-40"
                                                            onClick={() => setProxyDropdownOpen(false)}
                                                        />
                                                    )}

                                                    <div className={`absolute top-full left-0 w-full mt-1 bg-neutral-950 border border-neutral-800 shadow-xl z-50 overflow-y-auto transition-all duration-200 origin-top ${
                                                        proxyDropdownOpen ? 'max-h-56 opacity-100 scale-y-100' : 'max-h-0 opacity-0 scale-y-95 pointer-events-none'
                                                    }`}>
                                                        {['SOCKS5', 'SOCKS4', 'TOR', 'HTTP', 'HTTPS'].map((option) => (
                                                            <div
                                                                key={option}
                                                                onClick={() => {
                                                                    if (option === 'TOR') {
                                                                        setProxyConfig(prev => ({
                                                                            ...prev,
                                                                            type: 'TOR',
                                                                            host: '127.0.0.1',
                                                                            port: 9050,
                                                                        }));
                                                                        setStatus('PROXY_CONFIG: TOR');
                                                                    } else {
                                                                        setProxyConfig(prev => ({
                                                                            ...prev,
                                                                            type: option,
                                                                            port: (option === 'HTTP' && Number(prev.port) === 9050)
                                                                                ? 8080
                                                                                : (option === 'HTTPS' && Number(prev.port) === 9050)
                                                                                    ? 443
                                                                                    : prev.port,
                                                                        }));
                                                                        setStatus(`PROXY_CONFIG: ${option}`);
                                                                    }
                                                                    setProxyDropdownOpen(false);
                                                                }}
                                                                className={`px-3 py-2 text-xs cursor-pointer font-mono border-l-2 transition-all ${
                                                                    proxyConfig.type === option
                                                                        ? 'bg-neutral-900 text-orange-400 border-orange-500'
                                                                        : 'text-gray-400 border-transparent hover:bg-neutral-900 hover:text-gray-200 hover:border-neutral-700'
                                                                }`}
                                                            >
                                                                {option}
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-[10px] text-neutral-600 uppercase">Proxy Host</label>
                                                <input
                                                    name="host"
                                                    value={proxyConfig.host}
                                                    onChange={handleProxyChange}
                                                    autoCapitalize="none"
                                                    autoCorrect="off"
                                                    className="w-full bg-neutral-900 border border-neutral-800 text-gray-300 text-sm sm:text-xs py-2 px-2 focus:outline-none focus:border-orange-500"
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-[10px] text-neutral-600 uppercase">Proxy Port</label>
                                                <input
                                                    name="port"
                                                    type="number"
                                                    inputMode="numeric"
                                                    value={proxyConfig.port}
                                                    onChange={handleProxyChange}
                                                    className="w-full bg-neutral-900 border border-neutral-800 text-gray-300 text-sm sm:text-xs py-2 px-2 text-center focus:outline-none focus:border-orange-500"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className={`border border-dashed border-neutral-800 p-4 relative mt-6 transition-all duration-300 ${advancedOpen ? 'bg-emerald-950/10 border-emerald-900/50' : ''}`}>
                                <div className="absolute -top-2 left-3 bg-neutral-950 px-2 text-[10px] text-neutral-500 font-bold uppercase tracking-wider flex items-center gap-2">
                                    Advanced Session
                                    {advancedOpen && <span className="text-emerald-500 animate-pulse">● OVERRIDES</span>}
                                </div>

                                <div className="flex justify-between items-center gap-2">
                                    <span className={`text-xs transition-colors duration-300 ${advancedOpen ? 'text-emerald-400' : 'text-neutral-400'}`}>
                                        Configure Alt Nick &amp; Perform?
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const nextState = !advancedOpen;
                                            setAdvancedOpen(nextState);
                                            setStatus(nextState ? 'MODULE_LOADED: SESSION_ADV' : 'MODULE_UNLOADED: SESSION_ADV');
                                        }}
                                        className={`cursor-pointer text-[10px] px-2 py-1 border transition-all duration-300 shrink-0 hover:shadow-[0_0_10px_rgba(0,0,0,0.5)] ${
                                            advancedOpen
                                            ? 'border-emerald-500 text-emerald-500 bg-emerald-500/10 shadow-[0_0_8px_rgba(16,185,129,0.2)]'
                                            : 'border-neutral-700 text-neutral-500 hover:text-neutral-300 hover:border-neutral-500'
                                        }`}
                                    >
                                        {advancedOpen ? '[ HIDE_ADV ]' : '[ CONFIGURE_ADV ]'}
                                    </button>
                                </div>

                                <div className={`grid transition-all duration-300 ease-in-out ${advancedOpen ? 'grid-rows-[1fr] opacity-100 mt-4' : 'grid-rows-[0fr] opacity-0 mt-0 pointer-events-none'}`}>
                                    <div className="overflow-hidden min-h-0">
                                        <div className="space-y-3">
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                                                <div className="space-y-1">
                                                    <label className="text-[10px] text-neutral-600 uppercase">Alternate Nick</label>
                                                    <input
                                                        name="altNick"
                                                        value={formData.altNick}
                                                        onChange={handleChange}
                                                        placeholder={`${formData.nick || 'nick'}_`}
                                                        autoCapitalize="none"
                                                        autoCorrect="off"
                                                        className="w-full bg-neutral-900 border border-neutral-800 text-gray-300 text-sm sm:text-xs py-2 px-2 focus:outline-none focus:border-emerald-500 placeholder-neutral-700 transition-all"
                                                    />
                                                </div>
                                                <label className="flex items-center space-x-2.5 cursor-pointer select-none group py-2">
                                                    <div className={`w-4 h-4 border flex items-center justify-center transition-colors duration-300 shrink-0 ${formData.autoReconnect ? 'border-emerald-500 bg-emerald-500/10' : 'border-neutral-600'}`}>
                                                        <div className={`w-2 h-2 bg-emerald-500 transition-all duration-300 ${formData.autoReconnect ? 'opacity-100 scale-100' : 'opacity-0 scale-0'}`}></div>
                                                    </div>
                                                    <input type="checkbox" name="autoReconnect" checked={formData.autoReconnect} onChange={handleChange} className="hidden" />
                                                    <span className="text-xs text-gray-400 group-hover:text-gray-200 transition-colors">AUTO_RECONNECT</span>
                                                </label>
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-[10px] text-neutral-600 uppercase">On-Connect Perform (1 command per line)</label>
                                                <textarea
                                                    name="performCommands"
                                                    rows={2}
                                                    value={formData.performCommands}
                                                    onChange={handleChange}
                                                    placeholder={'/msg NickServ IDENTIFY pass\n/mode yournick +x'}
                                                    className="w-full bg-neutral-900 border border-neutral-800 text-gray-300 text-sm sm:text-xs py-2 px-2 focus:outline-none focus:border-emerald-500 placeholder-neutral-700 transition-all"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                                <label className="flex items-center space-x-3 cursor-pointer select-none group">
                                    <div className={`w-4 h-4 border flex items-center justify-center transition-colors duration-300 ${formData.tls ? 'border-green-500 bg-green-500/10' : 'border-neutral-600'}`}>
                                        <div className={`w-2 h-2 bg-green-500 transition-all duration-300 ${formData.tls ? 'opacity-100 scale-100' : 'opacity-0 scale-0'}`}></div>
                                    </div>
                                    <input type="checkbox" name="tls" checked={formData.tls} onChange={handleChange} className="hidden" />
                                    <span className="text-xs text-gray-400 group-hover:text-gray-200 transition-colors">SSL_ENCRYPTION</span>
                                </label>

                                {formData.tls && (
                                    <label className="flex items-center space-x-2 cursor-pointer select-none group">
                                        <div className={`w-3.5 h-3.5 border flex items-center justify-center transition-colors duration-300 ${formData.allowInvalidCerts ? 'border-yellow-500 bg-yellow-500/10' : 'border-neutral-700'}`}>
                                            <div className={`w-1.5 h-1.5 bg-yellow-500 transition-all duration-300 ${formData.allowInvalidCerts ? 'opacity-100 scale-100' : 'opacity-0 scale-0'}`}></div>
                                        </div>
                                        <input type="checkbox" name="allowInvalidCerts" checked={formData.allowInvalidCerts} onChange={handleChange} className="hidden" />
                                        <span className="text-[11px] text-neutral-500 group-hover:text-neutral-300 transition-colors">ALLOW_SELF_SIGNED</span>
                                    </label>
                                )}
                            </div>

                            <button
                                type="submit"
                                className={`w-full font-bold py-3 mt-4 border transition-all duration-300 uppercase tracking-widest text-sm ${
                                    proxyConfig.enabled
                                        ? 'bg-orange-950/30 border-orange-900 text-orange-500 hover:bg-orange-900/20 hover:shadow-[0_0_20px_rgba(249,115,22,0.15)]'
                                        : `${themeStyles.bg} ${themeStyles.hoverBg} ${themeStyles.border} text-white cursor-pointer hover:shadow-[0_0_15px_rgba(255,255,255,0.1)]`
                                }`}
                            >
                                {proxyConfig.enabled ? '[ INITIALIZE TUNNEL ]' : '[ CONNECT ]'}
                            </button>
                        </form>
                    </div>

                    <div className="bg-neutral-900 border-t border-neutral-800 px-4 py-1.5 text-[10px] text-neutral-500 flex justify-between uppercase">
                        <span className="truncate">Status: <span className={`transition-colors duration-500 ${proxyConfig.enabled ? "text-orange-400" : themeStyles.text}`}>{status}</span></span>
                    </div>
                </div>
            </div>

            <div
                className="fixed inset-0 pointer-events-none opacity-[0.03]"
                style={{ backgroundImage: 'linear-gradient(#333 1px, transparent 1px), linear-gradient(90deg, #333 1px, transparent 1px)', backgroundSize: '40px 40px' }}
            />
        </div>
    );
}
