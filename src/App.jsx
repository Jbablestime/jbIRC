import React, { useState, useEffect, useRef } from 'react';
import Auth from './components/Auth';
import Chat from './components/Chat';
import TitleBar from './components/TitleBar';
import { ircBridge } from './services/ircBridge';

export default function App() {
    const [viewState, setViewState] = useState('intro');
    const [connectionDetails, setConnectionDetails] = useState(null);
    const [connectionStatusText, setConnectionStatusText] = useState('CONNECTING TO...');
    const [connectionError, setConnectionError] = useState('');
    const transitionTimerRef = useRef(null);
    const viewStateRef = useRef(viewState);

    const primaryServerIdRef = useRef('');

    useEffect(() => {
        viewStateRef.current = viewState;
    }, [viewState]);

    const clearTransitionTimer = () => {
        if (transitionTimerRef.current) {
            clearTimeout(transitionTimerRef.current);
            transitionTimerRef.current = null;
        }
    };

    const handleConnect = async (details) => {
        clearTransitionTimer();
        const serverId = details.serverId || `${details.server}:${details.port}`;
        const connReq = { ...details, serverId };
        primaryServerIdRef.current = serverId;
        setConnectionError('');
        setConnectionStatusText(`CONNECTING TO ${details.server}...`);
        setConnectionDetails(connReq);
        setViewState('connecting');

        try {
            await ircBridge.connect(connReq);
        } catch (err) {
            const msg = typeof err === 'string' ? err : (err?.message || 'Failed to initiate connection');
            setConnectionError(msg);
            setViewState('intro');
            setConnectionDetails(null);
        }
    };

    const handleDisconnect = async () => {
        clearTransitionTimer();
        try {
            await ircBridge.disconnect(null);
        } catch (err) {
            console.error('Error disconnecting:', err);
        }
        primaryServerIdRef.current = '';
        setViewState('transition-to-intro');

        transitionTimerRef.current = setTimeout(() => {
            setViewState('intro');
            setConnectionDetails(null);
        }, 400);
    };

    const handleCancelConnection = async () => {
        clearTransitionTimer();
        try {
            await ircBridge.disconnect(primaryServerIdRef.current || null);
        } catch (err) {
            console.error('Error cancelling connection:', err);
        }
        primaryServerIdRef.current = '';
        setViewState('intro');
        setConnectionDetails(null);
    };

    useEffect(() => {
        const removeListener = ircBridge.onStatus((payload) => {
            const evServerId = payload?.serverId || '';
            const state = typeof payload === 'string'
                ? (payload === 'Connected' ? 'connected' : payload.startsWith('ERROR:') ? 'error' : 'status')
                : payload?.state;
            const message = typeof payload === 'string' ? payload : (payload?.message || '');

            if (viewStateRef.current === 'connecting' || viewStateRef.current === 'transition-to-chat') {
                if (evServerId && primaryServerIdRef.current && evServerId !== primaryServerIdRef.current) {
                    return;
                }
                if (state === 'connecting' || state === 'status') {
                    if (message) {
                        setConnectionStatusText(message);
                    }
                } else if (state === 'connected') {
                    setConnectionDetails((prev) => (prev ? {
                        ...prev,
                        nick: payload?.nick || prev.nick,
                        initialCaps: payload?.caps || prev.initialCaps || {},
                    } : prev));
                    clearTransitionTimer();
                    setConnectionError('');
                    setViewState('transition-to-chat');

                    transitionTimerRef.current = setTimeout(() => {
                        setViewState('chat');
                    }, 400);
                } else if (state === 'error') {
                    const cleanMsg = message.replace(/^ERROR:\s*/i, '') || 'Connection failed';
                    clearTransitionTimer();
                    setConnectionError(cleanMsg);
                    setViewState('intro');
                    setConnectionDetails(null);
                } else if (state === 'disconnected') {
                    if (viewStateRef.current === 'connecting') {
                        setConnectionError(message || 'Connection closed by server');
                        setViewState('intro');
                        setConnectionDetails(null);
                    }
                }
            }
        });

        return () => {
            clearTransitionTimer();
            removeListener();
        };
    }, []);

    const getIntroStyle = () => {
        switch (viewState) {
            case 'intro':
            case 'connecting':
                return 'opacity-100 scale-100 translate-y-0 z-20';
            case 'transition-to-chat':
                return 'opacity-0 scale-95 -translate-y-10 z-20 pointer-events-none';
            case 'chat':
                return 'opacity-0 scale-95 -translate-y-10 z-0 pointer-events-none';
            case 'transition-to-intro':
                return 'opacity-100 scale-100 translate-y-0 z-20';
            default:
                return '';
        }
    };

    const getConnectingStyle = () => {
        switch (viewState) {
            case 'connecting':
                return 'opacity-100 scale-100 translate-y-0 z-50';
            case 'transition-to-chat':
                return 'opacity-0 scale-95 -translate-y-10 z-50 pointer-events-none';
            default:
                return 'opacity-0 scale-95 translate-y-10 z-0 pointer-events-none';
        }
    };

    const getChatStyle = () => {
        switch (viewState) {
            case 'intro':
            case 'connecting':
                return 'opacity-0 scale-95 translate-y-10 z-0 pointer-events-none';
            case 'transition-to-chat':
            case 'chat':
                return 'opacity-100 scale-100 translate-y-0 z-10';
            case 'transition-to-intro':
                return 'opacity-0 scale-95 translate-y-10 z-0 pointer-events-none';
            default:
                return '';
        }
    };

    return (
        <div className="flex flex-col h-dvh w-screen overflow-hidden bg-black font-mono">
            <TitleBar />

            <div className="flex-1 relative overflow-hidden">
                <div className={`absolute inset-0 transition-all duration-400 ease-in-out transform ${getIntroStyle()}`}>
                    <Auth
                        onConnect={handleConnect}
                        connectionError={connectionError}
                        onClearError={() => setConnectionError('')}
                    />
                </div>

                {(viewState === 'connecting' || viewState === 'transition-to-chat') && (
                    <div className={`absolute inset-0 flex flex-col items-center justify-center p-4 bg-black/90 backdrop-blur-sm transition-all duration-200 ease-out transform ${getConnectingStyle()}`}>
                        <div className="text-center p-6 sm:p-8 border border-neutral-900 bg-neutral-950 rounded-lg shadow-2xl max-w-md w-full">
                            <h2 className="text-base sm:text-xl text-white font-bold tracking-widest mb-2 animate-pulse">
                                SECURE HANDSHAKE IN PROGRESS
                            </h2>
                            <div className="text-neutral-400 text-xs font-mono mb-6 break-words">
                                {connectionStatusText}
                            </div>

                            <div className="flex justify-center gap-1.5">
                                <div className="w-1.5 h-8 bg-green-600 animate-[pulse_1s_ease-in-out_infinite]" style={{ animationDelay: '0ms' }}></div>
                                <div className="w-1.5 h-8 bg-green-600 animate-[pulse_1s_ease-in-out_infinite]" style={{ animationDelay: '150ms' }}></div>
                                <div className="w-1.5 h-8 bg-green-600 animate-[pulse_1s_ease-in-out_infinite]" style={{ animationDelay: '300ms' }}></div>
                                <div className="w-1.5 h-8 bg-green-600 animate-[pulse_1s_ease-in-out_infinite]" style={{ animationDelay: '450ms' }}></div>
                            </div>

                            <button
                                onClick={handleCancelConnection}
                                className="group border border-red-900/50 bg-red-950/20 px-6 py-2 mt-6 rounded text-xs text-red-500 hover:bg-red-900 hover:text-white hover:border-red-500 transition-all uppercase tracking-wider"
                            >
                                [ Abort ]
                            </button>

                            <div className="mt-6 text-[10px] text-neutral-600 font-mono truncate">
                                {connectionDetails?.server}:{connectionDetails?.port}
                            </div>
                        </div>
                    </div>
                )}

                {(connectionDetails || viewState === 'transition-to-intro') && (
                    <div className={`absolute inset-0 transition-all duration-400 ease-in-out transform ${getChatStyle()}`}>
                        <Chat
                            connectionDetails={connectionDetails || { channels: [], server: '', nick: '', client: 'jbIRC' }}
                            isConnected={viewState === 'chat' || viewState === 'transition-to-chat'}
                            onDisconnect={handleDisconnect}
                        />
                    </div>
                )}
            </div>
        </div>
    );
}
