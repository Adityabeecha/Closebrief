"""Notification channels. Each takes a per-config dict and knows how to deliver
a digest or an anomaly alert. Network I/O uses the stdlib (smtplib / urllib) so
there is no extra runtime dependency.

A channel's `config` dict shape:
  email:   {"recipients": ["a@x.com", ...], "events": [...], "schedule": "..."}
  slack:   {"webhook_url": "https://hooks.slack.com/...", "events": [...]}
  webhook: {"url": "https://...", "events": [...]}   (secret from settings)
"""

from __future__ import annotations

import hashlib
import hmac
import http.client
import ipaddress
import json
import smtplib
import socket
import ssl
import urllib.error
import urllib.request
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from urllib.parse import urlparse

from app.config import settings
from app.notifications import templates


class NotificationError(RuntimeError):
    pass


_ALLOWED_PUBLIC_PORTS = {80, 443}


def _check_ip_global(ip: ipaddress.IPv4Address | ipaddress.IPv6Address, hostname: str) -> None:
    """Reject any non-global address (including RFC 6598 CGNAT 100.64.0.0/10,
    loopback, RFC 1918 private, link-local metadata, and IPv4-mapped IPv6)."""
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    if (not ip.is_global or ip.is_private or ip.is_loopback or ip.is_link_local
            or ip.is_reserved or ip.is_multicast or ip.is_unspecified):
        raise NotificationError(
            f"Webhook host {hostname!r} resolves to a non-public address — blocked"
        )


def validate_url_syntax(url: str) -> tuple[str, str, int]:
    """Syntactic URL & literal-IP guard (no DNS). Restricts to http(s) on ports 80/443."""
    try:
        parsed = urlparse(url)
        port = parsed.port
    except ValueError:
        raise NotificationError("Invalid webhook URL or port") from None
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise NotificationError("Webhook URL must be an http(s) URL")
    if parsed.username is not None or parsed.password is not None:
        raise NotificationError("Webhook URL must not contain embedded credentials")
    effective_port = port if port is not None else (443 if parsed.scheme == "https" else 80)
    if effective_port not in _ALLOWED_PUBLIC_PORTS:
        raise NotificationError("Webhook URL must use standard HTTP(S) port 80 or 443")
    try:
        literal_ip = ipaddress.ip_address(parsed.hostname)
    except ValueError:
        literal_ip = None
    if literal_ip is not None:
        _check_ip_global(literal_ip, parsed.hostname)
    return parsed.scheme, parsed.hostname, effective_port


def _resolve_public_target(url: str) -> tuple[str, str, int, str]:
    """Validate URL + resolve DNS once, returning (scheme, hostname, port, pinned_ip)."""
    scheme, hostname, port = validate_url_syntax(url)
    try:
        infos = socket.getaddrinfo(hostname, port, proto=socket.IPPROTO_TCP)
    except OSError as exc:
        raise NotificationError(f"Could not resolve host {hostname!r}") from exc
    if not infos:
        raise NotificationError("Webhook host did not resolve to a public address")
    pinned_ip = ""
    for info in infos:
        ip_str = info[4][0]
        ip = ipaddress.ip_address(ip_str)
        _check_ip_global(ip, hostname)
        if not pinned_ip:
            pinned_ip = ip_str
    return scheme, hostname, port, pinned_ip


def validate_public_url(url: str) -> str:
    """Reject anything that isn't a plain http(s) URL on port 80/443 resolving to a
    globally routable public IP — blocks SSRF to loopback, private ranges, CGNAT
    (100.64.0.0/10), and cloud metadata endpoints (169.254.169.254)."""
    _resolve_public_target(url)
    return url


def _make_pinned_http_conn_cls(pinned_ip: str, expected_host: str):
    class _PinnedHTTPConnection(http.client.HTTPConnection):
        def connect(self):
            self.sock = socket.create_connection(
                (pinned_ip, self.port), self.timeout, self.source_address
            )
            if self._tunnel_host:
                self._tunnel()

    return _PinnedHTTPConnection


def _make_pinned_https_conn_cls(pinned_ip: str, expected_host: str):
    class _PinnedHTTPSConnection(http.client.HTTPSConnection):
        def connect(self):
            raw_sock = socket.create_connection(
                (pinned_ip, self.port), self.timeout, self.source_address
            )
            if self._tunnel_host:
                self.sock = raw_sock
                self._tunnel()
            ctx = self._context if getattr(self, "_context", None) else ssl.create_default_context()
            self.sock = ctx.wrap_socket(raw_sock, server_hostname=expected_host)

    return _PinnedHTTPSConnection


class _PinnedHTTPHandler(urllib.request.HTTPHandler):
    def __init__(self, pinned_ips: dict[str, str]):
        super().__init__()
        self._pinned_ips = pinned_ips

    def http_open(self, req):
        hostname = urlparse(req.full_url).hostname or ""
        pinned_ip = self._pinned_ips.get(req.full_url)
        if not pinned_ip:
            _, hostname, _, pinned_ip = _resolve_public_target(req.full_url)
        return self.do_open(_make_pinned_http_conn_cls(pinned_ip, hostname), req)


class _PinnedHTTPSHandler(urllib.request.HTTPSHandler):
    def __init__(self, pinned_ips: dict[str, str]):
        super().__init__(context=ssl.create_default_context())
        self._pinned_ips = pinned_ips

    def https_open(self, req):
        hostname = urlparse(req.full_url).hostname or ""
        pinned_ip = self._pinned_ips.get(req.full_url)
        if not pinned_ip:
            _, hostname, _, pinned_ip = _resolve_public_target(req.full_url)
        return self.do_open(_make_pinned_https_conn_cls(pinned_ip, hostname), req)


class _PublicRedirectHandler(urllib.request.HTTPRedirectHandler):
    def __init__(self, pinned_ips: dict[str, str] | None = None):
        super().__init__()
        self._pinned_ips = pinned_ips if pinned_ips is not None else {}

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _, _, _, pinned_ip = _resolve_public_target(newurl)
        self._pinned_ips[newurl] = pinned_ip
        cross_origin = (urlparse(req.full_url).scheme, urlparse(req.full_url).netloc) != (
            urlparse(newurl).scheme, urlparse(newurl).netloc)
        if cross_origin and req.get_method() not in ("GET", "HEAD"):
            raise NotificationError("Cross-origin redirects for delivery requests are not allowed")
        redirected = super().redirect_request(req, fp, code, msg, headers, newurl)
        if cross_origin and redirected is not None:
            # Public downloads (including Sheets exports) may change host, but
            # authentication/custom headers belong only to the original origin.
            redirected.headers.clear()
            redirected.unredirected_hdrs.clear()
        return redirected


def public_urlopen(req, timeout=10):
    _, _, _, pinned_ip = _resolve_public_target(req.full_url)
    pinned_ips = {req.full_url: pinned_ip}
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        _PinnedHTTPHandler(pinned_ips),
        _PinnedHTTPSHandler(pinned_ips),
        _PublicRedirectHandler(pinned_ips),
    )
    return opener.open(req, timeout=timeout)


class NotificationChannel:
    channel = "base"

    def __init__(self, config: dict):
        self.config = config or {}

    def send_digest(self, period: str, items: list[dict]) -> None:  # pragma: no cover - abstract
        raise NotImplementedError

    def send_anomaly_alert(self, anomalies: list[dict]) -> None:  # pragma: no cover - abstract
        raise NotImplementedError


def _http_post_json(url: str, payload: dict, headers: dict | None = None, timeout: int = 10) -> int:
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=body, method="POST")
    req.add_header("Content-Type", "application/json")
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    with public_urlopen(req, timeout=timeout) as resp:
        return resp.status


class EmailChannel(NotificationChannel):
    channel = "email"

    def _send(self, subject: str, html_body: str) -> None:
        recipients = self.config.get("recipients") or []
        if not recipients:
            raise NotificationError("No recipients configured")
        # Prefer Resend's HTTP API when configured — works on hosts that block
        # outbound SMTP (Render, many PaaS). Falls back to raw SMTP otherwise.
        if settings.resend_api_key:
            self._send_resend(subject, html_body, recipients)
            return
        if not settings.smtp_host:
            raise NotificationError(
                "Email is not configured. Set RESEND_API_KEY (recommended) or SMTP_HOST."
            )
        self._send_smtp(subject, html_body, recipients)

    def _send_resend(self, subject: str, html_body: str, recipients: list[str]) -> None:
        payload = {
            "from": settings.smtp_from,
            "to": recipients,
            "subject": subject,
            "html": html_body,
        }
        try:
            _http_post_json(
                "https://api.resend.com/emails", payload,
                headers={"Authorization": f"Bearer {settings.resend_api_key}"}, timeout=15,
            )
        except urllib.error.HTTPError as e:  # surface Resend's human-readable message
            raw = e.read().decode("utf-8", "replace")
            try:
                msg = json.loads(raw).get("message", raw)
            except ValueError:
                msg = raw
            raise NotificationError(f"Resend rejected the email ({e.code}): {msg[:400]}") from e

    def _send_smtp(self, subject: str, html_body: str, recipients: list[str]) -> None:
        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"] = settings.smtp_from
        msg["To"] = ", ".join(recipients)
        msg.attach(MIMEText(html_body, "html"))
        try:
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=12) as s:
                if settings.smtp_starttls:
                    s.starttls(context=ssl.create_default_context())
                if settings.smtp_user:
                    s.login(settings.smtp_user, settings.smtp_pass)
                s.sendmail(settings.smtp_from, recipients, msg.as_string())
        except (OSError, smtplib.SMTPException) as e:
            raise NotificationError(
                f"Could not reach SMTP server {settings.smtp_host}:{settings.smtp_port} "
                f"({e}). Outbound SMTP may be blocked — consider RESEND_API_KEY instead."
            ) from e

    def send_digest(self, period: str, items: list[dict]) -> None:
        self._send(*templates.render_digest_email(period, items))

    def send_anomaly_alert(self, anomalies: list[dict]) -> None:
        self._send(*templates.render_anomaly_email(anomalies))


class SlackChannel(NotificationChannel):
    channel = "slack"

    def _url(self) -> str:
        url = self.config.get("webhook_url")
        if not url:
            raise NotificationError("No Slack webhook_url configured")
        return validate_public_url(url)

    def send_digest(self, period: str, items: list[dict]) -> None:
        _http_post_json(self._url(), templates.slack_digest_blocks(period, items))

    def send_anomaly_alert(self, anomalies: list[dict]) -> None:
        _http_post_json(self._url(), templates.slack_anomaly_blocks(anomalies))


class WebhookChannel(NotificationChannel):
    channel = "webhook"

    def _url(self) -> str:
        url = self.config.get("url")
        if not url:
            raise NotificationError("No webhook url configured")
        return validate_public_url(url)

    @staticmethod
    def sign(body: bytes) -> str:
        """HMAC-SHA256 hex signature of the raw JSON body, using WEBHOOK_SECRET."""
        secret = (settings.webhook_secret or "").encode("utf-8")
        return hmac.new(secret, body, hashlib.sha256).hexdigest()

    def _post(self, event: str, data: dict) -> None:
        payload = templates.webhook_payload(event, data)
        body = json.dumps(payload).encode("utf-8")
        headers = {"Content-Type": "application/json"}
        if settings.webhook_secret:
            headers["X-Closebrief-Signature"] = "sha256=" + self.sign(body)
        req = urllib.request.Request(self._url(), data=body, method="POST")
        for k, v in headers.items():
            req.add_header(k, v)
        with public_urlopen(req, timeout=10):
            pass

    def send_digest(self, period: str, items: list[dict]) -> None:
        self._post("digest_generated", {"period": period, "items": items})

    def send_anomaly_alert(self, anomalies: list[dict]) -> None:
        self._post("anomaly_detected", {"anomalies": anomalies})


_CHANNELS = {c.channel: c for c in (EmailChannel, SlackChannel, WebhookChannel)}


def make_channel(channel: str, config: dict) -> NotificationChannel:
    cls = _CHANNELS.get(channel)
    if cls is None:
        raise NotificationError(f"Unknown channel: {channel}")
    return cls(config)
