import React from 'react';
import { ircBridge } from '../services/ircBridge';

// Standard mIRC 16-color palette + extended colors (https://modern.ircdocs.horse/formatting.html)
export const MIRC_COLORS = {
    0: '#ffffff',
    1: '#000000',
    2: '#3b82f6',
    3: '#22c55e',
    4: '#ef4444',
    5: '#991b1b',
    6: '#a855f7',
    7: '#f97316',
    8: '#eab308',
    9: '#4ade80',
    10: '#06b6d4',
    11: '#22d3ee',
    12: '#60a5fa',
    13: '#ec4899',
    14: '#71717a',
    15: '#d4d4d8',
    16: '#470000', 17: '#472100', 18: '#474700', 19: '#324700', 20: '#004700', 21: '#00472c', 22: '#004747', 23: '#002747',
    24: '#000047', 25: '#2e0047', 26: '#470047', 27: '#47002a', 28: '#740000', 29: '#743a00', 30: '#747400', 31: '#517400',
    32: '#007400', 33: '#007449', 34: '#007474', 35: '#004074', 36: '#000074', 37: '#4b0074', 38: '#740074', 39: '#740045',
    40: '#b50000', 41: '#b56300', 42: '#b5b500', 43: '#7db500', 44: '#00b500', 45: '#00b571', 46: '#00b5b5', 47: '#0063b5',
    48: '#0000b5', 49: '#7500b5', 50: '#b500b5', 51: '#b5006b', 52: '#ff0000', 53: '#ff8c00', 54: '#ffff00', 55: '#b2ff00',
    56: '#00ff00', 57: '#00ff9f', 58: '#00ffff', 59: '#008cff', 60: '#0000ff', 61: '#a500ff', 62: '#ff00ff', 63: '#ff0098',
    64: '#ff5959', 65: '#ffb459', 66: '#ffff71', 67: '#cfff60', 68: '#6fff6f', 69: '#65ffc9', 70: '#6dffff', 71: '#59b4ff',
    72: '#5959ff', 73: '#c459ff', 74: '#ff66ff', 75: '#ff59bc', 76: '#ff9c9c', 77: '#ffd39c', 78: '#ffff9c', 79: '#e2ff9c',
    80: '#9cff9c', 81: '#9cffdb', 82: '#9cffff', 83: '#9cd3ff', 84: '#9c9cff', 85: '#dc9cff', 86: '#ff9cff', 87: '#ff94d3',
    88: '#000000', 89: '#131313', 90: '#282828', 91: '#363636', 92: '#4d4d4d', 93: '#656565', 94: '#818181', 95: '#9f9f9f',
    96: '#bcbcbc', 97: '#e2e2e2', 98: '#ffffff',
};

const URL_REGEX = /(https?:\/\/[^\s<>"]+)/gi;

function splitUrls(text, keyPrefix, suppressSet = null) {
    const parts = text.split(URL_REGEX);
    if (parts.length === 1) return text;

    return parts.map((part, idx) => {
        if (!part) return null;
        if (/^https?:\/\//i.test(part)) {
            let cleanUrl = part;
            let trailing = '';
            while (cleanUrl.length > 8 && /[.,!?;:'"]$/.test(cleanUrl)) {
                trailing = cleanUrl.slice(-1) + trailing;
                cleanUrl = cleanUrl.slice(0, -1);
            }
            if (cleanUrl.endsWith(')') && !cleanUrl.includes('(')) {
                trailing = ')' + trailing;
                cleanUrl = cleanUrl.slice(0, -1);
            }

            if (suppressSet && suppressSet.has(cleanUrl)) {
                return trailing ? <React.Fragment key={`${keyPrefix}-u-${idx}`}>{trailing}</React.Fragment> : null;
            }

            return (
                <React.Fragment key={`${keyPrefix}-u-${idx}`}>
                    <a
                        href={cleanUrl}
                        onClick={(e) => {
                            e.preventDefault();
                            ircBridge.openExternal(cleanUrl);
                        }}
                        className="underline decoration-neutral-500 hover:decoration-current hover:text-white transition-colors break-all"
                        title={`Open ${cleanUrl}`}
                    >
                        {cleanUrl}
                    </a>
                    {trailing}
                </React.Fragment>
            );
        }
        return <React.Fragment key={`${keyPrefix}-t-${idx}`}>{part}</React.Fragment>;
    });
}

export function extractImageUrls(text) {
    if (!text) return [];
    const matches = text.match(/https?:\/\/[^\s<>"]+/gi);
    if (!matches) return [];
    const seen = new Set();
    const out = [];
    for (const raw of matches) {
        const clean = raw.replace(/[.,!?;:'")]+$/, '');
        if (/^https?:\/\/[^?#]+\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(clean) && !seen.has(clean)) {
            seen.add(clean);
            out.push(clean);
            if (out.length >= 2) break;
        }
    }
    return out;
}

export function FormattedIrcText({ text, suppressUrls = null }) {
    if (!text) return null;
    const suppressSet = suppressUrls && suppressUrls.length > 0 ? new Set(suppressUrls) : null;

    // Fast path when no mIRC control characters exist
    if (!/[\x02\x03\x0F\x11\x16\x1D\x1E\x1F]/.test(text)) {
        return <>{splitUrls(text, 'plain', suppressSet)}</>;
    }

    const segments = [];
    let bold = false;
    let italic = false;
    let underline = false;
    let strikethrough = false;
    let reverse = false;
    let fg = null;
    let bg = null;
    let buf = '';

    const flush = () => {
        if (!buf) return;
        segments.push({
            text: buf,
            bold,
            italic,
            underline,
            strikethrough,
            reverse,
            fg,
            bg,
        });
        buf = '';
    };

    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        switch (code) {
            case 0x02:
                flush();
                bold = !bold;
                break;
            case 0x1D:
                flush();
                italic = !italic;
                break;
            case 0x1F:
                flush();
                underline = !underline;
                break;
            case 0x1E:
                flush();
                strikethrough = !strikethrough;
                break;
            case 0x11:
                // Already monospace in jbIRC
                break;
            case 0x16:
                flush();
                reverse = !reverse;
                break;
            case 0x0F:
                flush();
                bold = false;
                italic = false;
                underline = false;
                strikethrough = false;
                reverse = false;
                fg = null;
                bg = null;
                break;
            case 0x03: {
                flush();
                const rest = text.slice(i + 1);
                const match = /^(\d{1,2})(?:,(\d{1,2}))?/.exec(rest);
                if (match) {
                    const fgNum = parseInt(match[1], 10);
                    fg = fgNum === 99 ? null : (MIRC_COLORS[fgNum] || null);
                    if (match[2] !== undefined) {
                        const bgNum = parseInt(match[2], 10);
                        bg = bgNum === 99 ? null : (MIRC_COLORS[bgNum] || null);
                    }
                    i += match[0].length;
                } else {
                    fg = null;
                    bg = null;
                }
                break;
            }
            default:
                buf += text[i];
                break;
        }
    }
    flush();

    return (
        <>
            {segments.map((seg, idx) => {
                const classes = [];
                if (seg.bold) classes.push('font-bold');
                if (seg.italic) classes.push('italic');
                if (seg.underline && seg.strikethrough) classes.push('underline line-through');
                else if (seg.underline) classes.push('underline');
                else if (seg.strikethrough) classes.push('line-through');

                const style = {};
                if (seg.reverse) {
                    style.color = seg.bg || '#000000';
                    style.backgroundColor = seg.fg || '#e5e7eb';
                } else {
                    if (seg.fg) style.color = seg.fg;
                    if (seg.bg) style.backgroundColor = seg.bg;
                }

                return (
                    <span key={idx} className={classes.join(' ') || undefined} style={style}>
                        {splitUrls(seg.text, `seg-${idx}`, suppressSet)}
                    </span>
                );
            })}
        </>
    );
}
