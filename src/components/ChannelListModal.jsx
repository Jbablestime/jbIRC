import React, { useState, useMemo } from 'react';
import { FormattedIrcText } from '../utils/ircFormatting';

export default function ChannelListModal({
    isOpen,
    onClose,
    channels,
    loading,
    serverLabel,
    onRefresh,
    onJoinChannel,
}) {
    const [query, setQuery] = useState('');

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        const list = q
            ? channels.filter(
                (c) =>
                    c.channel.toLowerCase().includes(q) ||
                    (c.topic || '').toLowerCase().includes(q)
            )
            : channels;
        return [...list].sort((a, b) => (b.users || 0) - (a.users || 0)).slice(0, 300);
    }, [channels, query]);

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-sm font-mono">
            <div className="w-full max-w-2xl h-[80dvh] bg-neutral-950 border border-neutral-800 shadow-2xl flex flex-col">
                <div className="h-11 border-b border-neutral-800 bg-neutral-900/60 flex items-center justify-between px-4 shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-bold uppercase tracking-widest text-gray-200 truncate">
                            Channel List // {serverLabel}
                        </span>
                        <span className="text-[10px] text-neutral-500">({channels.length})</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                        <button
                            type="button"
                            onClick={onRefresh}
                            className="text-[10px] px-2.5 py-1 border border-neutral-700 text-neutral-300 hover:border-neutral-500 hover:text-white uppercase"
                        >
                            {loading ? 'Loading...' : 'Refresh'}
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            className="text-neutral-400 hover:text-white px-2 py-1"
                        >
                            ✕
                        </button>
                    </div>
                </div>

                <div className="p-3 border-b border-neutral-800 bg-neutral-900/30 shrink-0">
                    <input
                        type="text"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Filter by channel name or topic..."
                        autoFocus
                        className="w-full bg-neutral-950 border border-neutral-800 focus:border-neutral-600 px-3 py-1.5 text-xs text-white placeholder-neutral-600 outline-none"
                    />
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-neutral-900">
                    {filtered.length === 0 ? (
                        <div className="p-6 text-center text-xs text-neutral-500">
                            {loading ? 'Fetching channel list from server...' : 'No channels match your filter.'}
                        </div>
                    ) : (
                        filtered.map((item) => (
                            <div
                                key={item.channel}
                                onClick={() => {
                                    onJoinChannel(item.channel);
                                    onClose();
                                }}
                                className="px-4 py-2.5 hover:bg-neutral-900/70 cursor-pointer flex items-start justify-between gap-3 transition-colors"
                            >
                                <div className="min-w-0 flex-1">
                                    <div className="text-xs font-bold text-gray-200 truncate">{item.channel}</div>
                                    {item.topic && (
                                        <div className="text-[11px] text-neutral-500 truncate mt-0.5">
                                            <FormattedIrcText text={item.topic} />
                                        </div>
                                    )}
                                </div>
                                <span className="text-[10px] text-neutral-400 bg-neutral-900 border border-neutral-800 px-2 py-0.5 shrink-0 tabular-nums">
                                    {item.users ?? 0} usr
                                </span>
                            </div>
                        ))
                    )}
                </div>
            </div>
        </div>
    );
}
