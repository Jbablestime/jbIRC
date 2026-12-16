<p align="center">
  <h1 align="center">jbIRC <img src="https://cdn.nest.rip/uploads/4e8c88d9-4ae1-428d-b5e6-632ef5962865.png" height="35" width="35"></h1>
</p>

<div align="center">
  <img alt="GitHub Downloads (all assets, all releases)" src="https://img.shields.io/github/downloads/Jbablestime/jbIRC/total">
  <img alt="GitHub Downloads (all assets, latest release)" src="https://img.shields.io/github/downloads/Jbablestime/jbIRC/latest/total">
  <img alt="GitHub License" src="https://img.shields.io/github/license/Jbablestime/jbIRC">
</div>

<p align="center">
  jbIRC is a modern, user friendly IRC client built around privacy. Developed with Tailwind, React, and Tauri v2 for Desktop and Android.
</p>

## 🚀 Features
![GitHub package.json version](https://img.shields.io/github/package-json/v/Jbablestime/jbIRC)

- **Native Rust IRCv3 Engine**: Fast, lightweight TCP/TLS/proxy networking shared across Desktop and Android with automatic `CAP LS 302` negotiation (`multi-prefix`, `userhost-in-names`, `away-notify`, `account-notify`, `extended-join`, `server-time`, `batch`, `echo-message`, `labeled-response`, `message-tags`, `chathistory`, `read-marker`).
- **Multi-Server & Auto-Reconnect**: Connect to multiple IRC networks/bouncers side-by-side via `+ Server`, with automatic exponential-backoff reconnect, alternate nick fallback, and on-connect perform commands.
- **Proxy Support**: Route IRC connections through `SOCKS5`, `SOCKS4`, `TOR` (`127.0.0.1:9050`), `HTTP`, or `HTTPS` proxies.
- **SSL/TLS & Authentication**: End-to-end TLS via `rustls` (self-signed certs allowed by default), optional Server `PASS` (for ZNC/Soju/private servers), and **SASL `PLAIN`** or **SASL `EXTERNAL` (CertFP PEM client certificates)**.
- **Full IRC Text & Link Previews**: Renders mIRC 16/99 colors, bold, italic, underline, strikethrough, reverse, clickable links, and optional inline image previews (disabled by default to protect IP privacy behind proxies/Tor).
- **Live User & Channel Controls**: Automatic channel `WHO`/mode syncing for hostnames, away status, verified accounts, channel topic click-to-edit (when permitted), searchable `/list` Channel Browser, and permission-gated `Op`/`Voice`/`Kick`/`Ban` popup actions.
- **History, Search & Notifications**: Buffer search (`Ctrl+F`), unread `"New messages"` dividers, `[ Load Earlier History ]` via IRCv3 `CHATHISTORY` with local log pagination fallback, custom highlight keywords, ignore lists, and native OS/Android notifications + haptic vibration.
- **Cross-Platform**: Supports Windows, macOS, Linux, and Android (including 1:1 swipe drawers for Channels and Users).

## 📖 Guide
### Connecting & Advanced Session
- **Authentication**: Toggle SASL to choose `[ PLAIN_AUTH ]` (account mirrors nickname automatically, plus password and optional Server `PASS`) or `[ CERTFP_EXTERNAL ]` (paste or load `.pem`/`.crt`/`.key` certificate & private key files). Sensitive passwords and keys are never saved to local config.
- **Network Routing**: Enable proxy routing for `SOCKS5`, `SOCKS4`, `TOR`, `HTTP`, or `HTTPS`.
- **Advanced Session**: Expand `Advanced Session` to configure an **Alternate Nick**, toggle **AUTO_RECONNECT**, or add **On-Connect Perform** commands (one per line, e.g., `/msg NickServ IDENTIFY ...`, `/mode ...`).
- **Multi-Server**: Once connected, click **`+ Server`** in the top-left `Networks` sidebar to connect additional servers in the same window.

### Navigating Chat & Channels
- **Join / Browse / Close**: Click **`+`** next to a server to join a `#channel` or open a DM query, click **`≡`** (or run `/list`) to browse server channels, and click **`×`** to part/close buffers.
- **User Info & Moderation**: Click any nick in chat or the right Users panel to view host, account, away status, and last-seen time. Moderation buttons (`Op`/`Deop`, `Voice`/`Devoice`, `Kick`, `Ban`) appear automatically only when targeting other users and you hold the required channel privileges (`%`/`@`/`&`/`~`).
- **History**: Click **`[ Load Earlier History ]`** at the top of any channel or query to pull older IRCv3 `chathistory` from the server or paginate local saved logs.
- **Settings**: Open the gear icon to configure **Behavior** (auto-reconnect, desktop/Android notifications, mention chime, typing indicators, opt-in image previews, Join/Part/Quit filter: `Show All` / `Smart Filter` / `Hide All`, default Quit/Part messages) and **Highlights & Ignores** (comma/newline-separated custom highlight words with `*` wildcard support + nick/hostmask ignores).

### Slash Commands
- `/msg <nick> <message>`, `/query <nick> [message]` (`/q`), `/notice <target> <message>`, `/me <action>`
- `/join <channel> [key]` (`/j`), `/part [channel] [reason]`, `/nick <new_nick>`, `/topic [topic]`, `/list [pattern]`
- `/whois <nick>` (`/w`), `/away [reason]`, `/ctcp <nick> <cmd>`
- `/op <nick>`, `/deop <nick>`, `/voice <nick>`, `/devoice <nick>`, `/kick <nick> [reason]`, `/ban <nick_or_mask>`, `/unban <mask>`, `/mode <modes> [args]`
- `/ignore <nick_or_mask>`, `/unignore <nick_or_mask>`, `/fav`, `/clear`, `/quit [reason]`, `/raw <cmd>` (`/quote`)

### Shortcuts & Gestures
- `Tab`: Command autocomplete (when starting with `/`) or nick completion.
- `↑` / `↓`: Cycle sent-message history.
- `Ctrl+F`: Search messages in the active buffer (`Enter` / `Shift+Enter` or `↑` / `↓` to jump).
- `Alt+↑` / `Alt+↓`: Switch between open channels and servers.
- `Ctrl+B` / `Ctrl+I` / `Ctrl+U` / `Ctrl+K`: Insert mIRC bold, italic, underline, or open the 16-color picker (`Fmt`).
- **Mobile Swipes**: Swipe right from chat to slide open Networks/Channels; swipe left to slide open Users (automatically paused while the soft keyboard is open).

## 🧑🏻‍💻 Local Development
### Prerequisites
- Node.js v18+ & npm
- Rust (`rustup` + `cargo`)
- Platform prerequisites for [Tauri v2](https://v2.tauri.app/start/prerequisites/)
- For Android builds: Android Studio / Android SDK, NDK (`NDK_HOME`), Java 17/21 (`JAVA_HOME`), and Rust Android targets (`aarch64-linux-android`, `armv7-linux-androideabi`, `x86_64-linux-android`, `i686-linux-android`)

### Setup
1. **Clone the repository**
   ```bash
   git clone https://github.com/Jbablestime/jbIRC.git
   cd jbIRC
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Run Desktop in development mode**
   ```bash
   npm run tauri:dev
   ```

## 💻 Production Builds
### Desktop (Windows, macOS, Linux)
```bash
npm run tauri:build
```
Installers and binaries are output to `src-tauri/target/release/bundle/`.

### Android
1. Ensure Android SDK, NDK (`NDK_HOME`), and `JAVA_HOME` are configured, then initialize the Android project once:
   ```bash
   npm run android:init
   ```
2. Run on an Android emulator or connected device:
   ```bash
   npm run android:dev
   ```
3. Build an APK / AAB:
   ```bash
   npm run android:build
   ```

## 🔧 Contributing
![Contributors](https://img.shields.io/github/contributors/Jbablestime/jbIRC)

Contributions are very much welcome, but are expected to be clean and follow standard practice methodologies. All PRs are subjected to review, and are not guaranteed to be merged.
