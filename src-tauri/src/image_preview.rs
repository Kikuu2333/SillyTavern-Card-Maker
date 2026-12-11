use reqwest::{header, redirect::Policy, Url};
use std::{
    net::{IpAddr, Ipv4Addr},
    time::Duration,
};
use tauri::ipc::Response;

const MAX_BYTES: usize = 8 * 1024 * 1024;

fn public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !matches!(
        (a, b, c),
        (0 | 10 | 127 | 224..=255, _, _)
            | (100, 64..=127, _)
            | (169, 254, _)
            | (172, 16..=31, _)
            | (192, 0, 0 | 2)
            | (192, 88, 99)
            | (192, 168, _)
            | (198, 18 | 19, _)
            | (198, 51, 100)
            | (203, 0, 113)
    )
}

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => public_v4(ip),
        IpAddr::V6(ip) => {
            let [a, b, ..] = ip.segments();
            (0x2000..0x4000).contains(&a)
                && a != 0x2002
                && !(a == 0x2001 && (b < 0x0200 || b == 0x0db8))
                && !(a == 0x3fff && b < 0x1000)
        }
    }
}

fn image_type(content_type: &str) -> bool {
    matches!(
        content_type,
        "image/png" | "image/jpeg" | "image/webp" | "image/gif"
    )
}

fn matches_image_type(content_type: &str, bytes: &[u8]) -> bool {
    match content_type {
        "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg" => bytes.starts_with(&[0xff, 0xd8, 0xff]),
        "image/gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
        "image/webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
        _ => false,
    }
}

#[tauri::command]
pub async fn load_remote_asset_image(url: String) -> Result<Response, String> {
    if url.len() > 4096 || url.contains('\\') || url.chars().any(char::is_control) {
        return Err("链接格式无效。".into());
    }
    let authority = url
        .strip_prefix("https://")
        .and_then(|part| part.split(['/', '?', '#']).next())
        .ok_or("图床预览只允许标准 HTTPS 链接。")?;
    if authority.contains('@') {
        return Err("图床预览不接受凭据。".into());
    }
    let url = Url::parse(&url).map_err(|_| "图床链接无效。")?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port_or_known_default() != Some(443)
        || url.fragment().is_some()
    {
        return Err("图床预览只允许无凭据、无片段的标准 HTTPS 链接。".into());
    }
    let host_value = url.host_str().ok_or("图床链接缺少主机。")?;
    if host_value.ends_with('.') {
        return Err("请移除图床主机名末尾的点。".into());
    }
    let host = host_value.trim_matches(['[', ']']).to_ascii_lowercase();
    if !host.contains('.') && !host.contains(':')
        || [
            ".localhost",
            ".local",
            ".internal",
            ".home.arpa",
            ".test",
            ".invalid",
            ".onion",
            ".lan",
        ]
        .iter()
        .any(|suffix| host.ends_with(suffix))
    {
        return Err("图床预览需要公共网络主机。".into());
    }
    let mut builder = reqwest::Client::builder()
        .redirect(Policy::none())
        .no_proxy()
        .https_only(true)
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(12));
    if let Ok(ip) = host.parse::<IpAddr>() {
        if !public_ip(ip) {
            return Err("图床地址不在公共网络。".into());
        }
    } else {
        let addresses = tokio::time::timeout(
            Duration::from_secs(5),
            tokio::net::lookup_host((host.as_str(), 443)),
        )
        .await
        .map_err(|_| "图床域名解析超时。")?
        .map_err(|_| "无法解析图床域名。")?
        .collect::<Vec<_>>();
        if addresses.is_empty()
            || addresses.len() > 64
            || addresses.iter().any(|address| !public_ip(address.ip()))
        {
            return Err("图床域名没有可用的公共网络地址。".into());
        }
        // Use only the addresses validated above. Preserve the URL host for TLS verification.
        builder = builder.resolve_to_addrs(url.host_str().ok_or("链接缺少主机。")?, &addresses);
    }
    let client = builder.build().map_err(|_| "无法初始化图床预览。")?;
    let mut response = client
        .get(url)
        .header(header::ACCEPT, "image/png,image/jpeg,image/webp,image/gif")
        .send()
        .await
        .map_err(|_| "图床连接失败或超时。")?;
    if !response.status().is_success() {
        return Err(format!(
            "图床预览收到 HTTP {}。预览拒绝重定向。",
            response.status().as_u16()
        ));
    }
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if !image_type(&content_type)
        || response
            .content_length()
            .is_some_and(|size| size > MAX_BYTES as u64)
    {
        return Err("图床需要返回受支持且不超过 8 MiB 的位图。".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "图床图片传输失败。")? {
        if chunk.len() > MAX_BYTES - bytes.len() {
            return Err("图床图片超过 8 MiB。".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    if !matches_image_type(&content_type, &bytes) {
        return Err("图床响应的位图签名与声明的类型不匹配。".into());
    }
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn admits_only_public_address_ranges() {
        for ip in [
            "10.0.0.1",
            "127.0.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "::1",
            "::ffff:8.8.8.8",
            "64:ff9b::808:808",
            "fc00::1",
            "2001:db8::1",
            "2002:7f00:1::1",
        ] {
            assert!(!public_ip(ip.parse().unwrap()), "{ip}");
        }
        assert!(public_ip("8.8.8.8".parse().unwrap()));
        assert!(public_ip("2606:4700::1111".parse().unwrap()));
    }
}
