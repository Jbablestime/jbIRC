import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
  createChannel,
  Importance,
  Visibility,
} from '@tauri-apps/plugin-notification';

const isTauriEnv = () =>
  typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);

export const isAndroidPlatform = () =>
  typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

export const isMobilePlatform = () =>
  typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

let notificationChannelReady = false;

async function ensureNotificationChannel() {
  if (notificationChannelReady || !isTauriEnv() || !isAndroidPlatform()) return;
  try {
    await createChannel({
      id: 'jbirc-mentions',
      name: 'Mentions & Direct Messages',
      description: 'Notifications when you are mentioned or messaged on IRC',
      importance: Importance.High,
      visibility: Visibility.Private,
      vibration: true,
      lights: true,
    });
    notificationChannelReady = true;
  } catch {
    // Ignore channel errors on unsupported OS/older API levels
  }
}

export const ircBridge = {
  isTauri: isTauriEnv,

  async connect(details) {
    if (!isTauriEnv()) {
      throw new Error('IRC backend requires Tauri runtime');
    }
    return invoke('connect_irc', { request: details });
  },

  async disconnect(serverId = null) {
    if (!isTauriEnv()) return;
    return invoke('disconnect_irc', { serverId });
  },

  async sendMessage({ serverId = null, target, message }) {
    if (!isTauriEnv()) return;
    return invoke('send_message', { request: { serverId, target, message } });
  },

  async requestAttention() {
    if (!isTauriEnv()) return;
    return invoke('request_attention').catch(() => {});
  },

  async getNotificationPermissionStatus() {
    if (isTauriEnv()) {
      try {
        return (await isPermissionGranted()) ? 'granted' : 'denied_or_prompt';
      } catch {
        return 'unknown';
      }
    }
    if (typeof Notification !== 'undefined') {
      return Notification.permission;
    }
    return 'unsupported';
  },

  async requestNotificationPermission() {
    if (isTauriEnv()) {
      try {
        let granted = await isPermissionGranted();
        if (!granted) {
          const perm = await requestPermission();
          granted = perm === 'granted';
        }
        if (granted) {
          await ensureNotificationChannel();
        }
        return granted;
      } catch {
        return false;
      }
    }
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        return (await Notification.requestPermission()) === 'granted';
      } catch {
        return false;
      }
    }
    return typeof Notification !== 'undefined' && Notification.permission === 'granted';
  },

  async notify({ title, body, vibrate = true }) {
    if (!title) return;
    if (vibrate && isMobilePlatform() && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(45);
      } catch {
        // Ignore vibration block
      }
    }
    if (isTauriEnv()) {
      try {
        const granted = await isPermissionGranted();
        if (!granted) return;
        await ensureNotificationChannel();
        sendNotification({
          title,
          body,
          ...(isAndroidPlatform() ? { channelId: 'jbirc-mentions' } : {}),
        });
      } catch {
        // Ignore notification delivery error
      }
      return;
    }
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(title, { body });
      } catch {
        // Ignore webview notification errors
      }
    }
  },

  async openLogs() {
    if (!isTauriEnv()) {
      return { opened: false, path: '', reason: 'not_tauri' };
    }
    return invoke('open_logs');
  },

  async readLogs(maxLines = 400) {
    if (!isTauriEnv()) return '';
    return invoke('read_logs', { maxLines });
  },

  async clearLogs() {
    if (!isTauriEnv()) return;
    return invoke('clear_logs');
  },

  async readBufferHistory({ target, myNick = null, limit = 50, offset = 0 }) {
    if (!isTauriEnv()) return [];
    return invoke('read_buffer_history', { target, myNick, limit, offset });
  },

  async openExternal(url) {
    if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
      return;
    }
    if (isTauriEnv()) {
      try {
        await openUrl(url);
        return;
      } catch (err) {
        console.error('Failed to open external URL via Tauri opener:', err);
      }
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  },

  onMessage(callback) {
    if (!isTauriEnv()) return () => {};
    let cancelled = false;
    let unlistenFn = null;

    listen('irc-message', (event) => {
      if (!cancelled) {
        callback(event.payload);
      }
    })
      .then((unlisten) => {
        if (cancelled) {
          unlisten();
        } else {
          unlistenFn = unlisten;
        }
      })
      .catch((err) => console.error('Failed to listen for irc-message:', err));

    return () => {
      cancelled = true;
      if (unlistenFn) unlistenFn();
    };
  },

  onStatus(callback) {
    if (!isTauriEnv()) return () => {};
    let cancelled = false;
    let unlistenFn = null;

    listen('irc-status', (event) => {
      if (!cancelled) {
        callback(event.payload);
      }
    })
      .then((unlisten) => {
        if (cancelled) {
          unlisten();
        } else {
          unlistenFn = unlisten;
        }
      })
      .catch((err) => console.error('Failed to listen for irc-status:', err));

    return () => {
      cancelled = true;
      if (unlistenFn) unlistenFn();
    };
  },
};

export const windowControls = {
  isDesktopWindow() {
    return isTauriEnv() && !isMobilePlatform();
  },
  async minimize() {
    if (!this.isDesktopWindow()) return;
    await getCurrentWindow().minimize();
  },
  async toggleMaximize() {
    if (!this.isDesktopWindow()) return false;
    const win = getCurrentWindow();
    await win.toggleMaximize();
    return win.isMaximized();
  },
  async isMaximized() {
    if (!this.isDesktopWindow()) return false;
    try {
      return await getCurrentWindow().isMaximized();
    } catch {
      return false;
    }
  },
  onResized(callback) {
    if (!this.isDesktopWindow()) return () => {};
    let cancelled = false;
    let unlistenFn = null;

    getCurrentWindow()
      .onResized(() => {
        if (!cancelled) callback();
      })
      .then((unlisten) => {
        if (cancelled) {
          unlisten();
        } else {
          unlistenFn = unlisten;
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (unlistenFn) unlistenFn();
    };
  },
  async close() {
    if (!this.isDesktopWindow()) return;
    await getCurrentWindow().close();
  },
};
