use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::time::timeout;
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_rustls::rustls::ClientConfig;
use tokio_rustls::TlsConnector;

pub trait AsyncReadWrite: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> AsyncReadWrite for T {}

pub type BoxedStream = Pin<Box<dyn AsyncReadWrite>>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProxyType {
    Socks4,
    Socks5,
    Http,
    Https,
}

impl ProxyType {
    pub fn from_str(s: &str) -> Self {
        match s.trim().to_uppercase().as_str() {
            "SOCKS4" | "SOCKS4A" => ProxyType::Socks4,
            "HTTP" => ProxyType::Http,
            "HTTPS" => ProxyType::Https,
            // "TOR" and "SOCKS5" both tunnel over SOCKS5
            _ => ProxyType::Socks5,
        }
    }
}

pub async fn connect_via_proxy(
    proxy_type: ProxyType,
    proxy_host: &str,
    proxy_port: u16,
    target_host: &str,
    target_port: u16,
    connect_timeout: Duration,
    tls_config: Option<Arc<ClientConfig>>,
) -> Result<BoxedStream, String> {
    let proxy_addr = format!("{}:{}", proxy_host.trim(), proxy_port);
    let stream = timeout(connect_timeout, TcpStream::connect(&proxy_addr))
        .await
        .map_err(|_| format!("Proxy connection to {} timed out", proxy_addr))?
        .map_err(|e| format!("Failed to connect to proxy {}: {}", proxy_addr, e))?;

    match proxy_type {
        ProxyType::Socks5 => {
            let mut s = stream;
            timeout(
                connect_timeout,
                socks5_handshake(&mut s, target_host.trim(), target_port),
            )
            .await
            .map_err(|_| "SOCKS5 handshake timed out".to_string())??;
            Ok(Box::pin(s))
        }
        ProxyType::Socks4 => {
            let mut s = stream;
            timeout(
                connect_timeout,
                socks4a_handshake(&mut s, target_host.trim(), target_port),
            )
            .await
            .map_err(|_| "SOCKS4 handshake timed out".to_string())??;
            Ok(Box::pin(s))
        }
        ProxyType::Http => {
            let mut s = stream;
            timeout(
                connect_timeout,
                http_connect_handshake(&mut s, target_host.trim(), target_port),
            )
            .await
            .map_err(|_| "HTTP proxy handshake timed out".to_string())??;
            Ok(Box::pin(s))
        }
        ProxyType::Https => {
            let cfg = tls_config.ok_or_else(|| "Missing TLS config for HTTPS proxy".to_string())?;
            let server_name = ServerName::try_from(proxy_host.trim().to_string())
                .map_err(|_| "Invalid HTTPS proxy hostname for TLS".to_string())?;
            let connector = TlsConnector::from(cfg);
            let mut tls_stream = timeout(connect_timeout, connector.connect(server_name, stream))
                .await
                .map_err(|_| "HTTPS proxy TLS handshake timed out".to_string())?
                .map_err(|e| format!("HTTPS proxy TLS handshake failed: {}", e))?;

            timeout(
                connect_timeout,
                http_connect_handshake(&mut tls_stream, target_host.trim(), target_port),
            )
            .await
            .map_err(|_| "HTTPS proxy CONNECT handshake timed out".to_string())??;
            Ok(Box::pin(tls_stream))
        }
    }
}

pub fn build_http_connect_request(target_host: &str, target_port: u16) -> String {
    format!(
        "CONNECT {host}:{port} HTTP/1.1\r\nHost: {host}:{port}\r\nProxy-Connection: Keep-Alive\r\n\r\n",
        host = target_host,
        port = target_port
    )
}

pub fn parse_http_connect_status(header_block: &str) -> Result<(), String> {
    let status_line = header_block
        .lines()
        .next()
        .ok_or_else(|| "Empty response from HTTP proxy".to_string())?
        .trim();

    let mut parts = status_line.split_whitespace();
    let version = parts.next().unwrap_or("");
    let code_str = parts.next().unwrap_or("");

    if !version.starts_with("HTTP/1.") {
        return Err(format!("Unexpected HTTP proxy response: {}", status_line));
    }

    let code: u16 = code_str
        .parse()
        .map_err(|_| format!("Invalid HTTP proxy status code: {}", status_line))?;

    if (200..300).contains(&code) {
        Ok(())
    } else {
        Err(format!("HTTP proxy rejected CONNECT: {}", status_line))
    }
}

async fn http_connect_handshake<S: AsyncRead + AsyncWrite + Unpin>(
    stream: &mut S,
    target_host: &str,
    target_port: u16,
) -> Result<(), String> {
    let req = build_http_connect_request(target_host, target_port);
    stream
        .write_all(req.as_bytes())
        .await
        .map_err(|e| format!("Failed to write HTTP CONNECT request: {}", e))?;
    stream
        .flush()
        .await
        .map_err(|e| format!("Failed to flush HTTP CONNECT request: {}", e))?;

    // Read byte-by-byte until "\r\n\r\n" so we never over-read subsequent TLS/IRC bytes
    const MAX_HEADER_BYTES: usize = 8192;
    let mut buf = Vec::with_capacity(256);
    while buf.len() < MAX_HEADER_BYTES {
        let b = stream
            .read_u8()
            .await
            .map_err(|e| format!("Failed reading HTTP proxy response: {}", e))?;
        buf.push(b);
        if buf.ends_with(b"\r\n\r\n") {
            let header_str = String::from_utf8_lossy(&buf);
            return parse_http_connect_status(&header_str);
        }
    }

    Err("HTTP proxy response headers exceeded 8KB limit".to_string())
}

pub fn build_socks5_connect_packet(target_host: &str, target_port: u16) -> Result<Vec<u8>, String> {
    let host_bytes = target_host.as_bytes();
    if host_bytes.is_empty() || host_bytes.len() > 255 {
        return Err("Target hostname must be between 1 and 255 bytes for SOCKS5".to_string());
    }
    let mut req = Vec::with_capacity(7 + host_bytes.len());
    req.push(0x05); // VER
    req.push(0x01); // CMD = CONNECT
    req.push(0x00); // RSV
    req.push(0x03); // ATYP = DOMAINNAME (avoids local DNS leaks, e.g. over Tor)
    req.push(host_bytes.len() as u8);
    req.extend_from_slice(host_bytes);
    req.extend_from_slice(&target_port.to_be_bytes());
    Ok(req)
}

pub fn build_socks4a_connect_packet(target_host: &str, target_port: u16) -> Result<Vec<u8>, String> {
    let host_bytes = target_host.as_bytes();
    if host_bytes.is_empty() || host_bytes.contains(&0) {
        return Err("Invalid target hostname for SOCKS4a".to_string());
    }
    let mut req = Vec::with_capacity(10 + host_bytes.len());
    req.push(0x04); // VN
    req.push(0x01); // CD = CONNECT
    req.extend_from_slice(&target_port.to_be_bytes());
    // SOCKS4a sentinel IP 0.0.0.1 tells proxy to resolve domain name
    req.extend_from_slice(&[0x00, 0x00, 0x00, 0x01]);
    req.push(0x00); // empty USERID
    req.extend_from_slice(host_bytes);
    req.push(0x00);
    Ok(req)
}

async fn socks5_handshake(
    stream: &mut TcpStream,
    target_host: &str,
    target_port: u16,
) -> Result<(), String> {
    stream
        .write_all(&[0x05, 0x01, 0x00])
        .await
        .map_err(|e| format!("SOCKS5 greeting write failed: {}", e))?;

    let mut greeting_resp = [0u8; 2];
    stream
        .read_exact(&mut greeting_resp)
        .await
        .map_err(|e| format!("SOCKS5 greeting read failed: {}", e))?;

    if greeting_resp[0] != 0x05 {
        return Err(format!("Unexpected SOCKS5 version byte: {}", greeting_resp[0]));
    }
    if greeting_resp[1] == 0xFF {
        return Err("SOCKS5 proxy rejected no-auth method".to_string());
    }
    if greeting_resp[1] != 0x00 {
        return Err(format!("Unsupported SOCKS5 auth method: {}", greeting_resp[1]));
    }

    let req = build_socks5_connect_packet(target_host, target_port)?;
    stream
        .write_all(&req)
        .await
        .map_err(|e| format!("SOCKS5 connect request write failed: {}", e))?;

    let mut head = [0u8; 4];
    stream
        .read_exact(&mut head)
        .await
        .map_err(|e| format!("SOCKS5 connect reply read failed: {}", e))?;

    if head[0] != 0x05 {
        return Err(format!("Invalid SOCKS5 reply version: {}", head[0]));
    }
    if head[1] != 0x00 {
        let reason = match head[1] {
            0x01 => "general SOCKS server failure",
            0x02 => "connection not allowed by ruleset",
            0x03 => "network unreachable",
            0x04 => "host unreachable",
            0x05 => "connection refused by destination host",
            0x06 => "TTL expired",
            0x07 => "command not supported",
            0x08 => "address type not supported",
            _ => "unknown error",
        };
        return Err(format!("SOCKS5 proxy error (0x{:02X}): {}", head[1], reason));
    }

    match head[3] {
        0x01 => {
            let mut rest = [0u8; 6];
            stream
                .read_exact(&mut rest)
                .await
                .map_err(|e| format!("SOCKS5 reply tail read failed: {}", e))?;
        }
        0x03 => {
            let mut len = [0u8; 1];
            stream
                .read_exact(&mut len)
                .await
                .map_err(|e| format!("SOCKS5 reply domain len read failed: {}", e))?;
            let mut rest = vec![0u8; len[0] as usize + 2];
            stream
                .read_exact(&mut rest)
                .await
                .map_err(|e| format!("SOCKS5 reply tail read failed: {}", e))?;
        }
        0x04 => {
            let mut rest = [0u8; 18];
            stream
                .read_exact(&mut rest)
                .await
                .map_err(|e| format!("SOCKS5 reply tail read failed: {}", e))?;
        }
        other => return Err(format!("Unknown SOCKS5 address type: 0x{:02X}", other)),
    }

    Ok(())
}

async fn socks4a_handshake(
    stream: &mut TcpStream,
    target_host: &str,
    target_port: u16,
) -> Result<(), String> {
    let req = build_socks4a_connect_packet(target_host, target_port)?;
    stream
        .write_all(&req)
        .await
        .map_err(|e| format!("SOCKS4a request write failed: {}", e))?;

    let mut resp = [0u8; 8];
    stream
        .read_exact(&mut resp)
        .await
        .map_err(|e| format!("SOCKS4a reply read failed: {}", e))?;

    if resp[1] != 0x5A {
        let reason = match resp[1] {
            0x5B => "request rejected or failed",
            0x5C => "request failed because client is not running identd",
            0x5D => "request failed because identd could not confirm user ID",
            _ => "unknown error",
        };
        return Err(format!("SOCKS4a proxy error (0x{:02X}): {}", resp[1], reason));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_proxy_types_including_tor_http_https() {
        assert_eq!(ProxyType::from_str("SOCKS5"), ProxyType::Socks5);
        assert_eq!(ProxyType::from_str("TOR"), ProxyType::Socks5);
        assert_eq!(ProxyType::from_str("SOCKS4"), ProxyType::Socks4);
        assert_eq!(ProxyType::from_str("HTTP"), ProxyType::Http);
        assert_eq!(ProxyType::from_str("HTTPS"), ProxyType::Https);
    }

    #[test]
    fn builds_and_parses_http_connect() {
        let req = build_http_connect_request("irc.libera.chat", 6697);
        assert!(req.starts_with("CONNECT irc.libera.chat:6697 HTTP/1.1\r\n"));
        assert!(parse_http_connect_status("HTTP/1.1 200 Connection established\r\n\r\n").is_ok());
        assert!(parse_http_connect_status("HTTP/1.1 403 Forbidden\r\n\r\n").is_err());
    }

    #[test]
    fn socks5_packet_encodes_domain_and_port() {
        let pkt = build_socks5_connect_packet("irc.libera.chat", 6697).unwrap();
        assert_eq!(&pkt[0..5], &[0x05, 0x01, 0x00, 0x03, 15]);
        assert_eq!(&pkt[5..20], b"irc.libera.chat");
        assert_eq!(&pkt[20..22], &6697u16.to_be_bytes());
    }

    #[test]
    fn socks4a_packet_encodes_sentinel_and_domain() {
        let pkt = build_socks4a_connect_packet("example.onion", 6667).unwrap();
        assert_eq!(&pkt[0..2], &[0x04, 0x01]);
        assert_eq!(&pkt[2..4], &6667u16.to_be_bytes());
        assert_eq!(&pkt[4..9], &[0x00, 0x00, 0x00, 0x01, 0x00]);
        assert_eq!(&pkt[9..pkt.len() - 1], b"example.onion");
        assert_eq!(pkt[pkt.len() - 1], 0x00);
    }
}
